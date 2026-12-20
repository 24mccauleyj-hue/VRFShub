const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const handleBadges = require('./badges-api');

// 0.0.0.0 lets Render (and other hosts) reach the server. Render sets PORT for you.
const HOST = '0.0.0.0';
const PORT = Number(process.env.PORT) || 3000;
const API_URL = process.env.VRFS_API_URL || 'https://vrfs.sebyplay.xyz/lockerchecker/api.php';
const PROJECT_DIR = __dirname;
console.log('Serving files from:', PROJECT_DIR);
const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/lookup', ['lookup.html', 'text/html; charset=utf-8']],
  ['/lookup.html', ['lookup.html', 'text/html; charset=utf-8']],
  ['/hub.js', ['hub.js', 'text/javascript; charset=utf-8']],
  ['/locker', ['locker.html', 'text/html; charset=utf-8']],
  ['/locker.html', ['locker.html', 'text/html; charset=utf-8']],
  ['/hub.css', ['hub.css', 'text/css; charset=utf-8']],
  ['/locker.css', ['locker.css', 'text/css; charset=utf-8']],
  ['/locker.js', ['locker.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/script.js', ['script.js', 'text/javascript; charset=utf-8']],
  ['/data/items.json', ['data/items.json', 'application/json; charset=utf-8']],
  ['/assets/img/vrfs-logo.png', ['assets/img/vrfs-logo.png', 'image/png']],
  ['/login', ['login.html', 'text/html; charset=utf-8']],
  ['/login.html', ['login.html', 'text/html; charset=utf-8']],
  ['/login.css', ['login.css', 'text/css; charset=utf-8']],
  ['/login.js', ['login.js', 'text/javascript; charset=utf-8']],
  ['/account.js', ['account.js', 'text/javascript; charset=utf-8']],
  ['/badges.js', ['badges.js', 'text/javascript; charset=utf-8']],
  ['/owner', ['owner.html', 'text/html; charset=utf-8']],
  ['/owner.html', ['owner.html', 'text/html; charset=utf-8']],
  ['/owner.css', ['owner.css', 'text/css; charset=utf-8']],
  ['/owner.js', ['owner.js', 'text/javascript; charset=utf-8']],
  ['/assets/img/badges/dev.png', ['assets/img/badges/dev.png', 'image/png']],
  ['/assets/img/badges/verified.png', ['assets/img/badges/verified.png', 'image/png']],
  ['/assets/img/badges/beta.png', ['assets/img/badges/beta.png', 'image/png']],
]);

function sendJson(response, statusCode, data, extraHeaders = {}) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  response.end(JSON.stringify(data));
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16000) throw new Error('Request body is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function proxyApi(response, action, { method = 'GET', uid, body } = {}) {
  const upstreamUrl = new URL(API_URL);
  upstreamUrl.searchParams.set('action', action);
  if (uid) upstreamUrl.searchParams.set('uid', uid);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  try {
    const upstreamResponse = await fetch(upstreamUrl, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const responseBody = await upstreamResponse.text();
    response.writeHead(upstreamResponse.status, {
      'Content-Type': upstreamResponse.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end(responseBody);
  } catch (error) {
    const timedOut = error.name === 'AbortError';
    sendJson(response, timedOut ? 504 : 502, {
      error: timedOut ? 'The lookup service took too long to respond. Try again.' : 'The lookup service could not be reached. Check your internet connection and try again.',
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function proxyAvatarDownload(response, uid) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const avatarUrl = `https://userpic.vrfs.org/avatar/avatar-pics/${uid}.png`;
    const upstreamResponse = await fetch(avatarUrl, {
      headers: { Accept: 'image/*' },
      signal: controller.signal,
    });

    if (!upstreamResponse.ok) {
      return sendJson(response, upstreamResponse.status === 404 ? 404 : 502, {
        error: 'This player picture could not be downloaded.',
      });
    }

    const image = Buffer.from(await upstreamResponse.arrayBuffer());
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (image.length < pngSignature.length || !image.subarray(0, pngSignature.length).equals(pngSignature)) {
      return sendJson(response, 502, { error: 'The picture service returned an invalid file.' });
    }

    response.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': image.length,
      'Content-Disposition': `attachment; filename="vrfs-avatar-${uid}.png"`,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(image);
  } catch (error) {
    const timedOut = error.name === 'AbortError';
    sendJson(response, timedOut ? 504 : 502, {
      error: timedOut ? 'The picture took too long to download.' : 'The picture service could not be reached.',
    });
  } finally {
    clearTimeout(timeout);
  }
}

/* ==========================================================================
   VRFS account login

   Two ways in:
   1. VR code: a player proves an account is theirs by temporarily setting
      their in-game username to a one-time code.
   2. Password: once logged in with a VR code, a player can set a password
      and use it from then on (no VR needed).

   Everything is checked here on the server. Challenges and sessions live in
   memory: restarting the server logs everyone out. Passwords are saved
   (hashed with scrypt, never as plain text) in data/accounts.json, so they
   survive restarts.

   On Render the disk is wiped on every deploy unless you add a persistent
   disk. If you add one, set the ACCOUNTS_FILE environment variable to a path
   on that disk, for example /var/data/accounts.json.
   ========================================================================== */

const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I or O (look like 1 and 0)
const CODE_DIGITS = '23456789'; // no 0 or 1
const CHALLENGE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_VERIFY_ATTEMPTS = 40;
const VERIFY_COOLDOWN_MS = 2000;
const START_LIMIT = { max: 20, windowMs: 10 * 60 * 1000 };
const MAX_STORED = 5000;
const CHALLENGE_COOKIE = 'vrfs_login';
const SESSION_COOKIE = 'vrfs_session';

const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
const PW_WINDOW_MS = 15 * 60 * 1000;
const PW_MAX_PER_ACCOUNT = 8; // tries per IP + player ID per window
const PW_MAX_PER_IP = 30; // tries per IP per window
const ACCOUNTS_FILE = process.env.ACCOUNTS_FILE || path.join(PROJECT_DIR, 'data', 'accounts.json');

const challenges = new Map(); // secret token -> { uid, code, player, expiresAt, attempts, lastAttempt }
const sessions = new Map(); // session id -> { user, method, expiresAt }
const startHits = new Map(); // ip -> [timestamps]
const pwHits = new Map(); // key -> [timestamps]

/* ---------- Saved passwords ---------- */

function loadAccounts() {
  try {
    const raw = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8'));
    const clean = {};
    for (const [uid, record] of Object.entries(raw)) {
      if (!/^\d{1,20}$/.test(uid) || !record) continue;
      if (typeof record.salt !== 'string' || typeof record.hash !== 'string') continue;
      clean[uid] = { salt: record.salt, hash: record.hash, updatedAt: Number(record.updatedAt) || 0 };
    }
    return clean;
  } catch (_) {
    return {};
  }
}

let accounts = loadAccounts();

function saveAccounts() {
  fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
  const tmp = ACCOUNTS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(accounts, null, 2));
  fs.renameSync(tmp, ACCOUNTS_FILE); // atomic, so a crash can't leave a half-written file
}

const DUMMY_SALT = crypto.randomBytes(16);

function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(password, salt);
  return { salt: salt.toString('hex'), hash: key.toString('hex') };
}

/** Always does the same work, even for IDs without a password, so timing doesn't leak who has one. */
async function checkPassword(uid, password) {
  const record = accounts[uid];
  const salt = record ? Buffer.from(record.salt, 'hex') : DUMMY_SALT;
  const key = await scryptAsync(password, salt);
  if (!record) return false;
  const stored = Buffer.from(record.hash, 'hex');
  return stored.length === key.length && crypto.timingSafeEqual(stored, key);
}

/* ---------- Helpers ---------- */

function randomToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function randomCode() {
  const pick = (set) => set[crypto.randomInt(set.length)];
  return `${pick(CODE_LETTERS)}${pick(CODE_LETTERS)}${pick(CODE_LETTERS)}-${pick(CODE_DIGITS)}${pick(CODE_DIGITS)}${pick(CODE_DIGITS)}`;
}

function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (name) cookies[name] = part.slice(index + 1).trim();
  }
  return cookies;
}

function cookieHeader(name, value, maxAgeSeconds) {
  // Secure is added when the site is served over https (Render does this).
  const secure = process.env.RENDER ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function clearCookie(name) {
  return cookieHeader(name, '', 0);
}

/**
 * The visitor's real IP. Behind Render's proxy, socket.remoteAddress is the
 * proxy itself, so the first address in X-Forwarded-For is used instead.
 */
function getClientIp(request) {
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return request.socket.remoteAddress || 'unknown';
}

/** Browsers send Origin on POST. Refuse requests that come from another site. */
function isSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch (_) {
    return false;
  }
}

/** Records a hit. Returns 0 if allowed, otherwise the seconds to wait. */
function hitLimit(map, key, max, windowMs) {
  const now = Date.now();
  const hits = (map.get(key) || []).filter((time) => now - time < windowMs);
  if (hits.length >= max) {
    map.set(key, hits);
    return Math.ceil((hits[0] + windowMs - now) / 1000);
  }
  hits.push(now);
  map.set(key, hits);
  return 0;
}

function startLimitWait(ip) {
  return hitLimit(startHits, ip, START_LIMIT.max, START_LIMIT.windowMs);
}

function passwordLimitWait(ip, uid) {
  const wait = hitLimit(pwHits, `ip:${ip}`, PW_MAX_PER_IP, PW_WINDOW_MS) || hitLimit(pwHits, `id:${ip}|${uid}`, PW_MAX_PER_ACCOUNT, PW_WINDOW_MS);
  dropOldest(pwHits);
  return wait;
}

function dropOldest(map) {
  while (map.size > MAX_STORED) map.delete(map.keys().next().value);
}

setInterval(() => {
  const now = Date.now();
  for (const [key, value] of challenges) if (value.expiresAt <= now) challenges.delete(key);
  for (const [key, value] of sessions) if (value.expiresAt <= now) sessions.delete(key);
  for (const [key, hits] of startHits) {
    const recent = hits.filter((time) => now - time < START_LIMIT.windowMs);
    if (recent.length) startHits.set(key, recent);
    else startHits.delete(key);
  }
  for (const [key, hits] of pwHits) {
    const recent = hits.filter((time) => now - time < PW_WINDOW_MS);
    if (recent.length) pwHits.set(key, recent);
    else pwHits.delete(key);
  }
}, 60 * 1000).unref();

/** What the browser is told about a logged-in player. */
function playerView(player) {
  return {
    uid: player.uid,
    username: player.username || `Player ${player.uid}`,
    avatar: player.avatar,
  };
}

function createSession(user, method) {
  const id = randomToken();
  sessions.set(id, { user, method, expiresAt: Date.now() + SESSION_TTL_MS });
  dropOldest(sessions);
  return id;
}

/* ---------- Looking up a player ----------
   Usernames come from the VRFS username endpoint (api.vrfs.gg). The community
   API (API_URL) is a backup for usernames and the source of the picture URL.
   If neither knows a username, the player is still found and shows as
   "Player <id>" on the site. */

const USERNAME_API_URL = process.env.VRFS_USERNAME_API_URL || 'https://api.vrfs.gg/webhooks/v1/get_username.php';
const LOOKUP_CACHE_MS = 30 * 1000;
const lookupCache = new Map(); // uid -> { expiresAt, result }

async function fetchWithTimeout(url, headers = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const upstream = await fetch(url, { headers, signal: controller.signal });
    const text = await upstream.text();
    return { ok: upstream.ok, status: upstream.status, text: text.slice(0, 4000) };
  } finally {
    clearTimeout(timeout);
  }
}

/** The endpoint may answer with plain text or JSON. Returns a username or ''. */
function parseUsernameBody(text) {
  const body = String(text || '').trim();
  if (!body) return '';
  if (['null', 'none', 'unknown', 'undefined', 'false'].includes(body.toLowerCase())) return '';

  try {
    const data = JSON.parse(body);
    if (typeof data === 'string') return data.trim().slice(0, 64);
    if (data && typeof data === 'object') {
      if (data.ok === false || data.error || data.success === false) return '';
      const nested = data.data && typeof data.data === 'object' ? data.data : {};
      const value = [data.username, data.name, data.user, data.displayName, nested.username, nested.name]
        .find((item) => typeof item === 'string' && item.trim());
      return value ? value.trim().slice(0, 64) : '';
    }
    return '';
  } catch (_) {
    /* not JSON: treat short plain text as the username */
  }
  if (/[<>{}\n\r]/.test(body) || body.length > 64) return '';
  return body;
}

async function fetchOfficialUsername(uid) {
  const url = new URL(USERNAME_API_URL);
  url.searchParams.set('uid', uid);
  try {
    const result = await fetchWithTimeout(url, { Accept: 'application/json, text/plain, */*' });
    if (!result.ok) return { state: result.status === 404 ? 'missing' : 'error', username: '' };
    const username = parseUsernameBody(result.text);
    return { state: username ? 'ok' : 'empty', username };
  } catch (_) {
    return { state: 'error', username: '' };
  }
}

async function fetchCommunityLookup(uid) {
  const url = new URL(API_URL);
  url.searchParams.set('action', 'lookup');
  url.searchParams.set('uid', uid);
  try {
    const result = await fetchWithTimeout(url, { Accept: 'application/json' });
    let data = null;
    try {
      data = JSON.parse(result.text);
    } catch (_) {
      /* not JSON */
    }
    if (data && data.ok === true && (data.uid == null || String(data.uid) === uid)) {
      return {
        state: 'ok',
        username: typeof data.username === 'string' ? data.username.trim() : '',
        avatar: typeof data.avatar === 'string' && /^https?:\/\//i.test(data.avatar.trim()) ? data.avatar.trim() : '',
      };
    }
    if (result.status === 400 || result.status === 404 || (data && data.ok === false)) return { state: 'not_found', username: '', avatar: '' };
    return { state: 'error', username: '', avatar: '' };
  } catch (_) {
    return { state: 'error', username: '', avatar: '' };
  }
}

/**
 * Look up a player. Resolves to { status, player? } where status is
 * 'ok' (has a username), 'no_username' (exists, no name), 'not_found'
 * or 'unavailable'. Pass { cache: true } for a 30 second cache; leave it off
 * when a fresh answer matters (verifying a username code).
 */
async function fetchPlayer(uid, { cache = false } = {}) {
  if (cache) {
    const hit = lookupCache.get(uid);
    if (hit && hit.expiresAt > Date.now()) return hit.result;
  }

  const [official, community] = await Promise.all([fetchOfficialUsername(uid), fetchCommunityLookup(uid)]);
  const avatar = community.avatar || `https://userpic.vrfs.org/avatar/avatar-pics/${uid}.png`;
  const username = official.username || community.username || '';

  let result;
  if (username) {
    result = { status: 'ok', player: { uid, username, avatar } };
  } else if (community.state === 'not_found' && official.state !== 'error') {
    result = { status: 'not_found' };
  } else if (official.state === 'error' && community.state !== 'ok') {
    result = { status: 'unavailable' };
  } else {
    result = { status: 'no_username', player: { uid, username: null, avatar } };
  }

  if (cache && (result.status === 'ok' || result.status === 'no_username')) {
    lookupCache.set(uid, { expiresAt: Date.now() + LOOKUP_CACHE_MS, result });
    while (lookupCache.size > 2000) lookupCache.delete(lookupCache.keys().next().value);
  }
  return result;
}

function getSession(request) {
  const id = parseCookies(request.headers.cookie)[SESSION_COOKIE];
  const session = id && sessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(id);
    return null;
  }
  return { id, user: session.user, method: session.method };
}

/* ---------- Login with a VR code ---------- */

async function handleLoginStart(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Use POST to start a login.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { error: 'This request came from another site.' });

  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { error: 'The login request was not valid JSON.' });
  }
  const uid = String(payload?.uid || '');
  if (!/^\d{1,20}$/.test(uid)) return sendJson(response, 400, { error: 'Enter a numeric player ID.' });

  const wait = startLimitWait(getClientIp(request));
  if (wait) {
    return sendJson(response, 429, { error: 'Too many login attempts. Please try again in a few minutes.', retryAfter: wait }, { 'Retry-After': String(wait) });
  }

  const result = await fetchPlayer(uid);
  if (result.status === 'not_found') return sendJson(response, 404, { error: 'No player found with that ID.' });
  if (result.status === 'no_username') return sendJson(response, 422, { error: 'VRFS has no username for that ID right now, so it can\'t be used to log in.' });
  if (result.status !== 'ok') return sendJson(response, 502, { error: 'The VRFS service could not be reached. Try again in a moment.' });

  // Every start makes a brand-new code. An existing pending code is never handed out again.
  const oldToken = parseCookies(request.headers.cookie)[CHALLENGE_COOKIE];
  if (oldToken) challenges.delete(oldToken);

  const token = randomToken();
  const code = randomCode();
  challenges.set(token, {
    uid,
    code,
    player: result.player,
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
    attempts: 0,
    lastAttempt: 0,
  });
  dropOldest(challenges);

  sendJson(response, 200, {
    ok: true,
    code,
    expiresIn: CHALLENGE_TTL_MS / 1000,
    player: playerView(result.player),
  }, { 'Set-Cookie': cookieHeader(CHALLENGE_COOKIE, token, CHALLENGE_TTL_MS / 1000) });
}

async function handleLoginVerify(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Use POST to check a login.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { error: 'This request came from another site.' });

  const token = parseCookies(request.headers.cookie)[CHALLENGE_COOKIE];
  const challenge = token && challenges.get(token);
  if (!challenge) {
    return sendJson(response, 400, { ok: false, reason: 'no_challenge', error: 'There is no login in progress. Start again to get a new code.' });
  }

  const now = Date.now();
  if (challenge.expiresAt <= now) {
    challenges.delete(token);
    return sendJson(response, 410, { ok: false, reason: 'expired', error: 'That code has expired. Start again to get a new one.' }, { 'Set-Cookie': clearCookie(CHALLENGE_COOKIE) });
  }
  if (now - challenge.lastAttempt < VERIFY_COOLDOWN_MS) {
    return sendJson(response, 429, { ok: false, reason: 'slow_down', error: 'Give it a couple of seconds, then check again.' });
  }
  challenge.lastAttempt = now;
  challenge.attempts += 1;
  if (challenge.attempts > MAX_VERIFY_ATTEMPTS) {
    challenges.delete(token);
    return sendJson(response, 429, { ok: false, reason: 'too_many', error: 'Too many checks. Start again to get a new code.' }, { 'Set-Cookie': clearCookie(CHALLENGE_COOKIE) });
  }

  // Always ask for a fresh answer here (no cache), so a rename shows up straight away.
  const result = await fetchPlayer(challenge.uid);
  if (result.status === 'not_found') return sendJson(response, 404, { ok: false, reason: 'not_found', error: 'That player could not be found any more.' });
  if (result.status === 'no_username') return sendJson(response, 200, { ok: false, reason: 'mismatch', seen: '(no username shown yet)' });
  if (result.status !== 'ok') return sendJson(response, 502, { ok: false, reason: 'unavailable', error: 'The VRFS service could not be reached. Try again in a moment.' });

  const seen = result.player.username;
  if (seen.trim().toUpperCase() !== challenge.code) {
    return sendJson(response, 200, { ok: false, reason: 'mismatch', seen });
  }

  // Match: the challenge is used up and a session begins. The profile shown on
  // the site is the one captured at the start, before the name became the code.
  challenges.delete(token);
  const user = playerView(challenge.player);
  const sessionId = createSession(user, 'vr');

  sendJson(response, 200, { ok: true, user, method: 'vr', hasPassword: Boolean(accounts[user.uid]) }, {
    'Set-Cookie': [
      cookieHeader(SESSION_COOKIE, sessionId, SESSION_TTL_MS / 1000),
      clearCookie(CHALLENGE_COOKIE),
    ],
  });
}

/* ---------- Login with a password ---------- */

async function handlePasswordLogin(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Use POST to log in.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { error: 'This request came from another site.' });

  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: 'The login request was not valid JSON.' });
  }
  const uid = String(payload?.uid || '');
  const password = typeof payload?.password === 'string' ? payload.password : '';
  if (!/^\d{1,20}$/.test(uid)) return sendJson(response, 400, { ok: false, error: 'Enter a numeric player ID.' });
  if (!password || password.length > PASSWORD_MAX) return sendJson(response, 400, { ok: false, error: 'Enter your password.' });

  const wait = passwordLimitWait(getClientIp(request), uid);
  if (wait) {
    return sendJson(response, 429, { ok: false, error: 'Too many password tries. Please wait a few minutes and try again, or use the VR code.', retryAfter: wait }, { 'Retry-After': String(wait) });
  }

  let good = false;
  try {
    good = await checkPassword(uid, password);
  } catch (_) {
    return sendJson(response, 500, { ok: false, error: 'Something went wrong. Please try again.' });
  }
  if (!good) {
    return sendJson(response, 401, { ok: false, error: 'Wrong ID or password. If you have not set a password yet, log in with the VR code instead.' });
  }

  // Get the picture and name for the header. If VRFS can't be reached, still let them in.
  const result = await fetchPlayer(uid, { cache: true });
  const player = result.player || { uid, username: null, avatar: `https://userpic.vrfs.org/avatar/avatar-pics/${uid}.png` };
  const user = playerView(player);
  const sessionId = createSession(user, 'password');

  const oldToken = parseCookies(request.headers.cookie)[CHALLENGE_COOKIE];
  if (oldToken) challenges.delete(oldToken);

  sendJson(response, 200, { ok: true, user, method: 'password', hasPassword: true }, {
    'Set-Cookie': [
      cookieHeader(SESSION_COOKIE, sessionId, SESSION_TTL_MS / 1000),
      clearCookie(CHALLENGE_COOKIE),
    ],
  });
}

/* ---------- Set or change a password (must be logged in) ----------
   Logged in with a VR code: can set or reset the password freely
   (that is the "forgot my password" route).
   Logged in with a password: must give the current password to change it. */

async function handleSetPassword(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Use POST to set a password.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { error: 'This request came from another site.' });

  const session = getSession(request);
  if (!session) return sendJson(response, 401, { ok: false, error: 'Log in first.' });

  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: 'That request was not valid.' });
  }
  const password = typeof payload?.password === 'string' ? payload.password : '';
  const current = typeof payload?.current === 'string' ? payload.current : '';
  if (password.length < PASSWORD_MIN) return sendJson(response, 400, { ok: false, error: `Use at least ${PASSWORD_MIN} characters.` });
  if (password.length > PASSWORD_MAX) return sendJson(response, 400, { ok: false, error: `Use at most ${PASSWORD_MAX} characters.` });

  const uid = String(session.user.uid);

  if (accounts[uid] && session.method !== 'vr') {
    const wait = passwordLimitWait(getClientIp(request), uid);
    if (wait) return sendJson(response, 429, { ok: false, error: 'Too many tries. Please wait a few minutes.', retryAfter: wait }, { 'Retry-After': String(wait) });
    if (!current) return sendJson(response, 403, { ok: false, error: 'Enter your current password.' });
    let same = false;
    try {
      same = await checkPassword(uid, current);
    } catch (_) {
      return sendJson(response, 500, { ok: false, error: 'Something went wrong. Please try again.' });
    }
    if (!same) return sendJson(response, 403, { ok: false, error: 'Your current password is wrong.' });
  }

  let record;
  try {
    record = await hashPassword(password);
  } catch (_) {
    return sendJson(response, 500, { ok: false, error: 'Something went wrong. Please try again.' });
  }

  const previous = accounts[uid];
  accounts[uid] = { ...record, updatedAt: Date.now() };
  try {
    saveAccounts();
  } catch (_) {
    if (previous) accounts[uid] = previous;
    else delete accounts[uid];
    return sendJson(response, 500, { ok: false, error: 'The password could not be saved. Check that the data folder can be written to.' });
  }

  // Log this player out everywhere else.
  for (const [id, other] of sessions) {
    if (String(other.user.uid) === uid && id !== session.id) sessions.delete(id);
  }

  sendJson(response, 200, { ok: true, hasPassword: true });
}

/* ---------- Server ---------- */

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url, `http://${request.headers.host || `localhost:${PORT}`}`);

  // Badges + owner dashboard API (see badges-api.js)
  if (await handleBadges(request, response, requestUrl)) return;

  if (requestUrl.pathname === '/api/login/start') return handleLoginStart(request, response);
  if (requestUrl.pathname === '/api/login/verify') return handleLoginVerify(request, response);
  if (requestUrl.pathname === '/api/login/password') return handlePasswordLogin(request, response);
  if (requestUrl.pathname === '/api/account/password') return handleSetPassword(request, response);

  if (requestUrl.pathname === '/api/session') {
    if (request.method !== 'GET') return sendJson(response, 405, { error: 'Use GET to read the session.' });
    const session = getSession(request);
    return sendJson(response, 200, session
      ? { ok: true, user: session.user, method: session.method, hasPassword: Boolean(accounts[String(session.user.uid)]) }
      : { ok: false });
  }

  if (requestUrl.pathname === '/api/logout') {
    if (request.method !== 'POST') return sendJson(response, 405, { error: 'Use POST to log out.' });
    if (!isSameOrigin(request)) return sendJson(response, 403, { error: 'This request came from another site.' });
    const session = getSession(request);
    if (session) sessions.delete(session.id);
    return sendJson(response, 200, { ok: true }, { 'Set-Cookie': clearCookie(SESSION_COOKIE) });
  }

  if (requestUrl.pathname === '/api/lookup') {
    if (request.method !== 'GET') {
      return sendJson(response, 405, { error: 'Use GET to look up a player.' });
    }

    const uid = requestUrl.searchParams.get('uid') || '';
    if (!/^\d+$/.test(uid)) {
      return sendJson(response, 400, { error: 'Enter a numeric player ID.' });
    }
    const result = await fetchPlayer(uid, { cache: true });
    if (result.status === 'not_found') return sendJson(response, 404, { ok: false, error: 'No player found with that ID.' });
    if (result.status === 'unavailable') return sendJson(response, 502, { error: 'The lookup service could not be reached. Try again in a moment.' });
    return sendJson(response, 200, { ok: true, uid, username: result.player.username, avatar: result.player.avatar });
  }

  if (requestUrl.pathname === '/api/avatar') {
    if (request.method !== 'GET') {
      return sendJson(response, 405, { error: 'Use GET to download a player picture.' });
    }
    const uid = requestUrl.searchParams.get('uid') || '';
    if (!/^\d+$/.test(uid)) {
      return sendJson(response, 400, { error: 'A numeric player ID is required.' });
    }
    await proxyAvatarDownload(response, uid);
    return;
  }

  if (requestUrl.pathname === '/api/check') {
    if (request.method !== 'POST') {
      return sendJson(response, 405, { error: 'Use POST to check item ownership.' });
    }
    let payload;
    try {
      payload = await readJsonBody(request);
    } catch (_) {
      return sendJson(response, 400, { error: 'The ownership check request was not valid JSON.' });
    }
    const uid = String(payload?.uid || '');
    const skus = Array.isArray(payload?.skus) ? payload.skus.slice(0, 5) : [];
    const skusAreValid = skus.length > 0 && skus.every((sku) =>
      typeof sku === 'string' && sku.trim().length > 0 && sku.length <= 160 && !/[\u0000-\u001f]/.test(sku),
    );
    if (!/^\d+$/.test(uid) || !skusAreValid) {
      return sendJson(response, 400, { error: 'A numeric player ID and valid item SKU are required.' });
    }
    await proxyApi(response, 'check', { method: 'POST', body: { uid, skus } });
    return;
  }

  const file = publicFiles.get(requestUrl.pathname);
  if (!file || request.method !== 'GET') {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }

  const [fileName, contentType] = file;
  fs.readFile(path.join(PROJECT_DIR, fileName), (error, content) => {
    if (error) {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Could not load the website file.');
      return;
    }
    response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
    response.end(content);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`VRFS Hub is running on port ${PORT}`);
});
