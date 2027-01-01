'use strict';

/* Frozen and banned players of FIRST KICK, and the headset that may decide about them.
   An order only counts when it comes from a headset the owner allowed here on the owner page. Knowing the owner's player ID is not enough. */

const crypto = require('crypto');
const redis = require('./redis');
const kicks = require('./kicks');
const { cleanId, badgesOf, bundle, giveItem } = require('./firstkick');

const HEADSETS_KEY = 'firstkick:owner-headsets'; // hash of the headset's key -> { id, at }
const CASES_KEY = 'firstkick:sanctions'; // "B-972-152" -> { name, banned, frozen }
const STYLES_KEY = 'firstkick:styles'; // "B-972-152" -> card style the owner gave them, 1 to 3
const STYLES = 3;
const MENUS_KEY = 'firstkick:menus'; // "B-972-152" -> { menu: 'two' | 'bod', name, mark: hash of the headset's key, '' until their game asked }
const WEAR_KEY = 'firstkick:badge-shown'; // "B-972-152" -> the one badge they show, or '-' for none
const MENUS = ['two', 'bod'];
const MINUTES = [1, 5, 30, 60];
const KEEP_MS = 30 * 1000;
const ASK_MS = 10 * 60 * 1000;
const FROZEN_MS = 60 * 60 * 1000; // nobody stays frozen because it was forgotten
const KEY = /^[0-9a-f]{64}$/;

const sha = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');

/* Headsets that ask to be allowed. Only in memory: after a restart they ask again. */
const asking = new Map();
const asks = new Map(); // visitor -> times of asking
setInterval(() => {
  for (const [k, a] of asking) if (a.until <= Date.now()) asking.delete(k);
  for (const [k, t] of asks) if (t.until <= Date.now()) asks.delete(k);
}, 60000).unref();

let kept = null;
let keptAt = 0;
let turn = 0;
async function load(fresh) {
  if (!fresh && kept && Date.now() - keptAt < KEEP_MS) return kept;
  const mine = ++turn;
  const raw = await redis.command('HGETALL', CASES_KEY);
  const all = new Map();
  for (let i = 0; i < raw.length; i += 2) {
    try { const c = JSON.parse(raw[i + 1]); all.set(raw[i], { name: String(c.name || ''), banned: Boolean(c.banned), frozen: Number(c.frozen) || 0, muted: Number(c.muted) || 0, frozenBy: String(c.frozenBy || ''), mutedBy: String(c.mutedBy || '') }); } catch { /* skip a broken record */ }
  }
  if (mine === turn) { kept = all; keptAt = Date.now(); }
  return all;
}
const cold = (c) => Boolean(c && c.frozen && Date.now() - c.frozen < FROZEN_MS);
/* For how many more seconds nobody hears them. */
const quiet = (c) => (c && c.muted > Date.now() ? Math.ceil((c.muted - Date.now()) / 1000) : 0);
async function list() { return [...(await load())].map(([id, c]) => ({ id, name: c.name, banned: c.banned, frozen: cold(c), muted: quiet(c) })).filter((c) => c.banned || c.frozen || c.muted); }

/* Card styles. Nobody can earn one: only the owner's headset gives them. */
let styles = null;
let stylesAt = 0;
let stylesTurn = 0;
async function styleOf(id) {
  if (!styles || Date.now() - stylesAt >= KEEP_MS) {
    const mine = ++stylesTurn;
    const raw = await redis.command('HGETALL', STYLES_KEY);
    const all = new Map();
    for (let i = 0; i < raw.length; i += 2) all.set(raw[i], Number(raw[i + 1]));
    if (mine !== stylesTurn) return all.get(id) || 0;
    styles = all; stylesAt = Date.now();
  }
  return styles.get(id) || 0;
}
async function giveStyle(id, style) {
  if (style) await redis.command('HSET', STYLES_KEY, id, String(style));
  else await redis.command('HDEL', STYLES_KEY, id);
  stylesTurn += 1; styles = null;
}

/* Who may be faster than legs allow: the owner and OWNER MENU 2.0. Whoever holds a lobby asks this, so nobody can claim it for themselves. */
let owners = null;
let ownersAt = 0;
async function superOf(id) {
  if (!owners || Date.now() - ownersAt >= KEEP_MS) { owners = await ownerIds(); ownersAt = Date.now(); }
  return owners.has(id) || (await menuOf(id)) === 'two';
}

/* What every game asks about a player: their badges too, so nobody can wear one they were not given. */
async function state(body) {
  const who = cleanId(body.id);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  const [cases, badges, style, fast] = await Promise.all([load(), shownBadges(who.id), styleOf(who.id), superOf(who.id)]);
  const c = cases.get(who.id);
  return { ok: true, banned: Boolean(c && c.banned), frozen: cold(c), muted: quiet(c), badges, style, super: fast };
}

let line = Promise.resolve();
function inLine(work) { const now = line.then(work); line = now.catch(() => {}); return now; }
/* by: '' = the owner, otherwise the player with a menu who did it. What the owner did, nobody else can undo. */
const change = (id, name, act, by = '', minutes = 0) => inLine(async () => {
  const c = (await load(true)).get(id) || { name: '', banned: false, frozen: 0, muted: 0, frozenBy: '', mutedBy: '' };
  if (by && ((/freeze$/.test(act) && cold(c) && !c.frozenBy) || (/mute$/.test(act) && quiet(c) && !c.mutedBy))) return 'The owner did that. Only the owner can change it.';
  if (act === 'freeze') { c.frozen = Date.now(); c.frozenBy = by; }
  if (act === 'unfreeze') c.frozen = 0;
  if (act === 'mute') { c.muted = Date.now() + minutes * 60000; c.mutedBy = by; }
  if (act === 'unmute') c.muted = 0;
  if (act === 'ban') { c.banned = true; c.frozen = 0; }
  if (act === 'unban') c.banned = false;
  c.name = String(name || c.name || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 24);
  if (!quiet(c)) c.muted = 0;
  if (c.banned || c.frozen || c.muted) await redis.command('HSET', CASES_KEY, id, JSON.stringify(c));
  else await redis.command('HDEL', CASES_KEY, id);
  turn += 1; kept = null;
  return '';
});

/* ---------- Menus the owner gives to others: OWNER MENU 2.0 and the red BOD MENU. Both can mute, freeze and choose which of their own badges they show. OWNER MENU 2.0 can also give LUKE gifts and start the events in STAFF_EVENTS. ---------- */
let menus = null;
let menusAt = 0;
let menusTurn = 0;
async function loadMenus(fresh) {
  if (!fresh && menus && Date.now() - menusAt < KEEP_MS) return menus;
  const mine = ++menusTurn;
  const [m, w] = await Promise.all([redis.command('HGETALL', MENUS_KEY), redis.command('HGETALL', WEAR_KEY)]);
  const now = { people: new Map(), wear: new Map() };
  for (let i = 0; i < m.length; i += 2) { try { const p = JSON.parse(m[i + 1]); if (MENUS.includes(p.menu)) now.people.set(m[i], { menu: p.menu, name: String(p.name || ''), mark: String(p.mark || '') }); } catch { /* skip a broken record */ } }
  for (let i = 0; i < w.length; i += 2) now.wear.set(w[i], w[i + 1]);
  if (mine === menusTurn) { menus = now; menusAt = Date.now(); }
  return now;
}
const forgetMenus = () => { menusTurn += 1; menus = null; };
async function menuOf(id) { const p = (await loadMenus()).people.get(id); return p ? p.menu : ''; }
/* What others see. The badges themselves are never lost. */
async function shownBadges(id) {
  const [all, { wear }] = await Promise.all([badgesOf(id), loadMenus()]);
  const one = wear.get(id);
  return one ? all.filter((b) => b === one) : all;
}
async function ownerIds() {
  const raw = await redis.command('HGETALL', HEADSETS_KEY);
  const ids = new Set();
  for (let i = 0; i < raw.length; i += 2) { try { ids.add(JSON.parse(raw[i + 1]).id); } catch { /* skip a broken record */ } }
  return ids;
}

const orders = new Map(); // player -> times of their last orders
setInterval(() => { for (const [k, t] of orders) if (t.every((x) => Date.now() - x > 60000)) orders.delete(k); }, 60000).unref();
function tooFast(id) {
  const t = (orders.get(id) || []).filter((x) => Date.now() - x < 60000);
  if (t.length >= 20) return true;
  t.push(Date.now()); orders.set(id, t);
  return false;
}

/* The game of somebody with a menu, or of the owner. The player ID alone is worth nothing: the first headset that opens the menu is remembered, and from then on only that one counts. */
async function fromMenu(body) {
  const NO = { error: 'You do not have this menu.', menu: '' };
  const me = cleanId(body.id);
  if (!me || !me.game || !KEY.test(String(body.key || ''))) return NO;
  const mark = sha(body.key);
  const raw = await redis.command('HGET', HEADSETS_KEY, mark);
  const owner = Boolean(raw && JSON.parse(raw).id === me.id);
  let menu = 'owner';
  if (!owner) {
    if (!(await loadMenus()).people.has(me.id)) return NO;
    const no = await inLine(async () => {
      const p = (await loadMenus(true)).people.get(me.id);
      if (!p) return true;
      if (p.mark && p.mark !== mark) return true;
      if (!p.mark) { await redis.command('HSET', MENUS_KEY, me.id, JSON.stringify({ ...p, mark })); forgetMenus(); }
      menu = p.menu;
      return false;
    });
    if (no) return { error: 'This menu belongs to another headset. Ask the owner to give it again.', menu: '' };
  }
  const now = async (more) => ({ ok: true, menu, badges: await badgesOf(me.id), show: (await loadMenus()).wear.get(me.id) || '', list: (await list()).filter((c) => c.frozen || c.muted), ...more });
  if (body.act === 'hello') return now();
  if (tooFast(me.id)) return { error: 'Too fast. Wait a minute.', menu };
  if (body.act === 'wear') {
    const badge = String(body.badge || '');
    if (badge && badge !== '-' && !(await badgesOf(me.id)).includes(badge)) return { error: 'You do not have that badge.', menu };
    if (badge) await redis.command('HSET', WEAR_KEY, me.id, badge); else await redis.command('HDEL', WEAR_KEY, me.id);
    forgetMenus();
    return now({ ticket: lookTicket(me.id, me.id, body) });
  }
  /* The LUKE bundle. Everybody with OWNER MENU 2.0 can give it away, the BOD MENU can't. firstkick.js counts how many are left. */
  if (body.act === 'luke' || body.act === 'gift') {
    if (menu === 'bod') return { error: 'This menu can not give items.', menu };
    if (body.act === 'luke') return now({ gifts: await bundle('luke') });
    const to = cleanId(body.player);
    if (!to) return { error: 'Pick a player.', menu };
    if (!owner && to.id === me.id) return { error: "You can't give them to yourself.", menu };
    const r = await giveItem({ key: 'luke', league: 'LUKE', name: owner ? 'Owner' : `${(await loadMenus()).people.get(me.id)?.name || 'OWNER MENU 2.0'} ${me.id}` }, { id: to.id, item: String(body.badge || ''), link: 'gift' });
    return r.error ? { error: r.error, menu } : now({ gifts: await bundle('luke'), ticket: lookTicket(me.id, to.id, body) });
  }
  /* Things everybody in the room sees. OWNER MENU 2.0 has only the ones on this list: no cat meeting, no phase, no rain of items. */
  if (body.act === 'event') {
    if (menu === 'bod' || (!owner && !STAFF_EVENTS.includes(body.kind))) return { error: 'This menu can not do that.', menu };
    const r = callEvent(me.id, body);
    return r.error ? { error: r.error, menu } : { ok: true, menu, ticket: r.ticket, wait: r.wait };
  }
  const who = cleanId(body.player);
  if (!['mute', 'unmute', 'freeze', 'unfreeze'].includes(body.act) || !who) return { error: 'That did not work.', menu };
  if (who.id === me.id) return { error: "You can't do that to yourself.", menu };
  if (body.act === 'mute' && !MINUTES.includes(body.minutes)) return { error: 'Pick how long.', menu };
  if (!owner) {
    if ((await ownerIds()).has(who.id)) return { error: "You can't do that to the owner.", menu };
    if (await menuOf(who.id)) return { error: "You can't do that to somebody with a menu.", menu };
  }
  const error = await change(who.id, body.name, body.act, owner ? '' : me.id, body.minutes);
  if (error) return { error, menu };
  return now({ ticket: lookTicket(me.id, who.id, body) });
}
/* A word for the others in the room: their games look again at what the website says about this player. */
const lookTicket = (by, about, body) => callEvent(by, { kind: 'look', arg: about, players: body.players }).ticket || '';

/* The owner page: who has which menu. */
async function giveMenu(body) {
  const who = cleanId(body.player);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  const menu = String(body.menu || '');
  if (menu && !MENUS.includes(menu)) return { error: 'Pick a menu.' };
  await inLine(async () => {
    const was = (await loadMenus(true)).people.get(who.id) || { name: '', mark: '' };
    const name = String(body.name || was.name || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 24);
    if (menu) await redis.command('HSET', MENUS_KEY, who.id, JSON.stringify({ menu, name, mark: body.again === true ? '' : was.mark }));
    else { await redis.command('HDEL', MENUS_KEY, who.id); await redis.command('HDEL', WEAR_KEY, who.id); }
    forgetMenus();
  });
  return { ok: true };
}

/* The owner's headset. */
async function fromHeadset(body, visitor) {
  const me = cleanId(body.id);
  if (!me || !me.game || !KEY.test(String(body.key || ''))) return { error: 'Only the owner can do that.' };
  const mark = sha(body.key);
  const raw = await redis.command('HGET', HEADSETS_KEY, mark);
  const allowed = Boolean(raw && JSON.parse(raw).id === me.id);
  if (body.act === 'pair') {
    if (allowed) { asking.delete(mark); return { ok: true, allowed, list: await list() }; }
    const was = asking.get(mark);
    if (was && was.until > Date.now()) return { ok: true, allowed, code: was.code };
    const t = asks.get(visitor) || { count: 0, until: Date.now() + 60 * 60 * 1000 };
    t.count += 1; asks.set(visitor, t);
    if (t.count > 6 || asking.size >= 20) return { error: 'Too many tries. Wait an hour.' };
    const code = String(crypto.randomInt(100000, 1000000));
    asking.set(mark, { id: me.id, code: `${code.slice(0, 3)}-${code.slice(3)}`, until: Date.now() + ASK_MS });
    return { ok: true, allowed, code: asking.get(mark).code };
  }
  if (!allowed) return { error: 'The owner has not allowed this headset.', allowed: false };
  if (body.act === 'list') return { ok: true, allowed, list: await list() };
  if (body.act === 'meeting') return callMeeting(body);
  if (body.act === 'event') return callEvent(me.id, body);
  if (body.act === 'kicks') { const r = await kicks.owner(body); return r.error ? r : { ...r, allowed }; }
  const who = cleanId(body.player);
  const gift = /^style-(\d)$/.exec(String(body.act));
  if (gift && who && Number(gift[1]) <= STYLES) { await giveStyle(who.id, Number(gift[1])); return { ok: true, allowed, list: await list() }; }
  if (!['freeze', 'unfreeze', 'ban', 'unban'].includes(body.act) || !who) return { error: 'That did not work.' };
  if (who.id === me.id) return { error: "You can't do that to yourself." };
  await change(who.id, body.name, body.act);
  return { ok: true, allowed, list: await list() };
}

/* CAT MEETING. Only the owner's allowed headset gets a ticket. Every game then asks here whether the ticket is real and meant for its player,
   so nobody else can call anybody. Tickets live for seconds, only in memory. */
const MEETING_REST_MS = 60 * 1000;
const MEETING_START_MS = 4 * 1000;
const MEETING_OPEN_MS = 12 * 1000;
let meeting = null; // { ticket, at, players }
function callMeeting(body) {
  if (meeting && Date.now() - meeting.at < MEETING_REST_MS) return { error: 'The cat is resting. Try again in a minute.' };
  const players = (Array.isArray(body.players) ? body.players.slice(0, 20) : []).map(cleanId).filter(Boolean).map((p) => p.id);
  meeting = { ticket: `CAT-${crypto.randomBytes(16).toString('hex')}`, at: Date.now(), players: new Set(players) };
  return { ok: true, allowed: true, ticket: meeting.ticket, wait: MEETING_START_MS };
}
function joinMeeting(body) {
  const who = cleanId(body.id);
  const now = Date.now();
  if (!who || !meeting || body.ticket !== meeting.ticket || now - meeting.at > MEETING_OPEN_MS || !meeting.players.has(who.id)) return { error: 'There is no meeting.' };
  return { ok: true, wait: meeting.at + MEETING_START_MS - now };
}

/* Everything else the owner can start for the people in the same lobby or match. Works like the meeting: the ticket says nothing by itself,
   every game asks here what it stands for and whether it is meant for its player. */
const EVENTS = ['moon', 'lights', 'lava', 'stop', 'state', 'look', 'party', 'cheer', 'song', 'fireworks', 'giant', 'tiny', 'bounce', 'quake', 'disco'];
const STAFF_EVENTS = ['stop', 'party', 'fireworks', 'giant', 'tiny', 'bounce', 'quake', 'disco'];
const EVENT_OPEN_MS = 12 * 1000;
const EVENT_START_MS = 2 * 1000;
const events = new Map(); // ticket -> { kind, arg, by, at, players }
function callEvent(by, body) {
  const now = Date.now();
  for (const [k, e] of events) if (now - e.at > EVENT_OPEN_MS) events.delete(k);
  if (!EVENTS.includes(body.kind) || !/^[A-Za-z0-9-]{0,40}$/.test(String(body.arg || ''))) return { error: 'That did not work.' };
  if (events.size >= 40) return { error: 'Too fast. Wait a moment.' };
  const players = (Array.isArray(body.players) ? body.players.slice(0, 20) : []).map(cleanId).filter(Boolean).map((p) => p.id);
  const ticket = `EVENT-${crypto.randomBytes(16).toString('hex')}`;
  events.set(ticket, { kind: body.kind, arg: String(body.arg || ''), by, at: now, players: new Set(players) });
  return { ok: true, allowed: true, ticket, wait: EVENT_START_MS };
}
function joinEvent(body) {
  const who = cleanId(body.id);
  const e = events.get(String(body.ticket || ''));
  const now = Date.now();
  if (!who || !e || now - e.at > EVENT_OPEN_MS || !e.players.has(who.id)) return { error: 'There is no event.' };
  return { ok: true, kind: e.kind, arg: e.arg, by: e.by, wait: Math.max(0, e.at + EVENT_START_MS - now) };
}

/* The owner page, behind the password. */
async function page() {
  const raw = await redis.command('HGETALL', HEADSETS_KEY);
  const headsets = [];
  for (let i = 0; i < raw.length; i += 2) { try { const h = JSON.parse(raw[i + 1]); headsets.push({ mark: raw[i], id: h.id, at: h.at }); } catch { /* skip a broken record */ } }
  return { headsets, menus: [...(await loadMenus(true)).people].map(([id, p]) => ({ id, name: p.name, menu: p.menu, linked: Boolean(p.mark) })), asking: [...asking].filter(([, a]) => a.until > Date.now()).map(([mark, a]) => ({ mark, id: a.id, code: a.code })), cases: await list() };
}
async function allow(body) {
  const mark = String(body.mark || '');
  if (!KEY.test(mark)) return { error: 'That headset does not exist.' };
  if (body.on === false) { asking.delete(mark); await redis.command('HDEL', HEADSETS_KEY, mark); return { ok: true }; }
  const a = asking.get(mark);
  if (!a || a.until <= Date.now()) return { error: 'That took too long. Press LINK HEADSET in the game again.' };
  await redis.command('HSET', HEADSETS_KEY, mark, JSON.stringify({ id: a.id, at: Date.now() }));
  asking.delete(mark);
  return { ok: true };
}
async function decide(body) {
  const who = cleanId(body.player);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  if (!['unfreeze', 'unmute', 'ban', 'unban'].includes(body.act)) return { error: 'That did not work.' };
  await change(who.id, body.name, body.act);
  return { ok: true };
}

module.exports = { menuOf, fromMenu, giveMenu, state, joinMeeting, joinEvent, fromHeadset, page, allow, decide };
