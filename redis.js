
"use strict";

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

if (!REDIS_URL || !REDIS_TOKEN) {
  throw new Error(
    "Missing UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN environment variables."
  );
}

const BASE_URL = REDIS_URL.replace(/\/+$/, "");

async function command(...args) {
  const response = await fetch(BASE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(args)
  });

  if (!response.ok) {
    throw new Error(`Redis HTTP error: ${response.status}`);
  }

  const result = await response.json();

  if (result.error) {
    throw new Error(`Redis error: ${result.error}`);
  }

  return result.result;
}

module.exports = {
  command,

  async get(key) {
    const result = await command("GET", key);
    if (result === null || result === undefined) return null;

    try {
      return JSON.parse(result);
    } catch {
      return result;
    }
  },

  async set(key, value) {
    return command("SET", key, JSON.stringify(value));
  },

  async setNX(key, value) {
    return command("SET", key, JSON.stringify(value), "NX");
  },

  async del(key) {
    return command("DEL", key);
  },

  async incr(key) {
    return command("INCR", key);
  },

  async expire(key, seconds) {
    return command("EXPIRE", key, seconds);
  },

  async lrange(key, start = 0, stop = -1) {
    return command("LRANGE", key, start, stop);
  },

  async rpush(key, ...values) {
    return command("RPUSH", key, ...values.map(v => JSON.stringify(v)));
  },

  async ping() {
    return command("PING");
  }
};
