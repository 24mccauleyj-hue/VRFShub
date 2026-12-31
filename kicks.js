'use strict';

/* KICKS, the money of the arcade. It is only earned by playing and can't be bought.
   The balance lives here and never in the headset: a game can say what it did, but this file decides what that is worth. */

const crypto = require('crypto');
const redis = require('./redis');
const { cleanId } = require('./firstkick');

const KEY = 'firstkick:kicks'; // "B-972-152" -> { b: balance, d: last daily, day, e: earned with games that day }
const BEST = (game, level) => `firstkick:best:${game}:${level}`; // "B-972-152" -> { name, score, at }
const START = 250;
const DAILY = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const MOST_A_DAY = 600; // from games. The daily gift comes on top
const REWARD = { normal: 50, perfect: 75, hard: 100 };
const OPEN_MS = 10 * 60 * 1000;
const LEVELS = 3; // easy, medium, hard

/* secs: nobody finishes faster. most: more can't be real. pass: what a game needs to be worth KICKS, for every level. perfect: a flawless round.
   less: a time, so smaller is better. Keep in step with ArcadeGame.cs. */
const GAMES = {
  robot: { secs: 55, most: 5000, pass: [100, 150, 200], perfect: [600, 700, 800] },
  accuracy: { secs: 55, most: 4000, pass: [80, 120, 160], perfect: [500, 600, 700] },
  zones: { secs: 25, most: 1600, pass: [100, 200, 300], perfect: [480, 520, 560] },
  crossbar: { secs: 12, most: 1200, pass: [10, 20, 30], perfect: [150, 300, 450] },
  penalty: { secs: 20, most: 5, pass: [2, 3, 3], perfect: [5, 5, 5] },
  dribble: { secs: 8, most: 120, pass: [60, 55, 50], perfect: [22, 26, 30], less: true },
};

const lines = new Map(); // one player's changes happen one after another
function inLine(id, work) {
  const now = (lines.get(id) || Promise.resolve()).then(work);
  const kept = now.catch(() => {}).then(() => { if (lines.get(id) === kept) lines.delete(id); });
  lines.set(id, kept);
  return now;
}
const today = () => new Date().toISOString().slice(0, 10);

/* A player who never earned anything has no record yet, only the 250 everybody starts with. */
async function read(id) {
  const raw = await redis.command('HGET', KEY, id);
  const p = raw ? JSON.parse(raw) : { b: START, d: 0, day: '', e: 0 };
  if (p.day !== today()) { p.day = today(); p.e = 0; }
  return p;
}
const write = (id, p) => redis.command('HSET', KEY, id, JSON.stringify(p));
const view = (p, more) => ({ ok: true, kicks: p.b, daily: Math.max(0, Math.ceil((p.d + DAY_MS - Date.now()) / 1000)), left: Math.max(0, MOST_A_DAY - p.e), ...more });

const claim = (id) => inLine(id, async () => {
  const p = await read(id);
  if (p.d + DAY_MS > Date.now()) return view(p, { got: 0 });
  p.d = Date.now(); p.b += DAILY;
  await write(id, p);
  return view(p, { got: DAILY });
});

/* A round starts and ends here. Only the last round a player started counts, so nobody can play ten at once. */
const rounds = new Map(); // player -> { ticket, game, level, at, answer }
setInterval(() => { for (const [k, r] of rounds) if (Date.now() - r.at > OPEN_MS) rounds.delete(k); }, 60000).unref();
function start(id, body) {
  const level = Number(body.level);
  if (!Object.hasOwn(GAMES, String(body.game)) || !Number.isInteger(level) || level < 0 || level >= LEVELS) return { error: 'That game does not exist.' };
  if (rounds.size >= 20000 && !rounds.has(id)) return { error: 'Too busy. Try again in a minute.' };
  const ticket = crypto.randomBytes(12).toString('hex');
  rounds.set(id, { ticket, game: body.game, level, at: Date.now(), answer: null });
  return { ok: true, ticket };
}

function worth(g, level, score) {
  const good = (mark) => (g.less ? score > 0 && score <= mark : score >= mark);
  if (!good(g.pass[level])) return 0;
  return Math.max(REWARD.normal, good(g.perfect[level]) ? REWARD.perfect : 0, level === LEVELS - 1 ? REWARD.hard : 0);
}
const clean = (name) => String(name || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 20) || 'PLAYER';

const finish = (id, body) => inLine(id, async () => {
  const r = rounds.get(id);
  if (!r || r.ticket !== body.ticket) return { error: 'That round is over.' };
  if (r.answer) return r.answer; // the answer got lost on the way: say it again, pay once
  const g = GAMES[r.game];
  const score = Number(body.score);
  if (!Number.isFinite(score) || score < 0 || score > g.most || Date.now() - r.at < g.secs * 1000 - 1500 || Date.now() - r.at > OPEN_MS) { rounds.delete(id); return { error: 'That round does not count.' }; }
  const p = await read(id);
  const earned = worth(g, r.level, score);
  const got = Math.min(earned, Math.max(0, MOST_A_DAY - p.e));
  if (got) { p.b += got; p.e += got; await write(id, p); }
  r.answer = view(p, { got, full: earned > got });
  if (score > 0) await record(id, r, g, score, body.name).catch((e) => console.error('best score:', e.message)); // the KICKS are paid already
  return r.answer;
});

/* ---- best scores */
async function record(id, r, g, score, name) {
  const key = BEST(r.game, r.level);
  const raw = await redis.command('HGET', key, id);
  const was = raw ? JSON.parse(raw) : null;
  if (was && (g.less ? was.score <= score : was.score >= score)) return;
  await redis.command('HSET', key, id, JSON.stringify({ name: clean(name), score, at: Date.now() }));
  boards.delete(`${r.game} ${r.level}`);
}
const boards = new Map(); // "robot 0" -> { at, list }
async function board(body) {
  const game = String(body.game);
  const level = Number(body.level);
  if (!Object.hasOwn(GAMES, game) || ![0, 1, 2].includes(level)) return { error: 'That game does not exist.' };
  const name = `${game} ${level}`;
  let b = boards.get(name);
  if (!b || Date.now() - b.at > 30000) {
    const raw = await redis.command('HGETALL', BEST(game, level));
    const list = [];
    for (let i = 0; i < raw.length; i += 2) { try { const x = JSON.parse(raw[i + 1]); list.push({ id: raw[i], name: clean(x.name), score: Number(x.score), at: Number(x.at) || 0 }); } catch { /* skip a broken record */ } }
    list.sort((x, y) => (GAMES[game].less ? x.score - y.score : y.score - x.score) || x.at - y.at);
    b = { at: Date.now(), list };
    boards.set(name, b);
  }
  const who = cleanId(body.id);
  const place = who ? b.list.findIndex((x) => x.id === who.id) + 1 : 0;
  return { ok: true, players: b.list.length, place, top: b.list.slice(0, 8).map(({ name: n, score }) => ({ name: n, score })) };
}

/* What the game asks. Only the game knows the long ID, so with the short one that everybody can see nobody touches somebody else's KICKS. */
async function forGame(body) {
  if (body.act === 'board') return board(body);
  const who = cleanId(body.id);
  if (!who || !who.game) return { error: 'Only the game can do that.' };
  if (body.act === 'see') return view(await read(who.id));
  if (body.act === 'daily') return claim(who.id);
  if (body.act === 'start') return start(who.id, body);
  if (body.act === 'finish') return finish(who.id, body);
  return { error: 'That did not work.' };
}

module.exports = { forGame, GAMES };
