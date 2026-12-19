'use strict';

/* ==========================================================================
   VRFS Hub: live chat (plain Node, no extra packages needed)

   GET  /api/chat/stream   live feed of messages (anyone can read)
   POST /api/chat/send     { text }            (must be logged in)
   POST /api/chat/delete   { id }              (chat admins only)
   POST /api/chat/mute     { uid, minutes }    (chat admins only)

   Who can speak: any player who is logged in. Their name comes from their
   login, so nobody can pretend to be someone else.

   Chat admins: set the CHAT_ADMINS environment variable on Render to a
   comma-separated list of player IDs, for example  123456,789012

   Messages are kept in memory (the last 60), so a restart clears the chat.
   ========================================================================== */

const crypto = require('node:crypto');

const MAX_LENGTH = 300;
const HISTORY_SIZE = 60;
const MAX_STREAMS = 500;
const MAX_STREAMS_PER_IP = 8;
const HEARTBEAT_MS = 20 * 1000; // keeps the connection alive through Render's proxy
const MIN_GAP_MS = 1500; // wait between two messages from one player
const REPEAT_WINDOW_MS = 30 * 1000; // same message twice in a row is blocked within this time
const USER_BURST = { max: 8, windowMs: 30 * 1000 };
const IP_BURST = { max: 20, windowMs: 30 * 1000 };
const MAX_MUTE_MINUTES = 24 * 60;
const MAX_TRACKED = 5000;
const UID_RE = /^\d{1,20}$/;

const ADMIN_IDS = new Set(
  String(process.env.CHAT_ADMINS || '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => UID_RE.test(id)),
);

/** Tidies a message: one line of text, no invisible control characters. */
function cleanText(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .trim();
}

module.exports = function createChat({ getSession, isSameOrigin, getClientIp, readJsonBody, sendJson }) {
  const history = []; // newest last
  const clients = new Map(); // response -> { ip }
  const lastMessage = new Map(); // uid -> { time, text }
  const userHits = new Map();
  const ipHits = new Map();
  const muted = new Map(); // uid -> time the mute ends

  function isAdmin(session) {
    return Boolean(session) && ADMIN_IDS.has(String(session.user.uid));
  }

  /** Records a hit. Returns true if the limit has been reached. */
  function tooMany(map, key, { max, windowMs }) {
    const now = Date.now();
    const hits = (map.get(key) || []).filter((time) => now - time < windowMs);
    if (hits.length >= max) {
      map.set(key, hits);
      return true;
    }
    hits.push(now);
    map.set(key, hits);
    while (map.size > MAX_TRACKED) map.delete(map.keys().next().value);
    return false;
  }

  setInterval(() => {
    const now = Date.now();
    for (const [uid, until] of muted) if (until <= now) muted.delete(uid);
    for (const [uid, info] of lastMessage) if (now - info.time > REPEAT_WINDOW_MS) lastMessage.delete(uid);
    for (const map of [userHits, ipHits]) {
      for (const [key, hits] of map) if (!hits.some((time) => now - time < 60 * 1000)) map.delete(key);
    }
  }, 60 * 1000).unref();

  /* ---------- Live feed ---------- */

  function write(response, event, data) {
    response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function broadcast(event, data) {
    for (const response of clients.keys()) {
      try {
        write(response, event, data);
      } catch (_) {
        clients.delete(response);
      }
    }
  }

  function broadcastOnline() {
    broadcast('online', { count: clients.size });
  }

  function openStream(request, response) {
    const ip = getClientIp(request);
    let fromThisIp = 0;
    for (const info of clients.values()) if (info.ip === ip) fromThisIp += 1;
    if (clients.size >= MAX_STREAMS || fromThisIp >= MAX_STREAMS_PER_IP) {
      return sendJson(response, 503, { error: 'The chat is full right now. Try again in a moment.' });
    }

    const session = getSession(request);
    request.socket.setTimeout(0);
    request.socket.setNoDelay(true);
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    response.write('retry: 3000\n\n');

    clients.set(response, { ip });
    write(response, 'hello', {
      user: session ? session.user : null,
      admin: isAdmin(session),
      maxLength: MAX_LENGTH,
    });
    write(response, 'history', history);
    broadcastOnline();

    const beat = setInterval(() => {
      try {
        response.write(': ping\n\n');
      } catch (_) {
        /* the close handler below cleans up */
      }
    }, HEARTBEAT_MS);

    response.on('close', () => {
      clearInterval(beat);
      clients.delete(response);
      broadcastOnline();
    });
  }

  /* ---------- Posting ---------- */

  async function readBody(request, response) {
    try {
      return await readJsonBody(request);
    } catch (_) {
      sendJson(response, 400, { ok: false, error: 'That request was not valid.' });
      return null;
    }
  }

  async function handleSend(request, response) {
    if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'Use POST.' });
    if (!isSameOrigin(request)) return sendJson(response, 403, { ok: false, error: 'This request came from another site.' });

    const session = getSession(request);
    if (!session) return sendJson(response, 401, { ok: false, error: 'Log in to join the chat.' });

    const body = await readBody(request, response);
    if (!body) return;

    const uid = String(session.user.uid);
    const text = cleanText(body.text);
    if (!text) return sendJson(response, 400, { ok: false, error: 'Type a message first.' });
    if (Array.from(text).length > MAX_LENGTH) {
      return sendJson(response, 400, { ok: false, error: `Messages can be up to ${MAX_LENGTH} characters.` });
    }

    const now = Date.now();
    const mutedUntil = muted.get(uid) || 0;
    if (mutedUntil > now) {
      const minutes = Math.ceil((mutedUntil - now) / 60000);
      return sendJson(response, 403, { ok: false, error: `You are muted for about ${minutes} more minute${minutes === 1 ? '' : 's'}.` });
    }

    const previous = lastMessage.get(uid);
    if (previous && now - previous.time < MIN_GAP_MS) {
      return sendJson(response, 429, { ok: false, error: 'Slow down a little.' });
    }
    if (previous && now - previous.time < REPEAT_WINDOW_MS && previous.text.toLowerCase() === text.toLowerCase()) {
      return sendJson(response, 400, { ok: false, error: "Don't send the same message twice in a row." });
    }
    if (tooMany(userHits, uid, USER_BURST) || tooMany(ipHits, getClientIp(request), IP_BURST)) {
      return sendJson(response, 429, { ok: false, error: 'You are sending messages too fast. Wait a few seconds.' });
    }

    lastMessage.set(uid, { time: now, text });
    const message = {
      id: crypto.randomBytes(6).toString('hex'),
      uid,
      username: session.user.username,
      avatar: session.user.avatar,
      text,
      time: now,
    };
    history.push(message);
    while (history.length > HISTORY_SIZE) history.shift();
    broadcast('message', message);
    sendJson(response, 200, { ok: true });
  }

  /* ---------- Moderation (chat admins only) ---------- */

  async function handleAdminAction(request, response, action) {
    if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'Use POST.' });
    if (!isSameOrigin(request)) return sendJson(response, 403, { ok: false, error: 'This request came from another site.' });

    const session = getSession(request);
    if (!session) return sendJson(response, 401, { ok: false, error: 'Log in first.' });
    if (!isAdmin(session)) return sendJson(response, 403, { ok: false, error: 'Chat admins only.' });

    const body = await readBody(request, response);
    if (!body) return;

    if (action === 'delete') {
      const id = String(body.id || '');
      const index = history.findIndex((message) => message.id === id);
      if (index >= 0) history.splice(index, 1);
      broadcast('delete', { id });
      return sendJson(response, 200, { ok: true });
    }

    const uid = String(body.uid || '');
    if (!UID_RE.test(uid)) return sendJson(response, 400, { ok: false, error: "That isn't a valid player ID." });
    if (ADMIN_IDS.has(uid)) return sendJson(response, 400, { ok: false, error: "You can't mute a chat admin." });
    const minutes = Math.min(MAX_MUTE_MINUTES, Math.max(1, Math.floor(Number(body.minutes) || 10)));
    muted.set(uid, Date.now() + minutes * 60 * 1000);
    return sendJson(response, 200, { ok: true, minutes });
  }

  /* ---------- Main handler ----------
     Returns true if it handled the request, false if the server should carry on. */

  return async function handleChat(request, response, url) {
    const route = url.pathname;
    if (!route.startsWith('/api/chat/')) return false;

    if (route === '/api/chat/stream') {
      if (request.method !== 'GET') sendJson(response, 405, { error: 'Use GET.' });
      else openStream(request, response);
      return true;
    }
    if (route === '/api/chat/send') {
      await handleSend(request, response);
      return true;
    }
    if (route === '/api/chat/delete') {
      await handleAdminAction(request, response, 'delete');
      return true;
    }
    if (route === '/api/chat/mute') {
      await handleAdminAction(request, response, 'mute');
      return true;
    }

    sendJson(response, 404, { ok: false, error: 'Not found.' });
    return true;
  };
};