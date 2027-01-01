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
const SUPPORT_USER = 'support';
const COOKIE = 'fk_session';
const HELP_COOKIE = 'fk_help'; // the help desk has its own, so the owner can look at it without logging out here
const SESSION = 'firstkick:session:';
const LEAGUES = 'firstkick:leagues';
const SUPPORT = 'firstkick:support'; // { salt, hash }, set on the owner page
const IDLE_SECONDS = 60 * 60;
const PLAYER_SECONDS = 30 * 24 * 60 * 60;
const WINDOW_MS = 15 * 60 * 1000;
/* These are always on the owner page. More can be added there. The owner gives each one its login. */
const FIRST = Object.fromEntries(['FKSL', 'FVL', 'KSL', 'BFA', 'UVL', 'VRFN', 'VXL', 'LUKE', 'CH', 'STATZONE', 'VRHL', 'FKL'].map((league) => [league.toLowerCase(), { league, manager: '', user: '', salt: '', hash: '' }]));

const sha = (text) => crypto.createHash('sha256').update(String(text)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const hashOf = async (pass, salt) => (await scrypt(pass, salt, 32)).toString('hex');

async function leagues() {
  const raw = await redis.command('HGETALL', LEAGUES);
  const all = Object.fromEntries(Object.entries(FIRST).filter(([key]) => !closed.has(key)));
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

function tokenOf(request, which = COOKIE) {
  for (const part of String(request.headers.cookie || '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === which && /^[0-9a-f]{64}$/.test(value || '')) return SESSION + sha(value).toString('hex');
  }
  return null;
}
const cookie = (value, seconds, which = COOKIE) => `${which}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${process.env.RENDER ? '; Secure' : ''}`;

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

/* The help desk: { role: 'player', id }, { role: 'support' }, { role: 'owner' } or null */
async function whoHelps(request) {
  const key = tokenOf(request, HELP_COOKIE);
  const session = key && (await redis.get(key));
  if (session && session.role === 'player') { await redis.expire(key, PLAYER_SECONDS); return { role: 'player', id: session.id }; }
  if (session && session.role === 'support') {
    const s = await redis.get(SUPPORT);
    if (s && s.salt === session.mark) { await redis.expire(key, IDLE_SECONDS); return { role: 'support' }; }
    await redis.del(key);
  }
  const me = await whoIs(request);
  return me && me.role === 'owner' ? { role: 'owner' } : null;
}
async function helpSession(session) {
  const token = crypto.randomBytes(32).toString('hex');
  const long = session.role === 'player';
  await redis.command('SET', SESSION + sha(token).toString('hex'), JSON.stringify(session), 'EX', long ? PLAYER_SECONDS : IDLE_SECONDS);
  return cookie(token, long ? PLAYER_SECONDS : 12 * 60 * 60, HELP_COOKIE);
}
async function helpLogout(request) {
  const key = tokenOf(request, HELP_COOKIE);
  if (key) { await redis.del(key); return cookie('', 0, HELP_COOKIE); }
  return logout(request);
}
async function hasSupport() { return Boolean(await redis.get(SUPPORT)); }
/* An empty password switches the login off. Either way everybody who is logged in as support is logged out. */
async function saveSupport(body) {
  if (body.off === true) { await redis.del(SUPPORT); return null; }
  const pass = String(body.pass || '').trim();
  if (pass.length < 8 || pass.length > 200) return 'The password needs at least 8 characters.';
  const salt = crypto.randomBytes(16).toString('hex');
  await redis.set(SUPPORT, { salt, hash: await hashOf(pass, salt) });
  return null;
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
  } else if (name === SUPPORT_USER) {
    const s = await redis.get(SUPPORT);
    const hash = await hashOf(word, s ? s.salt : 'nobody');
    if (s && same(hash, s.hash)) { tries.delete(ip); return { status: 200, go: '/help', cookie: await helpSession({ role: 'support', mark: s.salt }) }; }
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
  if ([OWNER_USER, SUPPORT_USER].includes(user.toLowerCase()) || Object.entries(all).some(([k, l]) => k !== key && l.user.toLowerCase() === user.toLowerCase())) return 'That username is already used.';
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

module.exports = { sha, same, whoHelps, helpSession, helpLogout, hasSupport, saveSupport, visitor, whoIs, login, logout, leagues, saveLeague, stopLeague };
