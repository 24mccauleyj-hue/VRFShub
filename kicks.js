'use strict';

/* KICKS, the money of the arcade. It is only earned by playing and can't be bought.
   The balance lives here and never in the headset: a game can say what it did, but this file decides what that is worth. */

const crypto = require('crypto');
const redis = require('./redis');
const { cleanId, COLLECTOR } = require('./firstkick');

const KEY = 'firstkick:kicks'; // "B-972-152" -> { b: balance, d: last daily, day, e: earned with games that day, i: [bought items], h: [[at, what, amount]] }
const BEST = (game, level) => `firstkick:best:${game}:${level}`; // "B-972-152" -> { name, score, at }
const START = 250;
const DAILY = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const MOST_A_DAY = 600; // from games. The daily gift comes on top
const REWARD = { normal: 50, perfect: 75, hard: 100 };
const OPEN_MS = 10 * 60 * 1000;
const LEVELS = 3; // easy, medium, hard
const WIN = 65; // for winning against other people
const MOST = 1000000; // nobody has more
const HISTORY = 20;

/* What the arcade shop sells. Keep in step with AssetFactory.cs. */
const ITEMS = {
  ball_fkblue: 20, ball_fkred: 20, gloves_fkred: 20,
  ball_fkstar: 40, kit_fktrain: 40, hat_fk: 40, boot_fkblue: 40,
  ball_fkneon: 75, boot_fkred: 75, gloves_fkneon: 75, trail_blue: 75,
  ball_fkbolt: 120, boot_fkpro: 120, gloves_fkpro: 120, kit_fkbolt: 120, fx_burst: 120, cel_salute: 120,
  ball_fkgold: 200, boot_fkgold: 200, trail_gold: 200, cel_champion: 200,
};

/* secs: nobody finishes faster. most: more can't be real. pass: what a game needs to be worth KICKS, for every level. perfect: a flawless round.
   less: a time, so smaller is better. rate: more points in a second can't be real. clock: how fast it was done counts too, on a board of its own. Keep in step with ArcadeGame.cs. */
const GAMES = {
  robot: { secs: 55, most: 5000, pass: [100, 150, 200], perfect: [600, 700, 800] },
  accuracy: { secs: 55, most: 4000, pass: [80, 120, 160], perfect: [500, 600, 700] },
  zones: { secs: 25, most: 1600, pass: [100, 200, 300], perfect: [480, 520, 560] },
  crossbar: { secs: 12, most: 1200, pass: [10, 20, 30], perfect: [150, 300, 450] },
  penalty: { secs: 20, most: 5, pass: [2, 3, 3], perfect: [5, 5, 5] },
  dribble: { secs: 8, most: 120, pass: [60, 55, 50], perfect: [22, 26, 30], less: true },
  bank: { secs: 12, most: 9000, pass: [1000, 1500, 2200], perfect: [1400, 1800, 2400], rate: 250, clock: 60 },
};
/* Boards that are not the points of a round. */
const BOARDS = { banktime: { less: true, levels: 3 }, wins: { levels: 1 }, hockeywins: { levels: 1 }, shootoutwins: { levels: 1 } };
/* Games against other people, and the shortest one that can be real. */
const MATCHES = { hockey: 30, shootout: 25, robot: 50, accuracy: 50, zones: 20, crossbar: 10, dribble: 8, bank: 12 };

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
  const p = { i: [], h: [], ...(raw ? JSON.parse(raw) : { b: START, d: 0, day: '', e: 0 }) };
  if (p.day !== today()) { p.day = today(); p.e = 0; }
  Object.defineProperty(p, 'all', { value: id === COLLECTOR }); // has the whole shop. Not enumerable, so it is never saved
  return p;
}
const note = (p, what, amount) => { p.h = [...p.h, [Date.now(), what, amount]].slice(-HISTORY); };
const write = (id, p) => redis.command('HSET', KEY, id, JSON.stringify(p));
const view = (p, more) => ({ ok: true, kicks: p.b, daily: Math.max(0, Math.ceil((p.d + DAY_MS - Date.now()) / 1000)), left: Math.max(0, MOST_A_DAY - p.e), items: p.all ? Object.keys(ITEMS) : p.i, ...more });

const claim = (id) => inLine(id, async () => {
  const p = await read(id);
  if (p.d + DAY_MS > Date.now()) return view(p, { got: 0 });
  p.d = Date.now(); p.b = Math.min(MOST, p.b + DAILY); note(p, 'daily', DAILY);
  await write(id, p);
  return view(p, { got: DAILY });
});

/* One thing from the shop. Everything happens in one step here, so nobody pays twice or gets something for nothing. */
const buy = (id, item) => inLine(id, async () => {
  if (!Object.hasOwn(ITEMS, item)) return { error: 'That is not for sale.' };
  const p = await read(id);
  if (p.all || p.i.includes(item)) return view(p, { said: 'owned' });
  if (p.b < ITEMS[item]) return view(p, { said: 'poor' });
  p.b -= ITEMS[item]; p.i.push(item); note(p, item, -ITEMS[item]);
  await write(id, p);
  return view(p, { said: 'bought' });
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
  if (!Number.isFinite(score) || score < 0 || score > g.most || (g.rate && score > (g.rate * (Date.now() - r.at)) / 1000 + g.rate) || Date.now() - r.at < g.secs * 1000 - 1500 || Date.now() - r.at > OPEN_MS) { rounds.delete(id); return { error: 'That round does not count.' }; }
  const p = await read(id);
  const earned = worth(g, r.level, score);
  const got = Math.min(earned, Math.max(0, MOST_A_DAY - p.e));
  if (got) { p.b = Math.min(MOST, p.b + got); p.e += got; note(p, r.game, got); await write(id, p); }
  r.answer = view(p, { got, full: earned > got });
  // the KICKS are paid already, so a problem with the boards is no problem for the player
  if (score > 0) await record(id, r, g, score, body.name).catch((e) => console.error('best score:', e.message));
  const time = Number(body.time);
  if (g.clock && earned && Number.isFinite(time) && time >= g.secs - 1.5 && time <= Math.min(g.clock, (Date.now() - r.at) / 1000 + 1.5)) await record(id, { game: `${r.game}time`, level: r.level }, { less: true }, Math.round(time * 100) / 100, body.name).catch((e) => console.error('best time:', e.message));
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
  const kind = Object.hasOwn(GAMES, game) ? { levels: LEVELS, ...GAMES[game] } : Object.hasOwn(BOARDS, game) ? BOARDS[game] : null;
  if (!kind || !Number.isInteger(level) || level < 0 || level >= kind.levels) return { error: 'That game does not exist.' };
  const name = `${game} ${level}`;
  let b = boards.get(name);
  if (!b || Date.now() - b.at > 30000) {
    const raw = await redis.command('HGETALL', BEST(game, level));
    const list = [];
    for (let i = 0; i < raw.length; i += 2) { try { const x = JSON.parse(raw[i + 1]); list.push({ id: raw[i], name: clean(x.name), score: Number(x.score), at: Number(x.at) || 0 }); } catch { /* skip a broken record */ } }
    list.sort((x, y) => (kind.less ? x.score - y.score : y.score - x.score) || x.at - y.at);
    b = { at: Date.now(), list };
    boards.set(name, b);
  }
  const who = cleanId(body.id);
  const place = who ? b.list.findIndex((x) => x.id === who.id) + 1 : 0;
  return { ok: true, players: b.list.length, place, top: b.list.slice(0, 8).map(({ name: n, score }) => ({ name: n, score })) };
}

/* ---- games against other people
   One headset opens the match for everybody in it. When it is over, each headset says for itself who won, and only when two different players say the same the winners are paid.
   So nobody can win against made-up people, and one changed game can't pay itself. */
const matches = new Map(); // ticket -> { game, at, players, said: player -> "winner,winner", paid: player -> answer }
setInterval(() => { for (const [k, m] of matches) if (Date.now() - m.at > OPEN_MS) matches.delete(k); }, 60000).unref();
const shortIds = (list) => [...new Set((Array.isArray(list) ? list.slice(0, 12) : []).map(cleanId).filter(Boolean).map((w) => w.id))].sort();
function open(id, body) {
  const players = shortIds(body.players);
  if (!Object.hasOwn(MATCHES, String(body.game)) || players.length < 2 || !players.includes(id)) return { error: 'That match does not exist.' };
  if (matches.size >= 5000) return { error: 'Too busy. Try again in a minute.' };
  for (const [k, m] of matches) if (m.by === id) matches.delete(k); // one at a time
  const ticket = `MATCH-${crypto.randomBytes(12).toString('hex')}`;
  matches.set(ticket, { game: body.game, by: id, at: Date.now(), players: new Set(players), said: new Map(), paid: new Map() });
  return { ok: true, ticket };
}
async function won(id, body) {
  const m = matches.get(String(body.ticket || ''));
  if (!m || !m.players.has(id)) return { error: 'That match is over.' };
  const winners = shortIds(body.winners);
  if (!m.said.has(id)) {
    if (Date.now() - m.at < MATCHES[m.game] * 1000 - 1500 || !winners.length || winners.length >= m.players.size || winners.some((w) => !m.players.has(w))) return { error: 'That match does not count.' };
    m.said.set(id, winners.join());
  }
  const mine = m.said.get(id);
  if ([...m.said.values()].filter((x) => x === mine).length < 2) return { ok: true, said: 'wait' };
  if (!mine.split(',').includes(id)) return inLine(id, async () => view(await read(id), { said: 'lost' }));
  return inLine(id, async () => {
    if (m.paid.has(id)) return m.paid.get(id);
    const p = await read(id);
    const got = Math.min(WIN, Math.max(0, MOST_A_DAY - p.e));
    p.b = Math.min(MOST, p.b + got); p.e += got; if (got) note(p, `${m.game} win`, got);
    if (got) await write(id, p);
    const answer = view(p, { got, full: got < WIN, said: 'won' });
    m.paid.set(id, answer);
    for (const name of ['wins', `${m.game}wins`]) if (Object.hasOwn(BOARDS, name)) await addWin(id, name, body.name).catch((e) => console.error('wins:', e.message));
    return answer;
  });
}
async function addWin(id, name, who) {
  const raw = await redis.command('HGET', BEST(name, 0), id);
  await redis.command('HSET', BEST(name, 0), id, JSON.stringify({ name: clean(who), score: (raw ? Number(JSON.parse(raw).score) || 0 : 0) + 1, at: Date.now() }));
  boards.delete(`${name} 0`);
}

/* ---- "come and play": a code for friends. It waits a few minutes and is shown the next time their game asks. Their game only shows it when they added the sender as a friend. */
const invites = new Map(); // player -> { from, code, at }
const invited = new Map(); // sender -> when
const INVITE_MS = 5 * 60 * 1000;
setInterval(() => { const now = Date.now(); for (const [k, v] of invites) if (now - v.at > INVITE_MS) invites.delete(k); for (const [k, at] of invited) if (now - at > 60000) invited.delete(k); }, 60000).unref();
function invite(id, body) {
  const to = shortIds(body.to).filter((x) => x !== id);
  const code = String(body.code || '');
  if (!to.length || !/^[6789BCDFGHJKLMNPQRTW]{6}$/.test(code)) return { error: 'That did not work.' };
  if (Date.now() - (invited.get(id) || 0) < 10000) return { error: 'Wait a moment.' };
  if (invites.size > 5000) return { error: 'Too busy. Try again in a minute.' };
  invited.set(id, Date.now());
  for (const x of to) invites.set(x, { from: id, code, at: Date.now() });
  return { ok: true };
}
const waiting = (id) => { const v = invites.get(id); return v && Date.now() - v.at < INVITE_MS ? { invite: { from: v.from, code: v.code } } : {}; };

/* ---- the owner. Who may call this is checked before: by the owner page's login, or by the owner's allowed headset. */
async function owner(body) {
  const who = cleanId(body.player);
  if (!who) return { error: "That isn't a player ID. It looks like B-972-152." };
  const act = String(body.do || 'see');
  const amount = Number(body.amount);
  if (!['see', 'give', 'take', 'set'].includes(act)) return { error: 'That did not work.' };
  if (act !== 'see' && (!Number.isInteger(amount) || amount < (act === 'set' ? 0 : 1) || amount > MOST)) return { error: 'Type a whole number up to 1000000.' };
  return inLine(who.id, async () => {
    const p = await read(who.id);
    const was = p.b;
    if (act === 'give') p.b = Math.min(MOST, p.b + amount);
    if (act === 'take') p.b = Math.max(0, p.b - amount);
    if (act === 'set') p.b = amount;
    if (p.b !== was) { note(p, 'owner', p.b - was); await write(who.id, p); }
    return { ok: true, player: who.id, kicks: p.b, change: p.b - was, items: p.i, history: [...p.h].reverse().map(([at, what, n]) => ({ at, what, n })) };
  });
}

/* What the game asks. Only the game knows the long ID, so with the short one that everybody can see nobody touches somebody else's KICKS. */
async function forGame(body) {
  if (body.act === 'board') return board(body);
  const who = cleanId(body.id);
  if (!who || !who.game) return { error: 'Only the game can do that.' };
  if (body.act === 'see') return view(await read(who.id), waiting(who.id));
  if (body.act === 'invite') return invite(who.id, body);
  if (body.act === 'daily') return claim(who.id);
  if (body.act === 'buy') return buy(who.id, String(body.item));
  if (body.act === 'open') return open(who.id, body);
  if (body.act === 'won') return won(who.id, body);
  if (body.act === 'start') return start(who.id, body);
  if (body.act === 'finish') return finish(who.id, body);
  return { error: 'That did not work.' };
}

module.exports = { forGame, owner, GAMES, ITEMS };
