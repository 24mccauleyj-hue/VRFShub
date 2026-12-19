'use strict';

/* ==========================================================================
   VRFS Hub: badges API (plain Node, no Express needed)

   Public:  GET  /api/badges               -> { ok, badges: { "<id>": ["dev", ...] } }
   Owner:   GET  /api/owner/check          -> { ok, owner, passwordRequired }
            POST /api/owner/login          -> { password }  (unlocks the dashboard)
            POST /api/owner/logout         -> locks it again
            GET  /api/owner/badges         -> { ok, entries: [{ uid, badges }] }
            POST /api/owner/badges         -> give badges  { uid, badges: [...] }
            POST /api/owner/badges/remove  -> remove       { uid, badge? }  (no badge = all)

   Badges are saved in data/badges.json, so they stay after restarts.

   OWNER PASSWORD
   It is set in this file (OWNER_PASSWORD below). To change it, edit that line
   and restart the server. If the OWNER_PASSWORD environment variable is set,
   it overrides this.
   ========================================================================== */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE = process.env.BADGES_FILE || path.join(__dirname, 'data', 'badges.json');

const OWNER_PASSWORD = process.env.OWNER_PASSWORD || '';

const ALLOWED = ['dev', 'verified', 'beta'];
const UID_RE = /^\d{1,20}$/;

const COOKIE = 'vrfs_owner';
const SESSION_MS = 30 * 60 * 1000; // unlocked for 30 minutes at most
const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

/* ---------- Storage ---------- */

function sortBadges(list) {
  return ALLOWED.filter((key) => list.includes(key));
}

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const clean = {};
    for (const [uid, list] of Object.entries(raw)) {
      if (!UID_RE.test(uid) || !Array.isArray(list)) continue;
      const badges = sortBadges(list);
      if (badges.length) clean[uid] = badges;
    }
    return clean;
  } catch (_) {
    return {};
  }
}

function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, FILE); // atomic, so a crash can't leave a half-written file
}

let store = load();

/* ---------- Helpers ---------- */

const sessions = new Map(); // token -> expiry time
const attempts = new Map(); // address -> { count, resetAt }

setInterval(() => {
  const now = Date.now();
  for (const [token, expires] of sessions) if (expires <= now) sessions.delete(token);
  for (const [who, record] of attempts) if (record.resetAt <= now) attempts.delete(who);
}, 60 * 1000).unref();

function sendJson(response, status, data, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(JSON.stringify(data));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 10000) throw new Error('Request body is too large.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    if (name) out[name] = part.slice(i + 1).trim();
  }
  return out;
}

function cookie(value, maxAgeSeconds) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}`;
}

function hasValidToken(request) {
  const token = parseCookies(request.headers.cookie)[COOKIE];
  if (!token) return false;
  const expires = sessions.get(token);
  if (!expires) return false;
  if (expires <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function samePassword(input) {
  // Hash both sides so the comparison is constant-time and length-safe.
  const a = crypto.createHash('sha256').update(String(input).trim()).digest();
  const b = crypto.createHash('sha256').update(OWNER_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Posts must come from this site and carry our custom header. */
function postAllowed(request) {
  const origin = request.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== request.headers.host) return false;
    } catch (_) {
      return false;
    }
  }
  return request.headers['x-requested-with'] === 'vrfs-hub';
}

/* ---------- Main handler ----------
   Returns true if it handled the request, false if the server should carry on. */

module.exports = async function handleBadges(request, response, url) {
  const route = url.pathname;
  if (route !== '/api/badges' && !route.startsWith('/api/owner/')) return false;

  const method = request.method;
  const isOwner = hasValidToken(request);

  /* Public: who has which badge */
  if (route === '/api/badges') {
    if (method !== 'GET') return sendJson(response, 405, { error: 'Use GET.' }), true;
    sendJson(response, 200, { ok: true, badges: store });
    return true;
  }

  /* Is this browser unlocked? */
  if (route === '/api/owner/check') {
    if (method !== 'GET') return sendJson(response, 405, { error: 'Use GET.' }), true;
    sendJson(response, 200, { ok: true, owner: isOwner, passwordRequired: true });
    return true;
  }

  /* Everything below is POST (or an owner-only GET) */
  if (method === 'POST' && !postAllowed(request)) {
    sendJson(response, 400, { ok: false, error: 'Bad request.' });
    return true;
  }

  let body = {};
  if (method === 'POST') {
    try {
      body = await readBody(request);
    } catch (_) {
      sendJson(response, 400, { ok: false, error: 'That request was not valid.' });
      return true;
    }
  }

  /* Unlock */
  if (route === '/api/owner/login') {
    if (method !== 'POST') return sendJson(response, 405, { error: 'Use POST.' }), true;

      const forwarded = request.headers['x-forwarded-for'];
    const who = (typeof forwarded === 'string' && forwarded.trim())
      ? forwarded.split(',')[0].trim().slice(0, 64)
      : (request.socket.remoteAddress || 'unknown');
    const now = Date.now();
    let record = attempts.get(who);
    if (!record || record.resetAt <= now) record = { count: 0, resetAt: now + ATTEMPT_WINDOW_MS };

    if (record.count >= MAX_ATTEMPTS) {
      attempts.set(who, record);
      sendJson(response, 429, { ok: false, error: 'Too many wrong tries. Wait 15 minutes and try again.' });
      return true;
    }

    const given = typeof body.password === 'string' ? body.password : '';
    if (!samePassword(given)) {
      record.count += 1;
      attempts.set(who, record);
      sendJson(response, 401, { ok: false, error: 'Wrong password.' });
      return true;
    }

    attempts.delete(who);
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, now + SESSION_MS);
    sendJson(response, 200, { ok: true }, { 'Set-Cookie': cookie(token, SESSION_MS / 1000) });
    return true;
  }

  /* Lock */
  if (route === '/api/owner/logout') {
    if (method !== 'POST') return sendJson(response, 405, { error: 'Use POST.' }), true;
    const token = parseCookies(request.headers.cookie)[COOKIE];
    if (token) sessions.delete(token);
    sendJson(response, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    return true;
  }

  /* Owner only from here on */
  const known = ['/api/owner/badges', '/api/owner/badges/remove'];
  if (!known.includes(route)) {
    sendJson(response, 404, { ok: false, error: 'Not found.' });
    return true;
  }
  if (!isOwner) {
    sendJson(response, 403, { ok: false, error: 'Owners only.' });
    return true;
  }

  if (route === '/api/owner/badges' && method === 'GET') {
    const entries = Object.entries(store).map(([uid, badges]) => ({ uid, badges }));
    sendJson(response, 200, { ok: true, entries });
    return true;
  }

  if (route === '/api/owner/badges' && method === 'POST') {
    const uid = String(body.uid || '').trim();
    const wanted = Array.isArray(body.badges) ? body.badges : [];
    if (!UID_RE.test(uid)) return sendJson(response, 400, { ok: false, error: "That isn't a valid player ID." }), true;
    const valid = wanted.filter((key) => ALLOWED.includes(key));
    if (!valid.length) return sendJson(response, 400, { ok: false, error: 'Pick at least one badge.' }), true;

    store[uid] = sortBadges([...(store[uid] || []), ...valid]);
    save();
    sendJson(response, 200, { ok: true, uid, badges: store[uid] });
    return true;
  }

  if (route === '/api/owner/badges/remove' && method === 'POST') {
    const uid = String(body.uid || '').trim();
    const badge = body.badge;
    if (!UID_RE.test(uid)) return sendJson(response, 400, { ok: false, error: "That isn't a valid player ID." }), true;
    if (!store[uid]) return sendJson(response, 200, { ok: true, uid, badges: [] }), true;

    if (badge === undefined || badge === null) {
      delete store[uid];
    } else if (ALLOWED.includes(badge)) {
      store[uid] = store[uid].filter((key) => key !== badge);
      if (!store[uid].length) delete store[uid];
    } else {
      return sendJson(response, 400, { ok: false, error: 'Unknown badge.' }), true;
    }
    save();
    sendJson(response, 200, { ok: true, uid, badges: store[uid] || [] });
    return true;
  }

  sendJson(response, 405, { ok: false, error: 'Wrong method.' });
  return true;
};
