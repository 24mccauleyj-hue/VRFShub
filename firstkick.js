'use strict';

/* Badges and league items of FIRST KICK players.
   A league item reaches a player in one way: the league sends it (sendItem) and the owner accepts it (decide). */

const crypto = require('crypto');
const redis = require('./redis');
const closed = require('./closed');
const itemList = process.env.TEST_ITEMS ? JSON.parse(process.env.TEST_ITEMS) : require('./items');

const BADGES_KEY = 'firstkick:badges';
const GRANTS_KEY = 'firstkick:grants'; // "B-972-152|boot_fksl" -> order number
const ORDERS_KEY = 'firstkick:orders'; // order number -> the order
const WAITING_KEY = 'firstkick:waiting'; // "B-972-152|boot_fksl" -> number of the order the owner still has to answer
const NAMES_KEY = 'firstkick:item-names'; // item -> the name its league gave it
const NEXT_KEY = 'firstkick:order-number';
const BADGES = ['verified', 'owner', 'coowner', 'bod', 'developer', 'silvercc', 'goldcc', 'platinumcc', 'uvl', 'fvl', 'vxl', 'ch', 'statzone', 'fkl', 'vrhl'];
const LONG_ID = /^FK-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/; // made by the game and never shown
const SHORT_ID = /^[A-HJ-NP-Z]-\d{3}-\d{3}$/; // what players see and type
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const NAME = /^[A-Za-z0-9 .,!&'+#-]{2,22}$/; // letters the game can write
const KEEP_MS = 30 * 1000;

/* Bundles that belong to one player. The holder owns all of it without being sent anything, and every item can go to this many others, ever.
   What the owner takes back can be given again. inGame: only given from the menu in the game, so the league page does not show or send it. */
const BUNDLES = { luke: { holder: 'G-872-405', each: 2 } };
const inGame = (league) => Boolean(Object.hasOwn(BUNDLES, league) && BUNDLES[league].inGame);

/* This player has every item there is: those of all leagues and bundles, and the arcade shop (kicks.js). Nothing is written down, so new items come by themselves. */
const COLLECTOR = 'T-072-954';

/* A closed league that one player keeps: nobody else has its badge or items any more, whatever was sent before. */
const KEEPS = { statzone: 'T-072-954' };
const gone = (id, league) => closed.has(league) && KEEPS[league] !== id;
const leagueOf = (item) => Object.keys(itemList).find((key) => itemList[key].some((x) => x.id === item));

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
  const [b, g, n] = await Promise.all([redis.command('HGETALL', BADGES_KEY), redis.command('HGETALL', GRANTS_KEY), redis.command('HGETALL', NAMES_KEY)]);
  const names = new Map();
  for (let i = 0; i < n.length; i += 2) names.set(n[i], n[i + 1]);
  const people = new Map();
  const items = new Map();
  for (let i = 0; i < b.length; i += 2) {
    try {
      const { name, badges } = JSON.parse(b[i + 1]);
      const isLong = LONG_ID.test(b[i]);
      const id = isLong ? shortId(b[i]) : b[i];
      const was = people.get(id) || { name: '', badges: [], old: [] };
      people.set(id, { name: String(name || was.name), badges: BADGES.filter((x) => !gone(id, x) && (badges.includes(x) || was.badges.includes(x))), old: isLong ? [...was.old, b[i]] : was.old });
    } catch { /* skip a broken record */ }
  }
  for (let i = 0; i < g.length; i += 2) {
    const [id, item] = g[i].split('|');
    if (gone(id, leagueOf(item))) continue;
    if (!items.has(id)) items.set(id, new Map());
    items.get(id).set(item, g[i + 1]);
  }
  const now = { people, items, names };
  if (mine === turn) { kept = now; keptAt = Date.now(); }
  return now;
}
function forget() { turn += 1; kept = null; }

async function badgesOf(id) { return ((await load()).people.get(id) || { badges: [] }).badges; }
async function people() { return [...(await load(true)).people].filter(([, p]) => p.badges.length).map(([id, p]) => ({ id, name: p.name, badges: p.badges })); }

async function setBadge(body) {
  const who = cleanId(body.id);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  if (!BADGES.includes(body.badge) || typeof body.on !== 'boolean') return { error: 'Pick a badge.' };
  if (body.on && gone(who.id, body.badge)) return { error: `Only ${KEEPS[body.badge]} can have that badge.` };
  const now = (await load(true)).people.get(who.id) || { name: '', badges: [], old: [] };
  const badges = BADGES.filter((b) => (b === body.badge ? body.on : now.badges.includes(b)));
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 24) : now.name;
  if (badges.length) await redis.command('HSET', BADGES_KEY, who.id, JSON.stringify({ name, badges }));
  else await redis.command('HDEL', BADGES_KEY, who.id);
  for (const long of now.old) await redis.command('HDEL', BADGES_KEY, long);
  forget();
  return { ok: true, id: who.id, name, badges };
}

/* A league may give its items its own names. Without one, the name in items.js counts. */
async function names() { return new Map((await load()).names); }
const nameOf = (all, item) => all.get(item.id) || item.name;
async function shownItems(league) { if (inGame(league)) return []; const all = await names(); return itemsOf(league).map((x) => ({ ...x, name: nameOf(all, x), first: x.name })); }
async function rename(me, body) {
  const item = itemsOf(me.key).find((x) => x.id === body.item);
  if (!item) return { error: 'Pick an item first.' };
  const name = (typeof body.name === 'string' ? body.name : '').replace(/\s+/g, ' ').trim();
  if (name && !NAME.test(name)) return { error: 'Use 2 to 22 letters, numbers, spaces or . , ! & \' + # -' };
  if (name && name !== item.name) await redis.command('HSET', NAMES_KEY, item.id, name);
  else await redis.command('HDEL', NAMES_KEY, item.id);
  forget();
  return { ok: true, item: item.id, name: name || item.name };
}

/* Orders from before there was a question to the owner have no status: those were accepted at once. */
async function orders(league) {
  const [raw, all] = await Promise.all([redis.command('HGETALL', ORDERS_KEY), names()]);
  const list = [];
  for (let i = 0; i < raw.length; i += 2) {
    try {
      const o = JSON.parse(raw[i + 1]);
      if (!closed.has(o.key) && (!league || o.key === league)) list.push({ ...o, status: o.status || 'accepted', itemName: nameOf(all, { id: o.item, name: o.itemName }) });
    } catch { /* skip a broken record */ }
  }
  return list.sort((a, b) => b.number - a.number);
}
const writeOrder = (order) => redis.command('HSET', ORDERS_KEY, String(order.number), JSON.stringify(order));
async function readOrder(number) {
  const raw = /^\d{1,9}$/.test(String(number)) && (await redis.command('HGET', ORDERS_KEY, String(number)));
  return raw ? JSON.parse(raw) : null;
}
/* Changes to orders happen one after another, so accept and decline can't cross. */
let line = Promise.resolve();
function inLine(work) { const now = line.then(work); line = now.catch(() => {}); return now; }

/* A league asks. Nothing reaches the player before the owner accepts it. */
async function sendItem(me, body) {
  if (closed.has(me.key)) return { error: 'That league was removed.' };
  const item = itemsOf(me.key).find((x) => x.id === body.item);
  if (!item) return { error: 'Pick an item first.' };
  const who = cleanId(body.id);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  const link = (typeof body.link === 'string' ? body.link : '').replace(/\s+/g, ' ').trim(); // a message link, or a few words such as "gift"
  if (link.length < 2 || link.length > 200) return { error: 'Say why they get it, for example gift. A Discord message link works too.' };
  const now = await load(true);
  const name = nameOf(now.names, item);
  const field = `${who.id}|${item.id}`;
  if (now.items.get(who.id)?.has(item.id) || holds(who.id, item.id)) return { error: `${who.id} already has ${name}.` };
  if (!leftOf(now, item.id)) return { error: `All gifts of ${name} are gone.` };
  const number = Number(await redis.command('INCR', NEXT_KEY));
  if (Number(await redis.command('HSETNX', WAITING_KEY, field, String(number))) !== 1) return { error: `${name} for ${who.id} is already pending.` };
  const order = { number, key: me.key, league: me.league, by: me.name, player: who.id, item: item.id, itemName: name, link, at: Date.now(), status: 'pending', answer: '', answered: 0, got: 0, taken: 0 };
  try { await writeOrder(order); }
  catch (error) { await redis.command('HDEL', WAITING_KEY, field).catch(() => {}); throw error; } // never waiting without an order
  return { ok: true, order };
}

/* The owner's answer. Accepting puts the item in the player's locker. */
const decide = (body) => inLine(async () => {
  if (!['accepted', 'declined'].includes(body.status)) return { error: 'Accept or decline it.' };
  const order = await readOrder(body.number);
  if (!order) return { error: 'That order does not exist.' };
  if (order.status !== 'pending') return { error: 'You already answered this one.' };
  if (body.status === 'accepted' && closed.has(order.key)) return { error: 'That league was removed.' };
  const field = `${order.player}|${order.item}`;
  if (body.status === 'accepted') {
    if (!findItem(order.item)) return { error: 'That item is not in the game any more.' };
    const now = await load(true);
    if (!now.items.get(order.player)?.has(order.item) && !leftOf(now, order.item)) return { error: `All gifts of ${order.itemName} are gone.` };
    const first = Number(await redis.command('HSETNX', GRANTS_KEY, field, String(order.number))) === 1;
    if (!first && String(await redis.command('HGET', GRANTS_KEY, field)) !== String(order.number)) return { error: `${order.player} already has it.` };
  }
  Object.assign(order, { status: body.status, answer: (typeof body.answer === 'string' ? body.answer : '').replace(/\s+/g, ' ').trim().slice(0, 200), answered: Date.now() });
  try { await writeOrder(order); await redis.command('HDEL', WAITING_KEY, field); } finally { forget(); }
  return { ok: true, order };
});

/* Leagues whose items go straight to the player: the owner doesn't have to accept them. */
const INSTANT = new Set(['statzone', 'fkl']);
const instant = (league) => INSTANT.has(league);

/* Sent and accepted in one go. */
async function giveItem(me, body) {
  const sent = await sendItem(me, body);
  if (sent.error) return sent;
  const done = await decide({ number: sent.order.number, status: 'accepted' });
  if (done.error) await decide({ number: sent.order.number, status: 'declined', answer: done.error }); // somebody was quicker: nothing stays waiting
  return done;
}

/* What such a league still had waiting from before is cancelled. They can send it again. */
const cancelWaiting = () => inLine(async () => {
  let count = 0;
  for (const { number, key, status } of await orders()) {
    const order = instant(key) && status === 'pending' && (await readOrder(number));
    if (!order || order.status !== 'pending' || Date.now() - order.at < 60000) continue; // a new one is being accepted right now
    await writeOrder({ ...order, status: 'declined', cancelled: true, answer: 'Cancelled. Send it again and it goes out at once.', answered: Date.now() });
    await redis.command('HDEL', WAITING_KEY, `${order.player}|${order.item}`);
    count += 1;
  }
  return count;
});

const takeBack = (number) => inLine(async () => {
  const order = await readOrder(number);
  if (!order) return { error: 'That order does not exist.' };
  if (order.status === 'pending' || order.status === 'declined') return { error: 'They never got that one.' };
  if (order.taken) return { ok: true, order };
  const field = `${order.player}|${order.item}`;
  if (String(await redis.command('HGET', GRANTS_KEY, field)) === String(order.number)) await redis.command('HDEL', GRANTS_KEY, field);
  order.taken = Date.now();
  await writeOrder(order);
  forget();
  return { ok: true, order };
});

/* How many of an item can still be given away. Everything that is not in a bundle has no limit. */
const bundleOf = (item) => Object.keys(BUNDLES).find((key) => itemsOf(key).some((x) => x.id === item));
function leftOf(now, item) {
  const key = bundleOf(item);
  if (!key) return Infinity;
  let gone = 0;
  for (const [id, mine] of now.items) if (id !== BUNDLES[key].holder && mine.has(item)) gone += 1;
  return Math.max(0, BUNDLES[key].each - gone);
}
const holds = (id, item) => { if (id === COLLECTOR) return true; const key = bundleOf(item); return Boolean(key) && BUNDLES[key].holder === id; };
async function bundle(key) {
  const now = await load(true);
  return itemsOf(key).map((x) => ({ id: x.id, name: nameOf(now.names, x), left: leftOf(now, x.id) }));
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
        await inLine(async () => { const order = await readOrder(number); if (order && !order.got && !order.taken) await writeOrder({ ...order, got: Date.now() }); });
      } catch { told.delete(number); }
    }
  }
  const own = Object.keys(itemList).filter((key) => who.id === COLLECTOR || (Object.hasOwn(BUNDLES, key) && BUNDLES[key].holder === who.id)).flatMap((key) => itemsOf(key).map((x) => x.id));
  const has = [...new Set([...mine.keys(), ...own])].filter(findItem);
  return { ok: true, badges: (now.people.get(who.id) || { badges: [] }).badges, items: has, names: has.map((id) => ({ id, name: nameOf(now.names, findItem(id)) })) };
}

module.exports = { COLLECTOR, itemsOf, shownItems, rename, people, setBadge, orders, sendItem, giveItem, bundle, inGame, instant, cancelWaiting, decide, takeBack, forGame, cleanId, badgesOf };
