'use strict';

/* The help desk. A player types their ID here and the game of that player shows a code: only who types that code is let in.
   Tickets are answered by the support login or by the owner. */

const crypto = require('crypto');
const redis = require('./redis');
const auth = require('./auth');
const { cleanId } = require('./firstkick');

const TICKETS = 'firstkick:tickets'; // number -> the ticket
const NEXT = 'firstkick:ticket-number';
const TOPICS = ['Bug in the game', 'Items and badges', 'Badge application', 'Report a player', 'Ban appeal', 'Something else'];
const CODE_MS = 10 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const CLOSED_MS = 90 * 24 * HOUR_MS; // a closed ticket is deleted after 90 days
const MAX_OPEN = 3;
const MAX_MESSAGES = 60;
const MAX_TEXT = 1000;

/* ---------- Logging in with the code from the game. Only in memory: after a restart you ask for a new code. ---------- */
const waiting = new Map(); // "B-972-152" -> { mark, code, until, tries }
const counts = new Map(); // who asked -> how often
setInterval(() => {
  const now = Date.now();
  for (const [k, w] of waiting) if (w.until <= now) waiting.delete(k);
  for (const [k, c] of counts) if (c.until <= now) counts.delete(k);
}, 60000).unref();
function tooOften(key, most) {
  const now = Date.now();
  let c = counts.get(key);
  if (!c || c.until <= now) counts.set(key, c = { count: 0, until: now + HOUR_MS });
  c.count += 1;
  return c.count > most;
}

/* The browser gets a secret of its own, never the code: a code is worth nothing in another browser. */
function start(request, body) {
  const who = cleanId(body.id);
  if (!who || who.game) return { error: "That isn't a player ID. It looks like B-972-152." };
  if (tooOften('ip ' + auth.visitor(request), 15) || tooOften('id ' + who.id, 10)) return { error: 'Too many tries. Wait an hour and try again.' };
  const ticket = crypto.randomBytes(32).toString('hex');
  waiting.set(who.id, { mark: auth.sha(ticket).toString('hex'), code: String(crypto.randomInt(100000, 1000000)), until: Date.now() + CODE_MS, tries: 0 });
  return { ok: true, id: who.id, ticket };
}
/* Only asked for a player whose game sent the long ID, which nobody else knows. */
function codeFor(id) {
  const w = waiting.get(id);
  return w && w.until > Date.now() ? `${w.code.slice(0, 3)} ${w.code.slice(3)}` : '';
}
async function confirm(body) {
  const who = cleanId(body.id);
  const w = who && waiting.get(who.id);
  if (!w || w.until <= Date.now() || !auth.same(w.mark, auth.sha(body.ticket || '').toString('hex'))) return { error: 'That code is too old. Ask for a new one.' };
  w.tries += 1;
  if (w.tries > 5) { waiting.delete(who.id); return { error: 'Too many wrong codes. Ask for a new one.' }; }
  if (!auth.same(String(body.code || '').replace(/\D/g, ''), w.code)) return { error: 'That is not the code in your game.' };
  waiting.delete(who.id);
  return { ok: true, cookie: await auth.helpSession({ role: 'player', id: who.id }) };
}

/* ---------- Tickets ---------- */
const clean = (v, n) => (typeof v === 'string' ? v : '').replace(/\r/g, '').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
let line = Promise.resolve();
function inLine(work) { const now = line.then(work); line = now.catch(() => {}); return now; }
const write = (t) => redis.command('HSET', TICKETS, String(t.number), JSON.stringify(t));

async function all() {
  const raw = await redis.command('HGETALL', TICKETS);
  const list = [];
  for (let i = 0; i < raw.length; i += 2) {
    let t;
    try { t = JSON.parse(raw[i + 1]); } catch { continue; }
    if (t.status === 'closed' && Date.now() - t.changed > CLOSED_MS) await redis.command('HDEL', TICKETS, raw[i]);
    else list.push(t);
  }
  return list.sort((a, b) => b.changed - a.changed);
}
const staff = (me) => me.role !== 'player';
async function list(me) { return (await all()).filter((t) => staff(me) || t.player === me.id); }
async function one(me, number) {
  const raw = /^\d{1,9}$/.test(String(number)) && (await redis.command('HGET', TICKETS, String(number)));
  const t = raw ? JSON.parse(raw) : null;
  return t && (staff(me) || t.player === me.id) ? t : null;
}

const open = (me, body) => inLine(async () => {
  if (staff(me)) return { error: 'Only players can send a ticket.' };
  const subject = clean(body.subject, 60).replace(/\n/g, ' ');
  const text = clean(body.text, MAX_TEXT);
  if (!TOPICS.includes(body.topic)) return { error: 'Pick what it is about.' };
  if (subject.length < 3) return { error: 'Give your ticket a short title.' };
  if (text.length < 10) return { error: 'Tell us a bit more, so we can help you.' };
  if ((await list(me)).filter((t) => t.status !== 'closed').length >= MAX_OPEN) return { error: `You already have ${MAX_OPEN} open tickets. Close one first.` };
  const now = Date.now();
  const ticket = { number: Number(await redis.command('INCR', NEXT)), player: me.id, topic: body.topic, subject, status: 'open', at: now, changed: now, messages: [{ by: 'player', text, at: now }] };
  await write(ticket);
  return { ok: true, ticket };
});
const reply = (me, body) => inLine(async () => {
  const t = await one(me, body.number);
  if (!t) return { error: 'That ticket does not exist.' };
  if (t.status === 'closed') return { error: 'This ticket is closed.' };
  const text = clean(body.text, MAX_TEXT);
  if (!text) return { error: 'Type a message first.' };
  if (t.messages.length >= MAX_MESSAGES) return { error: 'This ticket is full. Close it and make a new one.' };
  const now = Date.now();
  t.messages.push({ by: me.role, text, at: now });
  t.status = staff(me) ? 'answered' : 'open';
  t.changed = now;
  await write(t);
  return { ok: true, ticket: t };
});
const close = (me, body) => inLine(async () => {
  const t = await one(me, body.number);
  if (!t) return { error: 'That ticket does not exist.' };
  t.status = body.open === true ? 'open' : 'closed';
  t.changed = Date.now();
  await write(t);
  return { ok: true, ticket: t };
});
async function count() { return (await all()).filter((t) => t.status === 'open').length; }

module.exports = { TOPICS, start, codeFor, confirm, list, open, reply, close, count };
