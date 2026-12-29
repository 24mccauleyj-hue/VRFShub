"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const redis = require("./redis");
const handleBadges = require("./badges-api");
const createChat = require("./chat-api");
const createTournaments = require("./tournaments-api");
const createClubs = require("./clubs-api");

// Server settings
const HOST = "0.0.0.0";
const PORT = Number(process.env.PORT) || 3000;
const API_URL = process.env.VRFS_API_URL || "https://vrfs.sebyplay.xyz/lockerchecker/api.php";
const PROJECT_DIR = __dirname;

console.log("Serving files from:", PROJECT_DIR);

const HTML = "text/html; charset=utf-8";
const CSS = "text/css; charset=utf-8";
const JS = "text/javascript; charset=utf-8";

const publicFiles = new Map([
  ["/", ["index.html", HTML]],
  ["/index.html", ["index.html", HTML]],
  ["/lookup", ["lookup.html", HTML]],
  ["/lookup.html", ["lookup.html", HTML]],
  ["/locker", ["locker.html", HTML]],
  ["/locker.html", ["locker.html", HTML]],
  ["/login", ["login.html", HTML]],
  ["/login.html", ["login.html", HTML]],
  ["/owner", ["owner.html", HTML]],
  ["/owner.html", ["owner.html", HTML]],
  ["/chat", ["chat.html", HTML]],
  ["/chat.html", ["chat.html", HTML]],
  ["/tournaments", ["tournaments.html", HTML]],
  ["/tournaments.html", ["tournaments.html", HTML]],
  ["/tournaments.js", ["tournaments.js", JS]],
  ["/club", ["club.html", HTML]],
  ["/club.html", ["club.html", HTML]],
  ["/club.js", ["club.js", JS]],
  ["/look.css", ["look.css", CSS]],
  ["/pitch.js", ["pitch.js", JS]],
  ["/hub.css", ["hub.css", CSS]],
  ["/style.css", ["style.css", CSS]],
  ["/locker.css", ["locker.css", CSS]],
  ["/login.css", ["login.css", CSS]],
  ["/login-extra.css", ["login-extra.css", CSS]],
  ["/owner.css", ["owner.css", CSS]],
  ["/chat.css", ["chat.css", CSS]],
  ["/hub.js", ["hub.js", JS]],
  ["/script.js", ["script.js", JS]],
  ["/locker.js", ["locker.js", JS]],
  ["/login.js", ["login.js", JS]],
  ["/account.js", ["account.js", JS]],
  ["/badges.js", ["badges.js", JS]],
  ["/owner.js", ["owner.js", JS]],
  ["/owner-firstkick.js", ["owner-firstkick.js", JS]],
  ["/chat.js", ["chat.js", JS]],
  ["/password.js", ["password.js", JS]],
  ["/xmas.js", ["xmas.js", JS]],
  ["/data/items.json", ["data/items.json", "application/json; charset=utf-8"]],
  ["/assets/img/players/7.webp", ["assets/img/players/7.webp", "image/webp"]],
  ["/assets/img/players/7-s.webp", ["assets/img/players/7-s.webp", "image/webp"]],
  ["/assets/img/players/10.webp", ["assets/img/players/10.webp", "image/webp"]],
  ["/assets/img/players/10-s.webp", ["assets/img/players/10-s.webp", "image/webp"]],
  ["/assets/img/players/9.webp", ["assets/img/players/9.webp", "image/webp"]],
  ["/assets/img/players/9-s.webp", ["assets/img/players/9-s.webp", "image/webp"]],
  ["/assets/img/vrfs-logo.png", ["assets/img/vrfs-logo.png", "image/png"]],
  ["/assets/img/xmas-logo.png", ["assets/img/xmas-logo.png", "image/png"]],
  ["/assets/img/badges/fk-verified.png", ["assets/img/badges/fk-verified.png", "image/png"]],
  ["/assets/img/badges/fk-owner.png", ["assets/img/badges/fk-owner.png", "image/png"]],
  ["/assets/img/badges/fk-coowner.png", ["assets/img/badges/fk-coowner.png", "image/png"]],
  ["/assets/img/badges/fk-bod.png", ["assets/img/badges/fk-bod.png", "image/png"]],
  ["/assets/img/badges/fk-developer.png", ["assets/img/badges/fk-developer.png", "image/png"]],
  ["/assets/img/badges/dev.png", ["assets/img/badges/dev.png", "image/png"]],
  ["/assets/img/badges/verified.png", ["assets/img/badges/verified.png", "image/png"]],
  ["/assets/img/badges/beta.png", ["assets/img/badges/beta.png", "image/png"]],
  ["/assets/img/badges/badgequest.png", ["assets/img/badges/badgequest.png", "image/png"]],
]);

function sendJson(response, statusCode, data, extraHeaders = {}) {
  if (response.headersSent) return;
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  response.end(JSON.stringify(data));
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16000) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function proxyApi(response, action, { method = "GET", uid, body } = {}) {
  const upstreamUrl = new URL(API_URL);
  upstreamUrl.searchParams.set("action", action);
  if (uid) upstreamUrl.searchParams.set("uid", uid);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  const headers = { Accept: "application/json" };

  if (body !== undefined) headers["Content-Type"] = "application/json";

  try {
    const upstreamResponse = await fetch(upstreamUrl, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });

    const responseBody = await upstreamResponse.text();

    response.writeHead(upstreamResponse.status, {
      "Content-Type": upstreamResponse.headers.get("content-type") || "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });

    response.end(responseBody);
  } catch (error) {
    const timedOut = error.name === "AbortError";

    sendJson(response, timedOut ? 504 : 502, {
      error: timedOut
        ? "The lookup service took too long to respond. Try again."
        : "The lookup service could not be reached. Check your internet connection and try again.",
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
      headers: { Accept: "image/*" },
      signal: controller.signal,
    });

    if (!upstreamResponse.ok) {
      return sendJson(response, upstreamResponse.status === 404 ? 404 : 502, {
        error: "This player picture could not be downloaded.",
      });
    }

    const image = Buffer.from(await upstreamResponse.arrayBuffer());
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    if (image.length < pngSignature.length || !image.subarray(0, pngSignature.length).equals(pngSignature)) {
      return sendJson(response, 502, {
        error: "The picture service returned an invalid file.",
      });
    }

    response.writeHead(200, {
      "Content-Type": "image/png",
      "Content-Length": image.length,
      "Content-Disposition": `attachment; filename="vrfs-avatar-${uid}.png"`,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    });

    response.end(image);
  } catch (error) {
    const timedOut = error.name === "AbortError";

    sendJson(response, timedOut ? 504 : 502, {
      error: timedOut
        ? "The picture took too long to download."
        : "The picture service could not be reached.",
    });
  } finally {
    clearTimeout(timeout);
  }
}

/* ==========================================================================
   REDIS ACCOUNT STORAGE AND SESSIONS
   ========================================================================== */

const USERS_FILE = process.env.USERS_FILE || path.join(PROJECT_DIR, "data", "users.json");
const SESSIONS_FILE = process.env.SESSIONS_FILE || path.join(PROJECT_DIR, "data", "sessions.json");

const USERS_KEY = "vrfs:users";
const NEXT_ID_KEY = "vrfs:users:nextId";
const USERS_MIGRATED_KEY = "vrfs:users:migrated";
const SESSIONS_MIGRATED_KEY = "vrfs:sessions:migrated";

const SESSION_PREFIX = "vrfs:session:";
const SESSION_INDEX_PREFIX = "vrfs:user-sessions:";

const FIRST_ACCOUNT_ID = 900000000000;
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,20}$/;
const PFP_RE = /^\d{1,20}$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_TTL_SECONDS = Math.floor(SESSION_TTL_MS / 1000);
const SESSION_COOKIE = "vrfs_session";
const MAX_STORED = 5000;

const SIGNUP_LIMIT = { max: 10, windowMs: 60 * 60 * 1000 };
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_PER_ACCOUNT = 8;
const LOGIN_MAX_PER_IP = 30;

const VRFS_START_LIMIT = { max: 20, windowMs: 60 * 60 * 1000 };
const VRFS_CHECK_LIMIT = { max: 80, windowMs: 15 * 60 * 1000 };
const CHALLENGE_TTL_MS = 10 * 60 * 1000;

const signupHits = new Map();
const loginHits = new Map();
const vrfsStartHits = new Map();
const vrfsCheckHits = new Map();
const challenges = new Map();

const sessionKey = (token) =>
  crypto.createHash("sha256").update(String(token)).digest("hex");

function sessionRedisKey(id) {
  return SESSION_PREFIX + id;
}

function sessionIndexKey(owner) {
  return SESSION_INDEX_PREFIX + owner;
}

function sessionOwner(data) {
  if (data.key) return String(data.key);
  if (data.vrfs && data.vrfs.uid) return String(data.vrfs.uid);
  return null;
}

function readLegacyUsers() {
  const empty = { nextId: FIRST_ACCOUNT_ID, users: {} };

  try {
    const raw = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
    const users = {};
    let nextId = Math.max(Number(raw && raw.nextId) || 0, FIRST_ACCOUNT_ID);

    for (const [key, record] of Object.entries((raw && raw.users) || {})) {
      if (
        !record ||
        typeof record.username !== "string" ||
        typeof record.salt !== "string" ||
        typeof record.hash !== "string"
      ) continue;

      if (!Number.isInteger(record.id) || !PFP_RE.test(String(record.pfpId))) continue;

      users[key] = {
        id: record.id,
        username: record.username,
        salt: record.salt,
        hash: record.hash,
        pfpId: String(record.pfpId),
        createdAt: Number(record.createdAt) || 0,
        vrfs: record.vrfs === true,
      };

      if (!record.vrfs) nextId = Math.max(nextId, record.id + 1);
    }

    return { nextId, users };
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error("Could not read legacy users file:", error.message);
    }
    return empty;
  }
}

async function migrateLegacyUsers() {
  const migrated = await redis.command("GET", USERS_MIGRATED_KEY);
  if (migrated) return;

  console.log("Checking for existing account data to migrate...");

  const legacy = readLegacyUsers();

  for (const [key, record] of Object.entries(legacy.users)) {
    await redis.command(
      "HSETNX",
      USERS_KEY,
      key,
      JSON.stringify(record)
    );
  }

  const existingCounter = Number(await redis.command("GET", NEXT_ID_KEY)) || 0;
  const requiredCounter = Math.max(FIRST_ACCOUNT_ID - 1, legacy.nextId - 1);

  if (existingCounter < requiredCounter) {
    await redis.command("SET", NEXT_ID_KEY, String(requiredCounter));
  }

  await redis.command("SET", USERS_MIGRATED_KEY, "1");

  console.log(`Account migration checked. ${Object.keys(legacy.users).length} legacy account(s) found.`);
}

async function migrateLegacySessions() {
  const migrated = await redis.command("GET", SESSIONS_MIGRATED_KEY);
  if (migrated) return;

  console.log("Checking for existing login sessions to migrate...");

  let entries = [];

  try {
    entries = JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8"));
    if (!Array.isArray(entries)) entries = [];
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error("Could not read legacy sessions file:", error.message);
    }
    entries = [];
  }

  let migratedCount = 0;

  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;

    const [id, value] = entry;

    if (typeof id !== "string" || !value || typeof value !== "object") continue;

    const remainingMs = Number(value.expiresAt) - Date.now();
    const remainingSeconds = Math.floor(remainingMs / 1000);

    if (remainingSeconds <= 0) continue;

    const data = {
      key: value.key || null,
      vrfs: value.vrfs || null,
    };

    await redis.command(
      "SET",
      sessionRedisKey(id),
      JSON.stringify(data),
      "EX",
      remainingSeconds
    );

    const owner = sessionOwner(data);

    if (owner) {
      const index = sessionIndexKey(owner);
      await redis.command("SADD", index, id);
      await redis.command("EXPIRE", index, SESSION_TTL_SECONDS);
    }

    migratedCount += 1;
  }

  await redis.command("SET", SESSIONS_MIGRATED_KEY, "1");

  console.log(`Session migration complete. ${migratedCount} active session(s) migrated.`);
}

async function initializeStorage() {
  await redis.ping();
  await migrateLegacyUsers();
  await migrateLegacySessions();
  console.log("Upstash Redis storage is ready.");
}

async function getUser(key) {
  const raw = await redis.command("HGET", USERS_KEY, String(key));
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

async function saveUser(key, record) {
  await redis.command("HSET", USERS_KEY, String(key), JSON.stringify(record));
}

async function nextAccountId() {
  return Number(await redis.command("INCR", NEXT_ID_KEY));
}

/* ---------- Passwords ---------- */

const DUMMY_SALT = crypto.randomBytes(16);

function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, key) =>
      error ? reject(error) : resolve(key)
    );
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(password, salt);

  return {
    salt: salt.toString("hex"),
    hash: key.toString("hex"),
  };
}

async function checkPassword(record, password) {
  const salt = record ? Buffer.from(record.salt, "hex") : DUMMY_SALT;
  const key = await scryptAsync(password, salt);

  if (!record) return false;

  const stored = Buffer.from(record.hash, "hex");

  return stored.length === key.length && crypto.timingSafeEqual(stored, key);
}

/* ---------- General helpers ---------- */

function randomToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function parseCookies(header = "") {
  const cookies = {};

  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;

    const name = part.slice(0, index).trim();
    if (name) cookies[name] = part.slice(index + 1).trim();
  }

  return cookies;
}

function cookieHeader(name, value, maxAgeSeconds) {
  const secure = process.env.RENDER ? "; Secure" : "";
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function clearCookie(name) {
  return cookieHeader(name, "", 0);
}

function getClientIp(request) {
  const forwarded = request.headers["x-forwarded-for"];

  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim().slice(0, 64);
  }

  return request.socket.remoteAddress || "unknown";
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
  while (map.size > MAX_STORED) {
    map.delete(map.keys().next().value);
  }
}

function loginLimitWait(ip, key) {
  const wait =
    hitLimit(loginHits, `ip:${ip}`, LOGIN_MAX_PER_IP, LOGIN_WINDOW_MS) ||
    hitLimit(loginHits, `id:${ip}|${key}`, LOGIN_MAX_PER_ACCOUNT, LOGIN_WINDOW_MS);

  dropOldest(loginHits);
  return wait;
}

setInterval(() => {
  const now = Date.now();

  for (const [key, value] of challenges) {
    if (value.expiresAt <= now) challenges.delete(key);
  }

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
  return {
    uid: info.uid,
    username: info.username,
    avatar: avatarUrl(info.uid),
    pfpId: info.uid,
    vrfs: true,
  };
}

/* ---------- Redis sessions ---------- */

async function storeSession(data) {
  const token = randomToken();
  const id = sessionKey(token);

  await redis.command(
    "SET",
    sessionRedisKey(id),
    JSON.stringify(data),
    "EX",
    SESSION_TTL_SECONDS
  );

  const owner = sessionOwner(data);

  if (owner) {
    const index = sessionIndexKey(owner);
    await redis.command("SADD", index, id);
    await redis.command("EXPIRE", index, SESSION_TTL_SECONDS);
  }

  return token;
}

async function getSession(request) {
  const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;

  const id = sessionKey(token);
  const raw = await redis.command("GET", sessionRedisKey(id));

  if (!raw) return null;

  let session;

  try {
    session = JSON.parse(raw);
  } catch (_) {
    await redis.del(sessionRedisKey(id));
    return null;
  }

  if (session.vrfs) {
    return {
      id,
      key: null,
      record: null,
      user: vrfsUserView(session.vrfs),
    };
  }

  if (!session.key) {
    await redis.del(sessionRedisKey(id));
    return null;
  }

  const record = await getUser(session.key);

  if (!record) {
    await redis.del(sessionRedisKey(id));
    return null;
  }

  return {
    id,
    key: session.key,
    record,
    user: userView(record),
  };
}

async function deleteUserSessions(owner) {
  const index = sessionIndexKey(owner);
  const ids = await redis.command("SMEMBERS", index);

  if (Array.isArray(ids) && ids.length) {
    for (const id of ids) {
      await redis.del(sessionRedisKey(id));
    }
  }

  await redis.del(index);
}

function sessionCookie(token) {
  return {
    "Set-Cookie": cookieHeader(
      SESSION_COOKIE,
      token,
      SESSION_TTL_SECONDS
    ),
  };
}

/* ---------- Sign up ---------- */

async function handleSignup(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { ok: false, error: "Use POST to sign up." });
  }

  if (!isSameOrigin(request)) {
    return sendJson(response, 403, { ok: false, error: "This request came from another site." });
  }

  const wait = hitLimit(
    signupHits,
    getClientIp(request),
    SIGNUP_LIMIT.max,
    SIGNUP_LIMIT.windowMs
  );

  dropOldest(signupHits);

  if (wait) {
    return sendJson(response, 429, {
      ok: false,
      error: "Too many sign-ups from this connection. Please try again later.",
      retryAfter: wait,
    }, { "Retry-After": String(wait) });
  }

  let payload;

  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: "That request was not valid." });
  }

  const username = typeof payload?.username === "string" ? payload.username.trim() : "";
  const password = typeof payload?.password === "string" ? payload.password : "";
  const pfpId = String(payload?.pfpId ?? "").trim();

  if (/^\d+$/.test(username)) {
    return sendJson(response, 400, {
      ok: false,
      error: "Usernames need at least one letter or symbol.",
    });
  }

  if (!USERNAME_RE.test(username)) {
    return sendJson(response, 400, {
      ok: false,
      error: "Usernames are 3 to 20 characters: letters, numbers, dots, dashes and underscores.",
    });
  }

  if (password.length < PASSWORD_MIN) {
    return sendJson(response, 400, {
      ok: false,
      error: `Use at least ${PASSWORD_MIN} characters for your password.`,
    });
  }

  if (password.length > PASSWORD_MAX) {
    return sendJson(response, 400, {
      ok: false,
      error: `Use at most ${PASSWORD_MAX} characters for your password.`,
    });
  }

  if (!PFP_RE.test(pfpId)) {
    return sendJson(response, 400, {
      ok: false,
      error: "Enter the numeric VRFS ID whose picture you want.",
    });
  }

  const key = username.toLowerCase();
  const taken = { ok: false, error: "That username is taken. Try another one." };

  if (await getUser(key)) {
    return sendJson(response, 409, taken);
  }

  let hashed;

  try {
    hashed = await hashPassword(password);
  } catch (_) {
    return sendJson(response, 500, {
      ok: false,
      error: "Something went wrong. Please try again.",
    });
  }

  const id = await nextAccountId();

  const record = {
    id,
    username,
    ...hashed,
    pfpId,
    createdAt: Date.now(),
  };

  // HSETNX makes username creation safe against simultaneous sign-ups.
  const created = await redis.command(
    "HSETNX",
    USERS_KEY,
    key,
    JSON.stringify(record)
  );

  if (Number(created) !== 1) {
    return sendJson(response, 409, taken);
  }

  const token = await storeSession({ key });

  return sendJson(
    response,
    200,
    { ok: true, user: userView(record) },
    sessionCookie(token)
  );
}

/* ---------- Log in ---------- */

async function handleLogin(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { ok: false, error: "Use POST to log in." });
  }

  if (!isSameOrigin(request)) {
    return sendJson(response, 403, { ok: false, error: "This request came from another site." });
  }

  let payload;

  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: "That request was not valid." });
  }

  const username = typeof payload?.username === "string" ? payload.username.trim() : "";
  const password = typeof payload?.password === "string" ? payload.password : "";

  if (!username || username.length > 40 || !password || password.length > PASSWORD_MAX) {
    return sendJson(response, 400, { ok: false, error: "Enter your username and password." });
  }

  const key = username.toLowerCase();
  const wait = loginLimitWait(getClientIp(request), key);

  if (wait) {
    return sendJson(response, 429, {
      ok: false,
      error: "Too many tries. Please wait a few minutes and try again.",
      retryAfter: wait,
    }, { "Retry-After": String(wait) });
  }

  const record = await getUser(key);
  let good = false;

  try {
    good = await checkPassword(record, password);
  } catch (_) {
    return sendJson(response, 500, {
      ok: false,
      error: "Something went wrong. Please try again.",
    });
  }

  if (!good) {
    return sendJson(response, 401, {
      ok: false,
      error: "Wrong username or password.",
    });
  }

  const token = await storeSession({ key });

  return sendJson(
    response,
    200,
    { ok: true, user: userView(record) },
    sessionCookie(token)
  );
}

/* ---------- Change picture ---------- */

async function handleSetAvatar(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { ok: false, error: "Use POST to change your picture." });
  }

  if (!isSameOrigin(request)) {
    return sendJson(response, 403, { ok: false, error: "This request came from another site." });
  }

  const session = await getSession(request);

  if (!session) {
    return sendJson(response, 401, { ok: false, error: "Log in first." });
  }

  if (!session.record || session.record.vrfs) {
    return sendJson(response, 400, {
      ok: false,
      error: "You logged in with VRFS, so your picture is your VRFS picture.",
    });
  }

  let payload;

  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: "That request was not valid." });
  }

  const pfpId = String(payload?.pfpId ?? "").trim();

  if (!PFP_RE.test(pfpId)) {
    return sendJson(response, 400, {
      ok: false,
      error: "Enter the numeric VRFS ID whose picture you want.",
    });
  }

  session.record.pfpId = pfpId;
  await saveUser(session.key, session.record);

  return sendJson(response, 200, {
    ok: true,
    user: userView(session.record),
  });
}

/* ---------- Password for VRFS logins ---------- */

async function handleSetPassword(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { ok: false, error: "Use POST." });
  }

  if (!isSameOrigin(request)) {
    return sendJson(response, 403, { ok: false, error: "This request came from another site." });
  }

  const session = await getSession(request);

  if (!session || !session.user.vrfs) {
    return sendJson(response, 401, { ok: false, error: "Log in with VRFS first." });
  }

  let payload;

  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: "That request was not valid." });
  }

  const password = typeof payload?.password === "string" ? payload.password : "";

  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return sendJson(response, 400, {
      ok: false,
      error: `Passwords are ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`,
    });
  }

  const uid = session.user.uid;

  const record = {
    id: Number(uid),
    username: session.user.username,
    ...(await hashPassword(password)),
    pfpId: uid,
    createdAt: Date.now(),
    vrfs: true,
  };

  await saveUser(uid, record);

  // Remove all previous sessions for this VRFS account.
  await deleteUserSessions(uid);

  const token = await storeSession({ key: uid });

  return sendJson(response, 200, { ok: true }, sessionCookie(token));
}

/* ---------- Player lookup ---------- */

const USERNAME_API_URL = process.env.VRFS_USERNAME_API_URL || "https://api.vrfs.gg/webhooks/v1/get_username.php";
const LOOKUP_CACHE_MS = 30 * 1000;
const lookupCache = new Map();

async function fetchWithTimeout(url, headers = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const upstream = await fetch(url, { headers, signal: controller.signal });
    const text = await upstream.text();

    return {
      ok: upstream.ok,
      status: upstream.status,
      text: text.slice(0, 4000),
    };
  } finally {
    clearTimeout(timeout);
  }
}

function parseUsernameBody(text) {
  const body = String(text || "").trim();

  if (!body) return "";

  if (["null", "none", "unknown", "undefined", "false"].includes(body.toLowerCase())) {
    return "";
  }

  try {
    const data = JSON.parse(body);

    if (typeof data === "string") return data.trim().slice(0, 64);

    if (data && typeof data === "object") {
      if (data.ok === false || data.error || data.success === false) return "";

      const nested = data.data && typeof data.data === "object" ? data.data : {};

      const value = [
        data.username,
        data.name,
        data.user,
        data.displayName,
        nested.username,
        nested.name,
      ].find((item) => typeof item === "string" && item.trim());

      return value ? value.trim().slice(0, 64) : "";
    }

    return "";
  } catch (_) {
    // Treat short plain text as the username.
  }

  if (/[<>{}\n\r]/.test(body) || body.length > 64) return "";

  return body;
}

async function fetchOfficialUsername(uid) {
  const url = new URL(USERNAME_API_URL);
  url.searchParams.set("uid", uid);

  try {
    const result = await fetchWithTimeout(url, {
      Accept: "application/json, text/plain, */*",
    });

    if (!result.ok) {
      return {
        state: result.status === 404 ? "missing" : "error",
        username: "",
      };
    }

    const username = parseUsernameBody(result.text);

    return {
      state: username ? "ok" : "empty",
      username,
    };
  } catch (_) {
    return { state: "error", username: "" };
  }
}

async function fetchCommunityLookup(uid) {
  const url = new URL(API_URL);
  url.searchParams.set("action", "lookup");
  url.searchParams.set("uid", uid);

  try {
    const result = await fetchWithTimeout(url, {
      Accept: "application/json",
    });

    let data = null;

    try {
      data = JSON.parse(result.text);
    } catch (_) {
      // Not JSON.
    }

    if (data && data.ok === true && (data.uid == null || String(data.uid) === uid)) {
      return {
        state: "ok",
        username: typeof data.username === "string" ? data.username.trim() : "",
        avatar: typeof data.avatar === "string" && /^https?:\/\//i.test(data.avatar.trim())
          ? data.avatar.trim()
          : "",
      };
    }

    if (result.status === 400 || result.status === 404 || (data && data.ok === false)) {
      return { state: "not_found", username: "", avatar: "" };
    }

    return { state: "error", username: "", avatar: "" };
  } catch (_) {
    return { state: "error", username: "", avatar: "" };
  }
}

async function fetchPlayer(uid, { cache = false } = {}) {
  if (cache) {
    const hit = lookupCache.get(uid);
    if (hit && hit.expiresAt > Date.now()) return hit.result;
  }

  const [official, community] = await Promise.all([
    fetchOfficialUsername(uid),
    fetchCommunityLookup(uid),
  ]);

  const avatar = community.avatar || avatarUrl(uid);
  const username = official.username || community.username || "";

  let result;

  if (username) {
    result = { status: "ok", player: { uid, username, avatar } };
  } else if (community.state === "not_found" && official.state !== "error") {
    result = { status: "not_found" };
  } else if (official.state === "error" && community.state !== "ok") {
    result = { status: "unavailable" };
  } else {
    result = { status: "no_username", player: { uid, username: null, avatar } };
  }

  if (cache && (result.status === "ok" || result.status === "no_username")) {
    lookupCache.set(uid, {
      expiresAt: Date.now() + LOOKUP_CACHE_MS,
      result,
    });

    while (lookupCache.size > 2000) {
      lookupCache.delete(lookupCache.keys().next().value);
    }
  }

  return result;
}

/* ---------- Log in with VRFS ---------- */

const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

function makeCode() {
  let letters = "";

  for (let i = 0; i < 3; i += 1) {
    letters += CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
  }

  return `${letters}-${crypto.randomInt(100, 1000)}`;
}

async function handleVrfsStart(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { ok: false, error: "Use POST." });
  }

  if (!isSameOrigin(request)) {
    return sendJson(response, 403, { ok: false, error: "This request came from another site." });
  }

  const wait = hitLimit(
    vrfsStartHits,
    getClientIp(request),
    VRFS_START_LIMIT.max,
    VRFS_START_LIMIT.windowMs
  );

  dropOldest(vrfsStartHits);

  if (wait) {
    return sendJson(response, 429, {
      ok: false,
      error: "Too many codes requested. Please try again later.",
      retryAfter: wait,
    }, { "Retry-After": String(wait) });
  }

  let payload;

  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: "That request was not valid." });
  }

  const uid = String(payload?.uid ?? "").trim();

  if (!PFP_RE.test(uid)) {
    return sendJson(response, 400, { ok: false, error: "Enter a numeric player ID." });
  }

  const result = await fetchPlayer(uid);

  if (result.status === "not_found") {
    return sendJson(response, 404, { ok: false, error: "No player found with that ID." });
  }

  if (result.status === "unavailable") {
    return sendJson(response, 502, {
      ok: false,
      error: "The VRFS service could not be reached. Try again in a moment.",
    });
  }

  const token = randomToken();
  const code = makeCode();

  challenges.set(token, {
    uid,
    code,
    username: result.player.username || `Player ${uid}`,
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });

  dropOldest(challenges);

  return sendJson(response, 200, {
    ok: true,
    challenge: token,
    code,
    expiresIn: Math.floor(CHALLENGE_TTL_MS / 1000),
  });
}

async function handleVrfsCheck(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { ok: false, error: "Use POST." });
  }

  if (!isSameOrigin(request)) {
    return sendJson(response, 403, { ok: false, error: "This request came from another site." });
  }

  const wait = hitLimit(
    vrfsCheckHits,
    getClientIp(request),
    VRFS_CHECK_LIMIT.max,
    VRFS_CHECK_LIMIT.windowMs
  );

  dropOldest(vrfsCheckHits);

  if (wait) {
    return sendJson(response, 429, {
      ok: false,
      error: "Too many checks. Please wait a bit and try again.",
      retryAfter: wait,
    }, { "Retry-After": String(wait) });
  }

  let payload;

  try {
    payload = await readJsonBody(request);
  } catch (_) {
    return sendJson(response, 400, { ok: false, error: "That request was not valid." });
  }

  const token = typeof payload?.challenge === "string" ? payload.challenge : "";
  const challenge = token && challenges.get(token);

  if (!challenge || challenge.expiresAt <= Date.now()) {
    if (token) challenges.delete(token);

    return sendJson(response, 410, {
      ok: false,
      expired: true,
      error: "That code has expired. Start again to get a new one.",
    });
  }

  const result = await fetchPlayer(challenge.uid);

  if (result.status === "unavailable") {
    return sendJson(response, 502, {
      ok: false,
      error: "The VRFS service could not be reached. Try again in a moment.",
    });
  }

  const current = result.player && result.player.username
    ? result.player.username.trim()
    : "";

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

  const info = {
    uid: challenge.uid,
    username: challenge.username,
  };

  const sessionToken = await storeSession({ vrfs: info });

  return sendJson(
    response,
    200,
    { ok: true, user: vrfsUserView(info) },
    sessionCookie(sessionToken)
  );
}

/* ---------- Live chat ---------- */

const handleChat = createChat({
  getSession,
  isSameOrigin,
  getClientIp,
  readJsonBody,
  sendJson,
});

const handleTournaments = createTournaments(sendJson);
const handleClubs = createClubs(sendJson, require("./redis"));

/* ---------- Server ---------- */

const server = http.createServer(async (request, response) => {
  try {
    const requestUrl = new URL(
      request.url,
      `http://${request.headers.host || `localhost:${PORT}`}`
    );

    if (await require("./rewards")(request, response, requestUrl)) return;
    if (await require("./stats")(request, response, requestUrl)) return;
    if (await require("./firstkick-api")(request, response, requestUrl)) return;
    if (await handleBadges(request, response, requestUrl)) return;
    if (await handleChat(request, response, requestUrl)) return;
    if (await handleTournaments(request, response, requestUrl)) return;
    if (await handleClubs(request, response, requestUrl)) return;

    if (requestUrl.pathname === "/api/signup") {
      return await handleSignup(request, response);
    }

    if (requestUrl.pathname === "/api/login") {
      return await handleLogin(request, response);
    }

    if (requestUrl.pathname === "/api/vrfs/start") {
      return await handleVrfsStart(request, response);
    }

    if (requestUrl.pathname === "/api/vrfs/check") {
      return await handleVrfsCheck(request, response);
    }

    if (requestUrl.pathname === "/api/account/password") {
      return await handleSetPassword(request, response);
    }

    if (requestUrl.pathname === "/api/account/avatar") {
      return await handleSetAvatar(request, response);
    }

    if (requestUrl.pathname === "/api/session") {
      if (request.method !== "GET") {
        return sendJson(response, 405, { error: "Use GET to read the session." });
      }

      const session = await getSession(request);

      // Remember VRFS usernames so the owner can give badges by name.
      if (session && session.user.vrfs) {
        await redis
          .command("HSET", "vrfs:names", session.user.username.toLowerCase(), session.user.uid)
          .catch(() => {});
      }

      return sendJson(
        response,
        200,
        session ? { ok: true, user: session.user } : { ok: false }
      );
    }

    if (requestUrl.pathname === "/api/logout") {
      if (request.method !== "POST") {
        return sendJson(response, 405, { error: "Use POST to log out." });
      }

      if (!isSameOrigin(request)) {
        return sendJson(response, 403, { error: "This request came from another site." });
      }

      const session = await getSession(request);

      if (session) {
        await redis.del(sessionRedisKey(session.id));

        const owner = session.key || session.user.uid;

        if (owner) {
          await redis.command("SREM", sessionIndexKey(owner), session.id);
        }
      }

      return sendJson(
        response,
        200,
        { ok: true },
        { "Set-Cookie": clearCookie(SESSION_COOKIE) }
      );
    }

    if (requestUrl.pathname === "/api/lookup") {
      if (request.method !== "GET") {
        return sendJson(response, 405, { error: "Use GET to look up a player." });
      }

      const uid = requestUrl.searchParams.get("uid") || "";

      if (!/^\d+$/.test(uid)) {
        return sendJson(response, 400, { error: "Enter a numeric player ID." });
      }

      const result = await fetchPlayer(uid, { cache: true });

      if (result.status === "not_found") {
        return sendJson(response, 404, {
          ok: false,
          error: "No player found with that ID.",
        });
      }

      if (result.status === "unavailable") {
        return sendJson(response, 502, {
          error: "The lookup service could not be reached. Try again in a moment.",
        });
      }

      return sendJson(response, 200, {
        ok: true,
        uid,
        username: result.player.username,
        avatar: result.player.avatar,
      });
    }

    if (requestUrl.pathname === "/api/avatar") {
      if (request.method !== "GET") {
        return sendJson(response, 405, {
          error: "Use GET to download a player picture.",
        });
      }

      const uid = requestUrl.searchParams.get("uid") || "";

      if (!/^\d+$/.test(uid)) {
        return sendJson(response, 400, {
          error: "A numeric player ID is required.",
        });
      }

      await proxyAvatarDownload(response, uid);
      return;
    }

    if (requestUrl.pathname === "/api/check") {
      if (request.method !== "POST") {
        return sendJson(response, 405, {
          error: "Use POST to check item ownership.",
        });
      }

      let payload;

      try {
        payload = await readJsonBody(request);
      } catch (_) {
        return sendJson(response, 400, {
          error: "The ownership check request was not valid JSON.",
        });
      }

      const uid = String(payload?.uid || "");
      const skus = Array.isArray(payload?.skus) ? payload.skus.slice(0, 5) : [];

      const skusAreValid = skus.length > 0 && skus.every((sku) =>
        typeof sku === "string" &&
        sku.trim().length > 0 &&
        sku.length <= 160 &&
        !/[\u0000-\u001f]/.test(sku)
      );

      if (!/^\d+$/.test(uid) || !skusAreValid) {
        return sendJson(response, 400, {
          error: "A numeric player ID and valid item SKU are required.",
        });
      }

      await proxyApi(response, "check", {
        method: "POST",
        body: { uid, skus },
      });

      return;
    }

    const file = publicFiles.get(requestUrl.pathname);

    if (!file || request.method !== "GET") {
      response.writeHead(404, {
        "Content-Type": "text/plain; charset=utf-8",
      });
      response.end("Not found");
      return;
    }

    const [fileName, contentType] = file;

    fs.readFile(path.join(PROJECT_DIR, fileName), (error, content) => {
      if (error) {
        if (response.headersSent) return;

        response.writeHead(500, {
          "Content-Type": "text/plain; charset=utf-8",
        });

        response.end("Could not load the website file.");
        return;
      }

      response.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": contentType === "image/webp" ? "public, max-age=31536000" : "no-cache",
      });

      response.end(contentType === HTML
        ? String(content).replace("</head>", '  <script src="/xmas.js" defer></script>\n</head>')
        : content);
    });
  } catch (error) {
    console.error("Request error:", error);

    if (!response.headersSent) {
      sendJson(response, 500, {
        error: "The server encountered a problem. Please try again.",
      });
    } else if (!response.writableEnded) {
      response.end();
    }
  }
});

// Connect to Redis and migrate old data before accepting requests.
initializeStorage()
  .then(() => {
    server.listen(PORT, HOST, () => {
      console.log(`VRFS Hub is running on port ${PORT}`);
    });
  })
  .catch((error) => {
    console.error("Could not initialize Redis storage:", error);
    process.exit(1);
  });