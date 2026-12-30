'use strict';

/* Frozen and banned players of FIRST KICK, and the headset that may decide about them.
   An order only counts when it comes from a headset the owner allowed here on the owner page. Knowing the owner's player ID is not enough. */

const crypto = require('crypto');
const redis = require('./redis');
const { cleanId, badgesOf } = require('./firstkick');

const HEADSETS_KEY = 'firstkick:owner-headsets'; // hash of the headset's key -> { id, at }
const CASES_KEY = 'firstkick:sanctions'; // "B-972-152" -> { name, banned, frozen }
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

/* What every game asks about a player: their badges too, so nobody can wear one they were not given. */
async function state(body) {
  const who = cleanId(body.id);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  const [cases, badges] = await Promise.all([load(), badgesOf(who.id)]);
  const c = cases.get(who.id);
  return { ok: true, banned: Boolean(c && c.banned), frozen: cold(c), badges };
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
  const who = cleanId(body.player);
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

module.exports = { state, joinMeeting, fromHeadset, page, allow, decide };
