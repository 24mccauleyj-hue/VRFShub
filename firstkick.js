'use strict';

/* Badges and league items of FIRST KICK players.
   A league item reaches a player only through sendItem: there is no other way to get one. */

const crypto = require('crypto');
const redis = require('./redis');
const itemList = process.env.TEST_ITEMS ? JSON.parse(process.env.TEST_ITEMS) : require('./items');

const BADGES_KEY = 'firstkick:badges';
const GRANTS_KEY = 'firstkick:grants'; // "B-972-152|vlo_boot" -> order number
const ORDERS_KEY = 'firstkick:orders'; // order number -> the order
const NEXT_KEY = 'firstkick:order-number';
const BADGES = ['verified', 'owner', 'coowner', 'bod', 'developer'];
const LONG_ID = /^FK-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/; // made by the game and never shown
const SHORT_ID = /^[A-HJ-NP-Z]-\d{3}-\d{3}$/; // what players see and type
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LINK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/\d{15,22}\/\d{15,22}\/\d{15,22}\/?$/;
const KEEP_MS = 30 * 1000;

const itemsOf = (league) => (Object.hasOwn(itemList, league) ? itemList[league] : []);
const findItem = (id) => Object.values(itemList).flat().find((x) => x.id === id);

/* The short ID is worked out from the long one, exactly like the game does it (Core/PlayerId.cs) */
function shortId(long) {
  const hash = crypto.createHash('sha256').update(`FIRST KICK player ${long}`).digest();
  const digits = String(hash.readUInt32BE(4) % 1000000).padStart(6, '0');
  return `${LETTERS[hash.readUInt32BE(0) % 24]}-${digits.slice(0, 3)}-${digits.slice(3)}`;
}
/* "b-972-152" and "B972152" mean the same player. The long ID that the game sends works too. */
function cleanId(value) {
  let s = String(value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (s.length === 7) {
    const id = `${s[0]}-${s.slice(1, 4)}-${s.slice(4)}`;
    return SHORT_ID.test(id) ? { id, game: false } : null;
  }
  if (s.length === 10 && s.startsWith('FK')) s = s.slice(2);
  const id = `FK-${s.slice(0, 4)}-${s.slice(4)}`;
  return LONG_ID.test(id) ? { id: shortId(id), game: true } : null;
}

/* Everything is kept in memory for half a minute, so that games asking all the time cost nothing. */
let kept = null;
let keptAt = 0;
let turn = 0;
async function load(fresh) {
  if (!fresh && kept && Date.now() - keptAt < KEEP_MS) return kept;
  const mine = ++turn;
  const [b, g] = await Promise.all([redis.command('HGETALL', BADGES_KEY), redis.command('HGETALL', GRANTS_KEY)]);
  const people = new Map();
  const items = new Map();
  for (let i = 0; i < b.length; i += 2) {
    try {
      const { name, badges } = JSON.parse(b[i + 1]);
      const isLong = LONG_ID.test(b[i]);
      const id = isLong ? shortId(b[i]) : b[i];
      const was = people.get(id) || { name: '', badges: [], old: [] };
      people.set(id, { name: String(name || was.name), badges: BADGES.filter((x) => badges.includes(x) || was.badges.includes(x)), old: isLong ? [...was.old, b[i]] : was.old });
    } catch { /* skip a broken record */ }
  }
  for (let i = 0; i < g.length; i += 2) {
    const [id, item] = g[i].split('|');
    if (!items.has(id)) items.set(id, new Map());
    items.get(id).set(item, g[i + 1]);
  }
  const now = { people, items };
  if (mine === turn) { kept = now; keptAt = Date.now(); }
  return now;
}
function forget() { turn += 1; kept = null; }

async function people() { return [...(await load(true)).people].map(([id, p]) => ({ id, name: p.name, badges: p.badges })); }

async function setBadge(body) {
  const who = cleanId(body.id);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  if (!BADGES.includes(body.badge) || typeof body.on !== 'boolean') return { error: 'Pick a badge.' };
  const now = (await load(true)).people.get(who.id) || { name: '', badges: [], old: [] };
  const badges = BADGES.filter((b) => (b === body.badge ? body.on : now.badges.includes(b)));
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 24) : now.name;
  if (badges.length) await redis.command('HSET', BADGES_KEY, who.id, JSON.stringify({ name, badges }));
  else await redis.command('HDEL', BADGES_KEY, who.id);
  for (const long of now.old) await redis.command('HDEL', BADGES_KEY, long);
  forget();
  return { ok: true, id: who.id, name, badges };
}

async function orders(league) {
  const raw = await redis.command('HGETALL', ORDERS_KEY);
  const list = [];
  for (let i = 0; i < raw.length; i += 2) {
    try { const o = JSON.parse(raw[i + 1]); if (!league || o.key === league) list.push(o); } catch { /* skip a broken record */ }
  }
  return list.sort((a, b) => b.number - a.number);
}

async function sendItem(me, body) {
  const item = itemsOf(me.key).find((x) => x.id === body.item);
  if (!item) return { error: 'Pick an item first.' };
  const who = cleanId(body.id);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  const link = String(body.link || '').trim();
  if (!LINK.test(link)) return { error: 'Paste the link of the Discord message where they won it. Right-click the message, then Copy Message Link.' };
  const number = Number(await redis.command('INCR', NEXT_KEY));
  const field = `${who.id}|${item.id}`;
  if (Number(await redis.command('HSETNX', GRANTS_KEY, field, String(number))) !== 1) return { error: `${who.id} already has ${item.name}.` };
  const order = { number, key: me.key, league: me.league, by: me.name, player: who.id, item: item.id, itemName: item.name, link, at: Date.now(), got: 0, taken: 0 };
  try { await redis.command('HSET', ORDERS_KEY, String(number), JSON.stringify(order)); }
  catch (error) { await redis.command('HDEL', GRANTS_KEY, field).catch(() => {}); throw error; } // never an item without an order
  finally { forget(); }
  return { ok: true, order };
}

async function readOrder(number) {
  const raw = /^\d{1,9}$/.test(String(number)) && (await redis.command('HGET', ORDERS_KEY, String(number)));
  return raw ? JSON.parse(raw) : null;
}

async function takeBack(number) {
  const order = await readOrder(number);
  if (!order) return { error: 'That order does not exist.' };
  if (order.taken) return { ok: true, order };
  const field = `${order.player}|${order.item}`;
  if (String(await redis.command('HGET', GRANTS_KEY, field)) === String(order.number)) await redis.command('HDEL', GRANTS_KEY, field);
  order.taken = Date.now();
  await redis.command('HSET', ORDERS_KEY, String(order.number), JSON.stringify(order));
  forget();
  return { ok: true, order };
}

/* What the game asks. Only the game knows the long ID, so only then the order counts as arrived. */
const told = new Set();
async function forGame(body) {
  const who = cleanId(body.id);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  const now = await load();
  const mine = now.items.get(who.id) || new Map();
  if (who.game && body.items === true) {
    for (const number of mine.values()) {
      if (told.has(number)) continue;
      told.add(number);
      try {
        const order = await readOrder(number);
        if (order && !order.got && !order.taken) await redis.command('HSET', ORDERS_KEY, number, JSON.stringify({ ...order, got: Date.now() }));
      } catch { told.delete(number); }
    }
  }
  return { ok: true, badges: (now.people.get(who.id) || { badges: [] }).badges, items: [...mine.keys()].filter(findItem) };
}

module.exports = { itemsOf, people, setBadge, orders, sendItem, takeBack, forGame };
