'use strict';

/* Items that a league asks for: a picture of the design, a name and what it is. The owner accepts or declines. */

const redis = require('./redis');
const closed = require('./closed');

const LIST = 'firstkick:requests'; // number -> the request
const PICTURE = 'firstkick:design:'; // + number -> the picture as base64
const NEXT = 'firstkick:request-number';
const TYPES = ['Ball', 'Hat', 'Gloves', 'Boots', 'Kit', 'Socks', 'Scarf', 'Mask', 'Something else'];
const MAX_BYTES = 420 * 1024;
const MAX_WAITING = 10;

/* Look at the bytes, never at what the sender says it is. */
function kind(b) {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
const clean = (v, n) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, n);

async function list(league) {
  const raw = await redis.command('HGETALL', LIST);
  const all = [];
  for (let i = 0; i < raw.length; i += 2) {
    try { const r = JSON.parse(raw[i + 1]); if (!closed.has(r.key) && (!league || r.key === league)) all.push(r); } catch { /* skip a broken record */ }
  }
  return all.sort((a, b) => b.number - a.number);
}
async function one(number) {
  const raw = /^\d{1,9}$/.test(String(number)) && (await redis.command('HGET', LIST, String(number)));
  return raw ? JSON.parse(raw) : null;
}

async function ask(me, body) {
  const name = clean(body.name, 30);
  const text = clean(body.text, 300);
  if (!name) return { error: 'Give the item a name.' };
  if (!TYPES.includes(body.type)) return { error: 'Pick what kind of item it is.' };
  const picture = Buffer.from(typeof body.picture === 'string' ? body.picture : '', 'base64');
  if (!picture.length) return { error: 'Add a picture of your design.' };
  if (picture.length > MAX_BYTES) return { error: 'That picture is too big. Try a smaller one.' };
  if (!kind(picture)) return { error: 'That file is not a picture. Use PNG, JPG or WebP.' };
  if ((await list(me.key)).filter((r) => r.status === 'pending').length >= MAX_WAITING) return { error: `You already have ${MAX_WAITING} requests waiting. Wait for an answer first.` };
  const number = Number(await redis.command('INCR', NEXT));
  const request = { number, key: me.key, league: me.league, by: me.name, name, type: body.type, text, status: 'pending', answer: '', at: Date.now(), answered: 0 };
  await redis.command('SET', PICTURE + number, picture.toString('base64'));
  await redis.command('HSET', LIST, String(number), JSON.stringify(request));
  return { ok: true, request };
}

async function review(body) {
  if (!['accepted', 'declined'].includes(body.status)) return { error: 'Accept or decline it.' };
  const request = await one(body.number);
  if (!request) return { error: 'That request does not exist.' };
  Object.assign(request, { status: body.status, answer: clean(body.answer, 200), answered: Date.now() });
  await redis.command('HSET', LIST, String(request.number), JSON.stringify(request));
  return { ok: true, request };
}

/* The owner sees every design, a league only its own. */
async function picture(me, number) {
  const request = await one(number);
  if (!request || (me.role !== 'owner' && request.key !== me.key)) return null;
  const data = await redis.command('GET', PICTURE + request.number);
  const bytes = data && Buffer.from(data, 'base64');
  return bytes ? { bytes, type: kind(bytes) || 'application/octet-stream' } : null;
}

module.exports = { list, ask, review, picture, TYPES };
