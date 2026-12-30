'use strict';

/* Who is logged in. The owner's password is the OWNER_PASSWORD setting on Render.
   League logins are made on the owner page and saved as a scrypt hash, never as the password itself. */

const crypto = require('crypto');
const { promisify } = require('util');
const redis = require('./redis');
const closed = require('./closed');

const scrypt = promisify(crypto.scrypt);
const OWNER_USER = 'riot'; // capital letters don't matter
const OWNER_PASSWORD = (process.env.OWNER_PASSWORD || '').trim();
const COOKIE = 'fk_session';
const SESSION = 'firstkick:session:';
const LEAGUES = 'firstkick:leagues';
const IDLE_SECONDS = 60 * 60;
const WINDOW_MS = 15 * 60 * 1000;
/* These are always on the owner page. More can be added there. The owner gives each one its login. */
const FIRST = Object.fromEntries(['FKSL', 'FVL', 'KSL', 'BFA', 'UVL', 'VRFN', 'VXL', 'LUKE', 'CH'].map((league) => [league.toLowerCase(), { league, manager: '', user: '', salt: '', hash: '' }]));

const sha = (text) => crypto.createHash('sha256').update(String(text)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const hashOf = async (pass, salt) => (await scrypt(pass, salt, 32)).toString('hex');

async function leagues() {
  const raw = await redis.command('HGETALL', LEAGUES);
  const all = { ...FIRST };
  for (let i = 0; i < raw.length; i += 2) {
    if (closed.has(raw[i])) continue;
    try { all[raw[i]] = JSON.parse(raw[i + 1]); } catch { /* skip a broken record */ }
  }
  return all;
}

/* Wrong tries, counted per visitor and per username. */
const tries = new Map();
setInterval(() => { for (const [k, t] of tries) if (t.until <= Date.now()) tries.delete(k); }, 60000).unref();
const blocked = (key, most) => { const t = tries.get(key); return Boolean(t && t.until > Date.now() && t.count >= most); };
function wrong(key) {
  const t = tries.get(key);
  if (t && t.until > Date.now()) t.count += 1; else tries.set(key, { count: 1, until: Date.now() + WINDOW_MS });
}
function visitor(request) {
  const real = request.headers['cf-connecting-ip'] || String(request.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return String(real || request.socket.remoteAddress || 'unknown').slice(0, 64);
}

function tokenOf(request) {
  for (const part of String(request.headers.cookie || '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE && /^[0-9a-f]{64}$/.test(value || '')) return SESSION + sha(value).toString('hex');
  }
  return null;
}
const cookie = (value, seconds) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${process.env.RENDER ? '; Secure' : ''}`;

/* { role: 'owner', name } or { role: 'league', key, league, name } or null */
async function whoIs(request) {
  const key = tokenOf(request);
  if (!key) return null;
  const session = await redis.get(key);
  if (!session) return null;
  let me = null;
  if (session.role === 'owner' && same(session.mark, sha(OWNER_PASSWORD).toString('hex'))) me = { role: 'owner', name: 'Riot' };
  if (session.role === 'league') {
    const l = (await leagues())[session.key];
    // A new password, or a login that was switched off, ends every open session.
    if (l && l.hash && l.salt === session.mark) me = { role: 'league', key: session.key, league: l.league, name: l.manager };
  }
  if (!me) { await redis.del(key); return null; }
  await redis.expire(key, IDLE_SECONDS);
  return me;
}

async function login(request, user, pass) {
  const name = String(user || '').trim().toLowerCase().slice(0, 40);
  const word = String(pass || '').trim().slice(0, 200);
  const ip = 'ip ' + visitor(request);
  const who = 'user ' + name;
  if (blocked(ip, 6) || blocked(who, 25)) return { status: 429, error: 'Too many wrong tries. Wait 15 minutes and try again.' };
  let session = null;
  if (name === OWNER_USER) {
    if (OWNER_PASSWORD && same(word, OWNER_PASSWORD)) session = { role: 'owner', mark: sha(OWNER_PASSWORD).toString('hex') };
  } else {
    const found = Object.entries(await leagues()).find(([, l]) => l.hash && l.user.toLowerCase() === name);
    const hash = await hashOf(word, found ? found[1].salt : 'nobody');
    if (found && same(hash, found[1].hash)) session = { role: 'league', key: found[0], mark: found[1].salt };
  }
  if (!session) { wrong(ip); wrong(who); return { status: 401, error: 'Wrong username or password.' }; }
  tries.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  await redis.command('SET', SESSION + sha(token).toString('hex'), JSON.stringify(session), 'EX', IDLE_SECONDS);
  return { status: 200, cookie: cookie(token, 12 * 60 * 60) };
}

async function logout(request) {
  const key = tokenOf(request);
  if (key) await redis.del(key);
  return cookie('', 0);
}

/* Make or change a league. An empty password keeps the old one. */
async function saveLeague(body) {
  const clean = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const league = clean(body.league, 24), manager = clean(body.manager, 24) || league, user = clean(body.user, 24), pass = String(body.pass || '').trim();
  const key = body.key ? String(body.key) : league.toLowerCase().replace(/[^a-z0-9]/g, '');
  const all = await leagues();
  if (!league || !key) return 'Type the league name.';
  if (!/^[a-z0-9]{1,24}$/.test(key) || (body.key && !Object.hasOwn(all, key))) return 'That league does not exist.';
  if (closed.has(key)) return 'That league was removed. Pick another name.';
  if (!body.key && Object.hasOwn(all, key)) return 'There is already a league with that name.';
  if (!/^[A-Za-z0-9_.-]{3,24}$/.test(user)) return 'The username needs 3 to 24 letters or numbers, no spaces.';
  if (user.toLowerCase() === OWNER_USER || Object.entries(all).some(([k, l]) => k !== key && l.user.toLowerCase() === user.toLowerCase())) return 'That username is already used.';
  const was = all[key] || { salt: '', hash: '' };
  if (!pass && !was.hash) return 'Type a password for this login.';
  if (pass && (pass.length < 8 || pass.length > 200)) return 'The password needs at least 8 characters.';
  const salt = pass ? crypto.randomBytes(16).toString('hex') : was.salt;
  const hash = pass ? await hashOf(pass, salt) : was.hash;
  await redis.command('HSET', LEAGUES, key, JSON.stringify({ league, manager, user, salt, hash }));
  return null;
}

async function stopLeague(key) {
  const l = (await leagues())[key];
  if (!l) return 'That league does not exist.';
  await redis.command('HSET', LEAGUES, key, JSON.stringify({ ...l, salt: '', hash: '' }));
  return null;
}

module.exports = { visitor, whoIs, login, logout, leagues, saveLeague, stopLeague };
