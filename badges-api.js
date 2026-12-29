'use strict';

/* ==========================================================================
   VRFS Hub: badges API — Upstash Redis edition

   Keeps all existing API routes and request formats.
   Badges and owner sessions persist through Render restarts.
   ========================================================================== */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const redis = require('./redis');

const FILE = process.env.BADGES_FILE ||
  path.join(__dirname, 'data', 'badges.json');

const OWNER_PASSWORD = process.env.OWNER_PASSWORD || '';

const BADGES_KEY = 'vrfs:badges';
const MIGRATED_KEY = 'vrfs:badges:migrated';
const SESSION_PREFIX = 'vrfs:owner-session:';

const ALLOWED = ['dev', 'verified', 'beta', 'quest'];
const UID_RE = /^\d{1,20}$/;

const COOKIE = 'vrfs_owner';
const SESSION_MS = 30 * 60 * 1000;
const SESSION_SECONDS = 30 * 60;

const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

const attempts = new Map();

/* ---------- Badge storage ---------- */

function sortBadges(list) {
  return ALLOWED.filter(key => list.includes(key));
}

function loadLegacyFile() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const clean = {};

    for (const [uid, list] of Object.entries(raw)) {
      if (!UID_RE.test(uid) || !Array.isArray(list)) continue;

      const badges = sortBadges(list);

      if (badges.length) {
        clean[uid] = badges;
      }
    }

    return clean;
  } catch {
    return {};
  }
}

/*
 * One-time migration:
 * If Redis has no badge records, import the existing badges.json.
 */
async function ensureMigrated() {
  // Import only once. Without this flag, removing the last badge
  // would bring the old ones back from badges.json.
  if (await redis.command('GET', MIGRATED_KEY)) return;

  const exists = await redis.command('EXISTS', BADGES_KEY);

  if (Number(exists) > 0) {
    await redis.command('SET', MIGRATED_KEY, '1');
    return;
  }

  const legacy = loadLegacyFile();
  const entries = Object.entries(legacy);

  if (entries.length) {
    const args = ['HSET', BADGES_KEY];

    for (const [uid, badges] of entries) {
      args.push(uid, JSON.stringify(badges));
    }

    await redis.command(...args);
  }

  await redis.command('SET', MIGRATED_KEY, '1');
}

/* ---------- People (so usernames work) ---------- */

const picture = id => `https://userpic.vrfs.org/avatar/avatar-pics/${id}.png`;

/* Hub accounts, plus VRFS players who have logged in here */
async function getPeople() {
  const people = [];
  const accounts = await redis.command('HGETALL', 'vrfs:users');

  for (let i = 0; i < accounts.length; i += 2) {
    try {
      const record = JSON.parse(accounts[i + 1]);

      people.push({
        uid: String(record.id),
        username: String(record.username),
        avatar: picture(record.pfpId),
        type: record.vrfs ? 'VRFS login' : 'Hub account'
      });
    } catch {
      // Ignore broken records.
    }
  }

  const names = await redis.command('HGETALL', 'vrfs:names');

  for (let i = 0; i < names.length; i += 2) {
    const uid = String(names[i + 1]);

    if (people.some(person => person.uid === uid)) continue;

    people.push({ uid, username: names[i], avatar: picture(uid), type: 'VRFS login' });
  }

  return people;
}

async function getBadges() {
  await ensureMigrated();

  const result = await redis.command('HGETALL', BADGES_KEY);
  const badges = {};

  for (let i = 0; i < result.length; i += 2) {
    const uid = result[i];
    const value = result[i + 1];

    if (!UID_RE.test(uid)) continue;

    try {
      const list = JSON.parse(value);

      if (!Array.isArray(list)) continue;

      const clean = sortBadges(list);

      if (clean.length) {
        badges[uid] = clean;
      }
    } catch {
      // Ignore invalid stored records.
    }
  }

  return badges;
}

async function getUserBadges(uid) {
  await ensureMigrated();

  const value = await redis.command(
    'HGET',
    BADGES_KEY,
    uid
  );

  if (!value) return [];

  try {
    const list = JSON.parse(value);
    return Array.isArray(list) ? sortBadges(list) : [];
  } catch {
    return [];
  }
}

async function saveUserBadges(uid, badges) {
  if (badges.length) {
    await redis.command(
      'HSET',
      BADGES_KEY,
      uid,
      JSON.stringify(sortBadges(badges))
    );
  } else {
    await redis.command('HDEL', BADGES_KEY, uid);
  }
}

/* ---------- General helpers ---------- */

function sendJson(response, status, data, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });

  response.end(JSON.stringify(data));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;

    if (size > 10000) {
      throw new Error('Request body is too large.');
    }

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

    if (name) {
      out[name] = part.slice(i + 1).trim();
    }
  }

  return out;
}

function cookie(value, maxAgeSeconds) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}`;
}

function hashToken(token) {
  return crypto
    .createHash('sha256')
    .update(token)
    .digest('hex');
}

/* ---------- Owner sessions ---------- */

async function hasValidToken(request) {
  const token = parseCookies(request.headers.cookie)[COOKIE];

  if (!token) return false;

  const key = SESSION_PREFIX + hashToken(token);
  const expires = await redis.command('GET', key);

  if (!expires) return false;

  if (Number(expires) <= Date.now()) {
    await redis.del(key);
    return false;
  }

  return true;
}

/* ---------- Password security ---------- */

function samePassword(input) {
  const a = crypto
    .createHash('sha256')
    .update(String(input).trim())
    .digest();

  const b = crypto
    .createHash('sha256')
    .update(OWNER_PASSWORD)
    .digest();

  return crypto.timingSafeEqual(a, b);
}

/* ---------- Request security ---------- */

function postAllowed(request) {
  const origin = request.headers.origin;

  if (origin) {
    try {
      if (new URL(origin).host !== request.headers.host) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return request.headers['x-requested-with'] === 'vrfs-hub';
}

function getClientIp(request) {
  const forwarded = request.headers['x-forwarded-for'];

  return (
    typeof forwarded === 'string' && forwarded.trim()
      ? forwarded.split(',')[0].trim().slice(0, 64)
      : request.socket.remoteAddress || 'unknown'
  );
}

/* ---------- Cleanup ---------- */

setInterval(() => {
  const now = Date.now();

  for (const [who, record] of attempts) {
    if (record.resetAt <= now) {
      attempts.delete(who);
    }
  }
}, 60 * 1000).unref();

/* ---------- Main handler ---------- */

module.exports = async function handleBadges(
  request,
  response,
  url
) {
  const route = url.pathname;

  if (
    route !== '/api/badges' &&
    !route.startsWith('/api/owner/')
  ) {
    return false;
  }

  try {
    const method = request.method;

    const isOwner = await hasValidToken(request);

    /* Public badge list */

    if (route === '/api/badges') {
      if (method !== 'GET') {
        sendJson(response, 405, { error: 'Use GET.' });
        return true;
      }

      const badges = await getBadges();

      sendJson(response, 200, {
        ok: true,
        badges
      });

      return true;
    }

    /* Owner status */

    if (route === '/api/owner/check') {
      if (method !== 'GET') {
        sendJson(response, 405, { error: 'Use GET.' });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        owner: isOwner,
        passwordRequired: true
      });

      return true;
    }

    /* POST security */

    if (method === 'POST' && !postAllowed(request)) {
      sendJson(response, 400, {
        ok: false,
        error: 'Bad request.'
      });

      return true;
    }

    /* Read request body */

    let body = {};

    if (method === 'POST') {
      try {
        body = await readBody(request);
      } catch {
        sendJson(response, 400, {
          ok: false,
          error: 'That request was not valid.'
        });

        return true;
      }
    }

    /* Owner login */

    if (route === '/api/owner/login') {
      if (method !== 'POST') {
        sendJson(response, 405, { error: 'Use POST.' });
        return true;
      }

      if (!OWNER_PASSWORD) {
        sendJson(response, 503, {
          ok: false,
          error: 'Owner password is not configured.'
        });

        return true;
      }

      const who = getClientIp(request);
      const now = Date.now();

      let record = attempts.get(who);

      if (!record || record.resetAt <= now) {
        record = {
          count: 0,
          resetAt: now + ATTEMPT_WINDOW_MS
        };
      }

      if (record.count >= MAX_ATTEMPTS) {
        attempts.set(who, record);

        sendJson(response, 429, {
          ok: false,
          error: 'Too many wrong tries. Wait 15 minutes and try again.'
        });

        return true;
      }

      const given =
        typeof body.password === 'string'
          ? body.password
          : '';

      if (!samePassword(given)) {
        record.count += 1;
        attempts.set(who, record);

        sendJson(response, 401, {
          ok: false,
          error: 'Wrong password.'
        });

        return true;
      }

      attempts.delete(who);

      const token = crypto.randomBytes(32).toString('hex');

      const key = SESSION_PREFIX + hashToken(token);

      await redis.command(
        'SET',
        key,
        String(now + SESSION_MS),
        'EX',
        SESSION_SECONDS
      );

      sendJson(response, 200, {
        ok: true
      }, {
        'Set-Cookie': cookie(
          token,
          SESSION_SECONDS
        )
      });

      return true;
    }

    /* Owner logout */

    if (route === '/api/owner/logout') {
      if (method !== 'POST') {
        sendJson(response, 405, { error: 'Use POST.' });
        return true;
      }

      const token = parseCookies(
        request.headers.cookie
      )[COOKIE];

      if (token) {
        await redis.del(
          SESSION_PREFIX + hashToken(token)
        );
      }

      sendJson(response, 200, {
        ok: true
      }, {
        'Set-Cookie': cookie('', 0)
      });

      return true;
    }

    /* Owner-only routes */

    const known = [
      '/api/owner/badges',
      '/api/owner/badges/remove',
      '/api/owner/find'
    ];

    if (!known.includes(route)) {
      sendJson(response, 404, {
        ok: false,
        error: 'Not found.'
      });

      return true;
    }

    if (!isOwner) {
      sendJson(response, 403, {
        ok: false,
        error: 'Owners only.'
      });

      return true;
    }

    /* Find people by username */

    if (route === '/api/owner/find' && method === 'GET') {
      const wanted = String(url.searchParams.get('name') || '').trim().toLowerCase();

      const matches = wanted
        ? (await getPeople()).filter(person => person.username.toLowerCase() === wanted)
        : [];

      sendJson(response, 200, { ok: true, matches });

      return true;
    }

    /* Get all badge entries */

    if (
      route === '/api/owner/badges' &&
      method === 'GET'
    ) {
      const store = await getBadges();

      const people = new Map(
        (await getPeople()).map(person => [person.uid, person])
      );

      const entries = Object.entries(store).map(
        ([uid, badges]) => ({ ...people.get(uid), uid, badges })
      );

      sendJson(response, 200, {
        ok: true,
        entries
      });

      return true;
    }

    /* Give badges */

    if (
      route === '/api/owner/badges' &&
      method === 'POST'
    ) {
      const uid = String(body.uid || '').trim();

      const wanted = Array.isArray(body.badges)
        ? body.badges
        : [];

      if (!UID_RE.test(uid)) {
        sendJson(response, 400, {
          ok: false,
          error: "That isn't a valid player ID."
        });

        return true;
      }

      const valid = wanted.filter(
        key => ALLOWED.includes(key)
      );

      if (!valid.length) {
        sendJson(response, 400, {
          ok: false,
          error: 'Pick at least one badge.'
        });

        return true;
      }

      const existing = await getUserBadges(uid);

      const updated = sortBadges([
        ...existing,
        ...valid
      ]);

      await saveUserBadges(uid, updated);

      sendJson(response, 200, {
        ok: true,
        uid,
        badges: updated
      });

      return true;
    }

    /* Remove one badge or all badges */

    if (
      route === '/api/owner/badges/remove' &&
      method === 'POST'
    ) {
      const uid = String(body.uid || '').trim();
      const badge = body.badge;

      if (!UID_RE.test(uid)) {
        sendJson(response, 400, {
          ok: false,
          error: "That isn't a valid player ID."
        });

        return true;
      }

      const existing = await getUserBadges(uid);

      if (!existing.length) {
        sendJson(response, 200, {
          ok: true,
          uid,
          badges: []
        });

        return true;
      }

      let updated;

      if (badge === undefined || badge === null) {
        updated = [];
      } else if (ALLOWED.includes(badge)) {
        updated = existing.filter(
          key => key !== badge
        );
      } else {
        sendJson(response, 400, {
          ok: false,
          error: 'Unknown badge.'
        });

        return true;
      }

      await saveUserBadges(uid, updated);

      sendJson(response, 200, {
        ok: true,
        uid,
        badges: updated
      });

      return true;
    }

    sendJson(response, 405, {
      ok: false,
      error: 'Wrong method.'
    });

    return true;

  } catch (error) {
    console.error(
      'Badges API error:',
      error.message
    );

    if (!response.headersSent) {
      sendJson(response, 500, {
        ok: false,
        error: 'Internal server error.'
      });
    }

    return true;
  }
};

// Also used by firstkick-api.js
module.exports.isOwner = hasValidToken;
module.exports.postAllowed = postAllowed;
