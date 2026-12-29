'use strict';

/* Badges for the VR game FIRST KICK.
   POST /api/firstkick/badges                 anyone: { id } -> the badges of that one player
   GET  /api/owner/firstkick                  owner only: everyone with a badge
   POST /api/owner/firstkick                  owner only: { id, badge, on, name }
   A badge is only a picture. It never gives anybody the owner menu. */

const redis = require('./redis');
const { isOwner, postAllowed } = require('./badges-api');

const KEY = 'firstkick:badges';
const ALLOWED = ['verified', 'owner', 'coowner', 'bod', 'developer'];
const ID_RE = /^FK-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/;
const KEEP_MS = 30 * 1000;

let store = null; // Map: player ID -> { name, badges }
let storeAt = 0;

async function load(fresh) {
  if (!fresh && store && Date.now() - storeAt < KEEP_MS) return store;
  const raw = await redis.command('HGETALL', KEY);
  const map = new Map();
  for (let i = 0; i < raw.length; i += 2) {
    try {
      const { name, badges } = JSON.parse(raw[i + 1]);
      map.set(raw[i], { name: String(name || ''), badges: ALLOWED.filter((b) => badges.includes(b)) });
    } catch { /* skip a broken record */ }
  }
  store = map;
  storeAt = Date.now();
  return map;
}

/* "fk-ab2c-de3f", "AB2CDE3F" and "FK AB2C DE3F" all mean the same player */
function cleanId(value) {
  let s = String(value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (s.length === 10 && s.startsWith('FK')) s = s.slice(2);
  const id = `FK-${s.slice(0, 4)}-${s.slice(4)}`;
  return ID_RE.test(id) ? id : null;
}

function send(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
  return true;
}

async function readBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 2000) throw new Error('too big');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) || {};
}

module.exports = async function firstkick(request, response, url) {
  const open = url.pathname === '/api/firstkick/badges';
  if (!open && url.pathname !== '/api/owner/firstkick') return false;

  try {
    if (!open && !(await isOwner(request))) return send(response, 403, { ok: false, error: 'Owners only.' });

    if (!open && request.method === 'GET') {
      const people = [...(await load(true))].map(([id, p]) => ({ id, ...p }));
      return send(response, 200, { ok: true, people });
    }

    if (request.method !== 'POST') return send(response, 405, { ok: false, error: 'Wrong method.' });
    if (!postAllowed(request)) return send(response, 400, { ok: false, error: 'Bad request.' });

    let body;
    try { body = await readBody(request); } catch { return send(response, 400, { ok: false, error: 'That request was not valid.' }); }

    const id = cleanId(body.id);
    if (!id) return send(response, 400, { ok: false, error: "That isn't a player ID. It looks like FK-AB2C-DE3F." });

    if (open) return send(response, 200, { ok: true, badges: ((await load()).get(id) || { badges: [] }).badges });

    if (!ALLOWED.includes(body.badge) || typeof body.on !== 'boolean') return send(response, 400, { ok: false, error: 'Pick a badge.' });

    const now = (await load(true)).get(id) || { name: '', badges: [] };
    const badges = ALLOWED.filter((b) => (b === body.badge ? body.on : now.badges.includes(b)));
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 24) : now.name;
    if (badges.length) await redis.command('HSET', KEY, id, JSON.stringify({ name, badges }));
    else await redis.command('HDEL', KEY, id);
    store = null;
    return send(response, 200, { ok: true, id, name, badges });
  } catch (error) {
    console.error('FIRST KICK badges error:', error.message);
    return response.headersSent ? true : send(response, 500, { ok: false, error: 'Internal server error.' });
  }
};
