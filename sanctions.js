'use strict';

/* Frozen and banned players of FIRST KICK, and the headset that may decide about them.
   An order only counts when it comes from a headset the owner allowed here on the owner page. Knowing the owner's player ID is not enough. */

const crypto = require('crypto');
const redis = require('./redis');
const { cleanId, badgesOf } = require('./firstkick');

const HEADSETS_KEY = 'firstkick:owner-headsets'; // hash of the headset's key -> { id, at }
const CASES_KEY = 'firstkick:sanctions'; // "B-972-152" -> { name, banned, frozen }
const STYLES_KEY = 'firstkick:styles'; // "B-972-152" -> card style the owner gave them, 1 to 3
const STYLES = 3;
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
    try { const c = JSON.parse(raw[i + 1]); all.set(raw[i], { name: String(c.name || ''), banned: Boolean(c.banned), frozen: Number(c.frozen) || 0 }); } catch { /* skip a broken record */ }
  }
  if (mine === turn) { kept = all; keptAt = Date.now(); }
  return all;
}
const cold = (c) => Boolean(c && c.frozen && Date.now() - c.frozen < FROZEN_MS);
async function list() { return [...(await load())].map(([id, c]) => ({ id, name: c.name, banned: c.banned, frozen: cold(c) })).filter((c) => c.banned || c.frozen); }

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

/* What every game asks about a player: their badges too, so nobody can wear one they were not given. */
async function state(body) {
  const who = cleanId(body.id);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  const [cases, badges, style] = await Promise.all([load(), badgesOf(who.id), styleOf(who.id)]);
  const c = cases.get(who.id);
  return { ok: true, banned: Boolean(c && c.banned), frozen: cold(c), badges, style };
}

let line = Promise.resolve();
function inLine(work) { const now = line.then(work); line = now.catch(() => {}); return now; }
const change = (id, name, act) => inLine(async () => {
  const c = (await load(true)).get(id) || { name: '', banned: false, frozen: 0 };
  if (act === 'freeze') c.frozen = Date.now();
  if (act === 'unfreeze') c.frozen = 0;
  if (act === 'ban') { c.banned = true; c.frozen = 0; }
  if (act === 'unban') c.banned = false;
  c.name = String(name || c.name || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 24);
  if (c.banned || c.frozen) await redis.command('HSET', CASES_KEY, id, JSON.stringify(c));
  else await redis.command('HDEL', CASES_KEY, id);
  turn += 1; kept = null;
});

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
const EVENTS = ['moon', 'lights', 'lava', 'stop', 'state', 'look'];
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
  return { headsets, asking: [...asking].filter(([, a]) => a.until > Date.now()).map(([mark, a]) => ({ mark, id: a.id, code: a.code })), cases: await list() };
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
  if (!['unfreeze', 'ban', 'unban'].includes(body.act)) return { error: 'That did not work.' };
  await change(who.id, body.name, body.act);
  return { ok: true };
}

module.exports = { state, joinMeeting, joinEvent, fromHeadset, page, allow, decide };
