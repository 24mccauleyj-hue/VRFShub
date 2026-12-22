const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const handleBadges = require('./badges-api');
const createChat = require('./chat-api');

// 0.0.0.0 lets Render reach the server. Render sets PORT for you.
const HOST = '0.0.0.0';
const PORT = Number(process.env.PORT) || 3000;
const API_URL = process.env.VRFS_API_URL || 'https://vrfs.sebyplay.xyz/lockerchecker/api.php';
const PROJECT_DIR = __dirname;
console.log('Serving files from:', PROJECT_DIR);

const HTML = 'text/html; charset=utf-8';
const CSS = 'text/css; charset=utf-8';
const JS = 'text/javascript; charset=utf-8';

const publicFiles = new Map([
  ['/', ['index.html', HTML]],
  ['/index.html', ['index.html', HTML]],
  ['/lookup', ['lookup.html', HTML]],
  ['/lookup.html', ['lookup.html', HTML]],
  ['/locker', ['locker.html', HTML]],
  ['/locker.html', ['locker.html', HTML]],
  ['/login', ['login.html', HTML]],
  ['/login.html', ['login.html', HTML]],
  ['/owner', ['owner.html', HTML]],
  ['/owner.html', ['owner.html', HTML]],
  ['/chat', ['chat.html', HTML]],
  ['/chat.html', ['chat.html', HTML]],
  ['/hub.css', ['hub.css', CSS]],
  ['/style.css', ['style.css', CSS]],
  ['/locker.css', ['locker.css', CSS]],
  ['/login.css', ['login.css', CSS]],
  ['/login-extra.css', ['login-extra.css', CSS]],
  ['/owner.css', ['owner.css', CSS]],
  ['/chat.css', ['chat.css', CSS]],
  ['/hub.js', ['hub.js', JS]],
  ['/script.js', ['script.js', JS]],
  ['/locker.js', ['locker.js', JS]],
  ['/login.js', ['login.js', JS]],
  ['/account.js', ['account.js', JS]],
  ['/badges.js', ['badges.js', JS]],
  ['/owner.js', ['owner.js', JS]],
  ['/chat.js', ['chat.js', JS]],
  ['/password.js', ['password.js', JS]],
  ['/data/items.json', ['data/items.json', 'application/json; charset=utf-8']],
  ['/assets/img/vrfs-logo.png', ['assets/img/vrfs-logo.png', 'image/png']],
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
    const upstreamResponse = await fetch(avatarUrl(uid), {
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
   Accounts: username + password, or "Log in with VRFS" (one-time code).
   Passwords are hashed with scrypt. Accounts are saved in data/users.json.
   On Render, set USERS_FILE to a path on a persistent disk or they are wiped
   on deploy. Sessions live in memory, so a restart logs everyone out.
   ========================================================================== */

const USERS_FILE = process.env.USERS_FILE || path.join(PROJECT_DIR, 'data', 'users.json');
// Password accounts start at a huge number so they never clash with a VRFS player ID.
const FIRST_ACCOUNT_ID = 900000000000;
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,20}$/;
const PFP_RE = /^\d{1,20}$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE = 'vrfs_session';
const MAX_STORED = 5000;

const SIGNUP_LIMIT = { max: 10, windowMs: 60 * 60 * 1000 };
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_PER_ACCOUNT = 8;
const LOGIN_MAX_PER_IP = 30;

const VRFS_START_LIMIT = { max: 20, windowMs: 60 * 60 * 1000 };
const VRFS_CHECK_LIMIT = { max: 80, windowMs: 15 * 60 * 1000 };
const CHALLENGE_TTL_MS = 10 * 60 * 1000;

// Logins are saved to a file so a restart doesn't log people out.
const SESSIONS_FILE = process.env.SESSIONS_FILE || path.join(PROJECT_DIR, 'data', 'sessions.json');
const sessions = new Map();
try {
  for (const [key, value] of JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'))) sessions.set(key, value);
} catch (_) {
  /* no saved logins yet */
}
function saveSessions() {
  try {
    fs.mkdirSync(path.dirname(SESSIONS_FILE), { recursive: true });
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify([...sessions]));
  } catch (error) {
    console.error('Could not save logins:', error.message);
  }
}
// Only a hash of each login cookie is kept on disk.
const sessionKey = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const signupHits = new Map();
const loginHits = new Map();
const vrfsStartHits = new Map();
const vrfsCheckHits = new Map();
const challenges = new Map();

/* ---------- Saved accounts ---------- */

function loadUsers() {
  const empty = { nextId: FIRST_ACCOUNT_ID, users: {} };
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Could not read', USERS_FILE, '-', error.message);
    return empty;
  }
  const users = {};
  let nextId = Math.max(Number(raw && raw.nextId) || 0, FIRST_ACCOUNT_ID);
  for (const [key, r] of Object.entries((raw && raw.users) || {})) {
    if (!r || typeof r.username !== 'string' || typeof r.salt !== 'string' || typeof r.hash !== 'string') continue;
    if (!Number.isInteger(r.id) || !PFP_RE.test(String(r.pfpId))) continue;
    users[key] = {
      id: r.id,
      username: r.username,
      salt: r.salt,
      hash: r.hash,
      pfpId: String(r.pfpId),
      createdAt: Number(r.createdAt) || 0,
      vrfs: r.vrfs === true,
    };
    if (!r.vrfs) nextId = Math.max(nextId, r.id + 1);
  }
  return { nextId, users };
}

const db = loadUsers();

function saveUsers() {
  fs.mkdirSync(path.dirname(USERS_FILE), { recursive: true });
  const tmp = USERS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, USERS_FILE);
}

/* ---------- Passwords ---------- */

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

// Does the same work when the username doesn't exist, so timing doesn't reveal names.
async function checkPassword(record, password) {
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
  const secure = process.env.RENDER ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function clearCookie(name) {
  return cookieHeader(name, '', 0);
}

function getClientIp(request) {
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return request.socket.remoteAddress || 'unknown';
}

function isSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch (_) {
    return false;
  }
}

// Returns 0 if allowed, otherwise the seconds to wait.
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

function dropOldest(map) {
  while (map.size > MAX_STORED) map.delete(map.keys().next().value);
}

function loginLimitWait(ip, key) {
  const wait = hitLimit(loginHits, `ip:${ip}`, LOGIN_MAX_PER_IP, LOGIN_WINDOW_MS)
    || hitLimit(loginHits, `id:${ip}|${key}`, LOGIN_MAX_PER_ACCOUNT, LOGIN_WINDOW_MS);
  dropOldest(loginHits);
  return wait;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, value] of sessions) if (value.expiresAt <= now) sessions.delete(key);
  for (const [key, value] of challenges) if (value.expiresAt <= now) challenges.delete(key);
  const prune = (map, windowMs) => {
    for (const [key, hits] of map) {
      const recent = hits.filter((time) => now - time < windowMs);
      if (recent.length) map.set(key, recent);
      else map.delete(key);
    }
  };
  prune(signupHits, SIGNUP_LIMIT.windowMs);
  prune(loginHits, LOGIN_WINDOW_MS);
  prune(vrfsStartHits, VRFS_START_LIMIT.windowMs);
  prune(vrfsCheckHits, VRFS_CHECK_LIMIT.windowMs);
}, 60 * 1000).unref();

function avatarUrl(pfpId) {
  return `https://userpic.vrfs.org/avatar/avatar-pics/${pfpId}.png`;
}

function userView(record) {
  return {
    uid: String(record.id),
    username: record.username,
    avatar: avatarUrl(record.pfpId),
    pfpId: record.pfpId,
    vrfs: record.vrfs === true,
  };
}

function vrfsUserView(info) {
  return { uid: info.uid, username: info.username, avatar: avatarUrl(info.uid), pfpId: info.uid, vrfs: true };
}

function storeSession(data) {
  const token = randomToken();
  sessions.set(sessionKey(token), { ...data, expiresAt: Date.now() + SESSION_TTL_MS });
  dropOldest(sessions);
  saveSessions();
  return token;
}

function getSession(request) {
  const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
  const id = token && sessionKey(token);
  const session = id && sessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(id);
    return null;
  }
  if (session.vrfs) {
    return { id, key: null, record: null, user: vrfsUserView(session.vrfs) };
  }
  const record = db.users[session.key];
  if (!record) {
    sessions.delete(id);
    return null;
  }
  return { id, key: session.key, record, user: userView(record) };
}

function sessionCookie(sessionId) {
  return { 'Set-Cookie': cookieHeader(SESSION_COOKIE, sessionId, SESSION_TTL_MS / 1000) };
}

/* ---------- Sign up ---------- */

async function handleSignup(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'Use POST to sign up.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { ok: false, error: 'This request came from another site.' });

  const wait = hitLimit(signupHits, getClientIp(request), SIGNUP_LIMIT.max, SIGNUP_LIMIT.windowMs);
  dropOldest(signupHits);
  if (wait) {
    return sendJson(response, 429, { ok: false, error: 'Too many sign-ups from this connection. Please try again later.', retryAfter: wait }, { 'Retry-After': String(wait) });
  }

  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: 'That request was not valid.' });
  }
  const username = typeof payload?.username === 'string' ? payload.username.trim() : '';
  const password = typeof payload?.password === 'string' ? payload.password : '';
  const pfpId = String(payload?.pfpId ?? '').trim();

  if (/^\d+$/.test(username)) {
    return sendJson(response, 400, { ok: false, error: 'Usernames need at least one letter or symbol.' });
  }
  if (!USERNAME_RE.test(username)) {
    return sendJson(response, 400, { ok: false, error: 'Usernames are 3 to 20 characters: letters, numbers, dots, dashes and underscores.' });
  }
  if (password.length < PASSWORD_MIN) return sendJson(response, 400, { ok: false, error: `Use at least ${PASSWORD_MIN} characters for your password.` });
  if (password.length > PASSWORD_MAX) return sendJson(response, 400, { ok: false, error: `Use at most ${PASSWORD_MAX} characters for your password.` });
  if (!PFP_RE.test(pfpId)) return sendJson(response, 400, { ok: false, error: 'Enter the numeric VRFS ID whose picture you want.' });

  const key = username.toLowerCase();
  const taken = { ok: false, error: 'That username is taken. Try another one.' };
  if (db.users[key]) return sendJson(response, 409, taken);

  let hashed;
  try {
    hashed = await hashPassword(password);
  } catch (_) {
    return sendJson(response, 500, { ok: false, error: 'Something went wrong. Please try again.' });
  }

  // Check again: the name may have been taken while hashing.
  if (db.users[key]) return sendJson(response, 409, taken);

  const previousNext = db.nextId;
  const record = { id: db.nextId, username, ...hashed, pfpId, createdAt: Date.now() };
  db.users[key] = record;
  db.nextId += 1;
  try {
    saveUsers();
  } catch (_) {
    delete db.users[key];
    db.nextId = previousNext;
    return sendJson(response, 500, { ok: false, error: 'The account could not be saved. Please try again later.' });
  }

  sendJson(response, 200, { ok: true, user: userView(record) }, sessionCookie(storeSession({ key })));
}

/* ---------- Log in ---------- */

async function handleLogin(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'Use POST to log in.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { ok: false, error: 'This request came from another site.' });

  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: 'That request was not valid.' });
  }
  const username = typeof payload?.username === 'string' ? payload.username.trim() : '';
  const password = typeof payload?.password === 'string' ? payload.password : '';
  if (!username || username.length > 40 || !password || password.length > PASSWORD_MAX) {
    return sendJson(response, 400, { ok: false, error: 'Enter your username and password.' });
  }

  const key = username.toLowerCase();
  const wait = loginLimitWait(getClientIp(request), key);
  if (wait) {
    return sendJson(response, 429, { ok: false, error: 'Too many tries. Please wait a few minutes and try again.', retryAfter: wait }, { 'Retry-After': String(wait) });
  }

  const record = db.users[key] || null;
  let good = false;
  try {
    good = await checkPassword(record, password);
  } catch (_) {
    return sendJson(response, 500, { ok: false, error: 'Something went wrong. Please try again.' });
  }
  if (!good) return sendJson(response, 401, { ok: false, error: 'Wrong username or password.' });

  sendJson(response, 200, { ok: true, user: userView(record) }, sessionCookie(storeSession({ key })));
}

/* ---------- Change picture ---------- */

async function handleSetAvatar(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'Use POST to change your picture.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { ok: false, error: 'This request came from another site.' });

  const session = getSession(request);
  if (!session) return sendJson(response, 401, { ok: false, error: 'Log in first.' });
  if (!session.record || session.record.vrfs) {
    return sendJson(response, 400, { ok: false, error: 'You logged in with VRFS, so your picture is your VRFS picture.' });
  }

  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: 'That request was not valid.' });
  }
  const pfpId = String(payload?.pfpId ?? '').trim();
  if (!PFP_RE.test(pfpId)) return sendJson(response, 400, { ok: false, error: 'Enter the numeric VRFS ID whose picture you want.' });

  const previous = session.record.pfpId;
  session.record.pfpId = pfpId;
  try {
    saveUsers();
  } catch (_) {
    session.record.pfpId = previous;
    return sendJson(response, 500, { ok: false, error: 'The change could not be saved. Please try again later.' });
  }
  sendJson(response, 200, { ok: true, user: userView(session.record) });
}

/* ---------- Password for VRFS logins (log in with your player ID) ---------- */

async function handleSetPassword(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'Use POST.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { ok: false, error: 'This request came from another site.' });
  const session = getSession(request);
  if (!session || !session.user.vrfs) return sendJson(response, 401, { ok: false, error: 'Log in with VRFS first.' });

  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: 'That request was not valid.' });
  }
  const password = typeof payload?.password === 'string' ? payload.password : '';
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return sendJson(response, 400, { ok: false, error: `Passwords are ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.` });
  }

  const uid = session.user.uid;
  const previous = db.users[uid];
  db.users[uid] = {
    id: Number(uid),
    username: session.user.username,
    ...(await hashPassword(password)),
    pfpId: uid,
    createdAt: Date.now(),
    vrfs: true,
  };
  try {
    saveUsers();
  } catch (_) {
    if (previous) db.users[uid] = previous;
    else delete db.users[uid];
    return sendJson(response, 500, { ok: false, error: 'Could not save. Try again later.' });
  }

  // Log out old sessions for this account, then start a fresh one.
  for (const [id, value] of sessions) if (value.key === uid || value.vrfs?.uid === uid) sessions.delete(id);
  sendJson(response, 200, { ok: true }, sessionCookie(storeSession({ key: uid })));
}

/* ---------- Player lookup ---------- */

const USERNAME_API_URL = process.env.VRFS_USERNAME_API_URL || 'https://api.vrfs.gg/webhooks/v1/get_username.php';
const LOOKUP_CACHE_MS = 30 * 1000;
const lookupCache = new Map();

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

// The endpoint may answer with plain text or JSON. Returns a username or ''.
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

async function fetchPlayer(uid, { cache = false } = {}) {
  if (cache) {
    const hit = lookupCache.get(uid);
    if (hit && hit.expiresAt > Date.now()) return hit.result;
  }

  const [official, community] = await Promise.all([fetchOfficialUsername(uid), fetchCommunityLookup(uid)]);
  const avatar = community.avatar || avatarUrl(uid);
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

/* ---------- Log in with VRFS ---------- */

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function makeCode() {
  let letters = '';
  for (let i = 0; i < 3; i += 1) letters += CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
  return `${letters}-${crypto.randomInt(100, 1000)}`;
}

async function handleVrfsStart(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'Use POST.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { ok: false, error: 'This request came from another site.' });

  const wait = hitLimit(vrfsStartHits, getClientIp(request), VRFS_START_LIMIT.max, VRFS_START_LIMIT.windowMs);
  dropOldest(vrfsStartHits);
  if (wait) {
    return sendJson(response, 429, { ok: false, error: 'Too many codes requested. Please try again later.', retryAfter: wait }, { 'Retry-After': String(wait) });
  }

  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: 'That request was not valid.' });
  }
  const uid = String(payload?.uid ?? '').trim();
  if (!PFP_RE.test(uid)) return sendJson(response, 400, { ok: false, error: 'Enter a numeric player ID.' });

  const result = await fetchPlayer(uid);
  if (result.status === 'not_found') return sendJson(response, 404, { ok: false, error: 'No player found with that ID.' });
  if (result.status === 'unavailable') return sendJson(response, 502, { ok: false, error: 'The VRFS service could not be reached. Try again in a moment.' });

  const token = randomToken();
  const code = makeCode();
  challenges.set(token, {
    uid,
    code,
    username: result.player.username || `Player ${uid}`,
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });
  dropOldest(challenges);

  sendJson(response, 200, { ok: true, challenge: token, code, expiresIn: Math.floor(CHALLENGE_TTL_MS / 1000) });
}

async function handleVrfsCheck(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'Use POST.' });
  if (!isSameOrigin(request)) return sendJson(response, 403, { ok: false, error: 'This request came from another site.' });

  const wait = hitLimit(vrfsCheckHits, getClientIp(request), VRFS_CHECK_LIMIT.max, VRFS_CHECK_LIMIT.windowMs);
  dropOldest(vrfsCheckHits);
  if (wait) {
    return sendJson(response, 429, { ok: false, error: 'Too many checks. Please wait a bit and try again.', retryAfter: wait }, { 'Retry-After': String(wait) });
  }

  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: 'That request was not valid.' });
  }
  const token = typeof payload?.challenge === 'string' ? payload.challenge : '';
  const challenge = token && challenges.get(token);
  if (!challenge || challenge.expiresAt <= Date.now()) {
    if (token) challenges.delete(token);
    return sendJson(response, 410, { ok: false, expired: true, error: 'That code has expired. Start again to get a new one.' });
  }

  const result = await fetchPlayer(challenge.uid);
  if (result.status === 'unavailable') {
    return sendJson(response, 502, { ok: false, error: 'The VRFS service could not be reached. Try again in a moment.' });
  }

  const current = result.player && result.player.username ? result.player.username.trim() : '';
  if (current.toLowerCase() !== challenge.code.toLowerCase()) {
    return sendJson(response, 200, {
      ok: false,
      pending: true,
      error: current
        ? `Your VRFS username is still "${current}". Change it to ${challenge.code}, then press Check again. It can take a moment to update.`
        : `We couldn't see ${challenge.code} as your username yet. Set it, then press Check again.`,
    });
  }

  challenges.delete(token);
  const info = { uid: challenge.uid, username: challenge.username };
  sendJson(response, 200, { ok: true, user: vrfsUserView(info) }, sessionCookie(storeSession({ vrfs: info })));
}

/* ---------- Live chat (see chat-api.js) ---------- */

const handleChat = createChat({ getSession, isSameOrigin, getClientIp, readJsonBody, sendJson });

/* ---------- Server ---------- */

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url, `http://${request.headers.host || `localhost:${PORT}`}`);

  if (await handleBadges(request, response, requestUrl)) return;
  if (await handleChat(request, response, requestUrl)) return;

  if (requestUrl.pathname === '/api/signup') return handleSignup(request, response);
  if (requestUrl.pathname === '/api/login') return handleLogin(request, response);
  if (requestUrl.pathname === '/api/vrfs/start') return handleVrfsStart(request, response);
  if (requestUrl.pathname === '/api/vrfs/check') return handleVrfsCheck(request, response);
  if (requestUrl.pathname === '/api/account/password') return handleSetPassword(request, response);
  if (requestUrl.pathname === '/api/account/avatar') return handleSetAvatar(request, response);

  if (requestUrl.pathname === '/api/session') {
    if (request.method !== 'GET') return sendJson(response, 405, { error: 'Use GET to read the session.' });
    const session = getSession(request);
    return sendJson(response, 200, session ? { ok: true, user: session.user } : { ok: false });
  }

  if (requestUrl.pathname === '/api/logout') {
    if (request.method !== 'POST') return sendJson(response, 405, { error: 'Use POST to log out.' });
    if (!isSameOrigin(request)) return sendJson(response, 403, { error: 'This request came from another site.' });
    const session = getSession(request);
    if (session) {
      sessions.delete(session.id);
      saveSessions();
    }
    return sendJson(response, 200, { ok: true }, { 'Set-Cookie': clearCookie(SESSION_COOKIE) });
  }

  if (requestUrl.pathname === '/api/lookup') {
    if (request.method !== 'GET') return sendJson(response, 405, { error: 'Use GET to look up a player.' });
    const uid = requestUrl.searchParams.get('uid') || '';
    if (!/^\d+$/.test(uid)) return sendJson(response, 400, { error: 'Enter a numeric player ID.' });
    const result = await fetchPlayer(uid, { cache: true });
    if (result.status === 'not_found') return sendJson(response, 404, { ok: false, error: 'No player found with that ID.' });
    if (result.status === 'unavailable') return sendJson(response, 502, { error: 'The lookup service could not be reached. Try again in a moment.' });
    return sendJson(response, 200, { ok: true, uid, username: result.player.username, avatar: result.player.avatar });
  }

  if (requestUrl.pathname === '/api/avatar') {
    if (request.method !== 'GET') return sendJson(response, 405, { error: 'Use GET to download a player picture.' });
    const uid = requestUrl.searchParams.get('uid') || '';
    if (!/^\d+$/.test(uid)) return sendJson(response, 400, { error: 'A numeric player ID is required.' });
    await proxyAvatarDownload(response, uid);
    return;
  }

  if (requestUrl.pathname === '/api/check') {
    if (request.method !== 'POST') return sendJson(response, 405, { error: 'Use POST to check item ownership.' });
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
