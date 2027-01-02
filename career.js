'use strict';

/* The shared career: managers who found their clubs in the same league, with computer clubs around them.
   There is one career in one place, here. The draw happens once and is saved before anybody sees it, a result counts once, and every headset only shows what this file says. */

const crypto = require('crypto');
const redis = require('./redis');
const { cleanId } = require('./firstkick');

const KEY = (code) => `firstkick:career:${code}`;
const OF = 'firstkick:careers'; // player -> [codes]
const OPEN = 'firstkick:careers:open'; // code -> what the search list shows
const INVITES = 'firstkick:careers:invites'; // player -> [{ code, from, name, at }]
const LETTERS = '6789BCDFGHJKLMNPQRTW';
const GAMES = 8; // for everybody, in every season
const SIZES = [10, 12, 14, 16]; // fewer clubs can't play eight different ones
const MANAGERS = 4;
const MOST = 3; // careers for one player
const DAY = 24 * 60 * 60 * 1000;
const FAST = Number(process.env.CAREER_FAST) || 1; // only for tests: shorter waits
const QUICK_MS = (2 * 60 * 1000 * 0.9) / FAST; // nobody finishes a two-minute match sooner
const LONG_MS = (10 * 60 * 1000 * 0.9) / FAST;
const READY_MS = 45 * 1000;
const HERE_MS = 40 * 1000;
const TRIES = 3; // how often a match against the computer can be started
/* Seconds of the draw. The headsets get these numbers, so all of them are at the same place of the show. */
const BEAT = { intro: 14, ball: 9, game: 1.1, rest: 2.6, outro: 10 };
const PARTY = 60; // seconds of the trophy ceremony

const TOWNS = ['Ironbridge', 'Saltmarsh', 'Redcliff', 'Kingsford', 'Windermoor', 'Blackwater', 'Goldcrest', 'Silverton', 'Thornbury', 'Eastgate', 'Highmere', 'Oakhaven', 'Northfell', 'Ravensby', 'Stonehollow', 'Marlow Bay', 'Ashdown', 'Foxley', 'Harrowgate', 'Millbrook', 'Westmere', 'Coldharbour', 'Larkfield', 'Brightwell', 'Dunmore', 'Elmstead', 'Fairhaven', 'Greywick', 'Hollowell', 'Kestrel Bay', 'Longreach', 'Mossdale', 'Nettleham', 'Pinehurst', 'Queensferry', 'Rookwood', 'Southmoor', 'Tidewell', 'Underhill', 'Wolfsdale'];
const ENDS = ['Rovers', 'Athletic', 'United', 'Town', 'Wanderers', 'City', 'Albion', 'FC', 'Rangers', 'Harriers', 'Royals', 'Stars', 'Dynamo', 'Sporting'];
const FIRST = ['Alfie', 'Benji', 'Callum', 'Dario', 'Ezra', 'Felix', 'Gabe', 'Hugo', 'Idris', 'Jonah', 'Kairo', 'Leon', 'Mika', 'Noel', 'Oskar', 'Pelle', 'Rafa', 'Sol', 'Tobi', 'Umar', 'Vito', 'Wes', 'Yanis', 'Zeke', 'Amadi', 'Bastian', 'Cedric', 'Davor', 'Emre', 'Kwame', 'Lucio', 'Nando'];
const LAST = ['Ashgrove', 'Bellamore', 'Calder', 'Drummen', 'Eastholt', 'Farrowby', 'Gransden', 'Holloway', 'Ivarsen', 'Jaskulin', 'Kestrel', 'Lindqvar', 'Marchetto', 'Norwick', 'Okonda', 'Penhale', 'Quillan', 'Ravenna', 'Santoro', 'Tindall', 'Ulverton', 'Vasquel', 'Whitlow', 'Yarrow', 'Zanetto', 'Abanga', 'Brisko', 'Corvino', 'Delacour', 'Embry', 'Fontane', 'Gallard', 'Hartigan', 'Imbert', 'Korhanen', 'Lomax'];
const PAINT = ['1B5BD0', '12804A', '6FB8E8', 'F4B21A', '5A35A8', 'FFFFFF', 'F2661B', 'D11F2D', '7D1524', '12A0A6', '7CC242', 'FF6FA8', '0B1B3A', '14161C', 'FFE14A', 'B3178A'];
const DARK = new Set(['1B5BD0', '12804A', '5A35A8', 'D11F2D', '7D1524', '12A0A6', '0B1B3A', '14161C', 'B3178A', 'F2661B']);
/* Who stands where in a squad. Keep in step with Manager.Wanted. */
const PLACES = { 7: [0, 0, 1, 1, 1, 2, 5, 5, 7, 8, 11, 11], 11: [0, 0, 1, 1, 1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10, 11, 11, 5] };

const rnd = (n) => crypto.randomInt(n);
const pick = (list) => list[rnd(list.length)];
const mix = (list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i -= 1) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const words = (s, most) => String(s || '').replace(/[^\p{L}\p{N} '.&!,-]/gu, '').trim().slice(0, most).trim();
const hex = (s, or) => (/^[0-9a-f]{6}$/i.test(String(s)) ? String(s).toUpperCase() : or);
const whole = (v, low, high, or) => { const n = Number(v); return Number.isInteger(n) && n >= low && n <= high ? n : or; };

const lines = new Map(); // one career's changes happen one after another
function inLine(key, work) {
  const now = (lines.get(key) || Promise.resolve()).then(work);
  const kept = now.catch(() => {}).then(() => { if (lines.get(key) === kept) lines.delete(key); });
  lines.set(key, kept);
  return now;
}

/* ---- keeping it */
const cache = new Map(); // code -> { c, at }
setInterval(() => { for (const [k, v] of cache) if (Date.now() - v.at > 10 * 60 * 1000 && !lines.has(k)) cache.delete(k); }, 60000).unref();
async function load(code) {
  const kept = cache.get(code);
  if (kept) { kept.at = Date.now(); return kept.c; }
  const raw = await redis.command('GET', KEY(code));
  if (!raw) return null;
  const c = JSON.parse(raw);
  cache.set(code, { c, at: Date.now() });
  return c;
}
/* Saved first, then shown. If saving fails, the career in memory is thrown away, so nobody ever sees something that is not saved. */
async function save(c) {
  c.v += 1;
  try { await redis.command('SET', KEY(c.code), JSON.stringify(c)); } catch (error) { cache.delete(c.code); throw error; }
  cache.set(c.code, { c, at: Date.now() });
}
const list = async (key, id) => { const raw = await redis.command('HGET', key, id); return raw ? JSON.parse(raw) : []; };
const keep = (key, id, all) => (all.length ? redis.command('HSET', key, id, JSON.stringify(all)) : redis.command('HDEL', key, id));
const shown = (c) => c.open && (c.phase === 'lobby' || c.phase === 'over') && c.managers.length < MANAGERS;
const advertise = (c) => (shown(c) ? redis.command('HSET', OPEN, c.code, JSON.stringify({ code: c.code, name: c.name, host: c.managers[0].name, size: c.size, clubs: c.clubs, managers: c.managers.length, at: Date.now() })) : redis.command('HDEL', OPEN, c.code));

/* ---- who is there right now. In memory: after a restart everybody has asked again within seconds. */
const seen = new Map(); // "CODE|player" -> when
setInterval(() => { for (const [k, at] of seen) if (Date.now() - at > DAY) seen.delete(k); }, 60 * 60 * 1000).unref();
const here = (c, m) => Date.now() - (seen.get(`${c.code}|${m.id}`) || 0) < HERE_MS;

/* News for the managers. to: a place in the league, or -1 for all of them. */
function note(c, to, kind, a, b) { c.notes.push({ n: (c.noted += 1), to, kind, a, b: b || '', at: Date.now() }); if (c.notes.length > 60) c.notes.splice(0, c.notes.length - 60); }

/* ---- clubs */
/* The club of a manager as the headset sends it. Everything is put back inside what the game allows. */
function club(body, size, was) {
  const b = body && typeof body === 'object' ? body : {};
  const kits = Array.isArray(b.kits) ? b.kits.slice(0, 4) : [];
  const squad = (Array.isArray(b.squad) ? b.squad : []).slice(0, 30).map((s) => words(s, 24)).filter(Boolean);
  if (kits.length !== 4 || squad.length < size || !words(b.name, 18)) return null;
  let power = whole(b.power, 30, 97, 50);
  if (was) power = Math.min(power, was.power + 3); // nobody gets much better overnight
  return { name: words(b.name, 18), abbr: (String(b.abbr || '').toUpperCase().replace(/[^A-Z]/g, '') + 'FKC').slice(0, 3), shield: whole(b.shield, 0, 20, 0), sign: whole(b.sign, 0, 40, 0), kits: kits.map((k) => ({ pattern: whole(k && k.pattern, 0, 7, 0), a: hex(k && k.a, 'FFFFFF'), b: hex(k && k.b, '14161C'), c: hex(k && k.c, '14161C'), shorts: hex(k && k.shorts, '14161C'), socks: hex(k && k.socks, 'FFFFFF') })), power, squad };
}
function computerClub(size, level, names, paints) {
  let name;
  do name = `${pick(TOWNS)} ${pick(ENDS)}`; while (names.has(name.split(' ')[0]) || name.length > 24);
  names.add(name.split(' ')[0]);
  const main = pick(PAINT.filter((p) => !paints.has(p)).concat(paints.size > 12 ? PAINT : []));
  paints.add(main);
  const second = DARK.has(main) ? pick(['FFFFFF', 'FFE14A', 'C9CED6', '6FB8E8']) : pick(['14161C', '0B1B3A', '7D1524', '1B5BD0']);
  const kit = (pattern, a, b, c, shorts, socks) => ({ pattern, a, b, c, shorts, socks });
  const people = new Set();
  while (people.size < PLACES[size].length) people.add(`${pick(FIRST)} ${pick(LAST)}`);
  return {
    human: false, manager: '', seed: 1 + rnd(2000000000), name, abbr: name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase(), shield: rnd(4), sign: rnd(6), power: Math.max(42, Math.min(88, level)), squad: [...people],
    kits: [kit(rnd(8), main, second, second, second, main), kit(rnd(8), second, main, main, main, second), kit(0, 'C9CED6', '14161C', '14161C', 'C9CED6', 'C9CED6'), kit(0, 'FF6FA8', 'B3178A', '14161C', '14161C', 'FF6FA8')],
  };
}
const row = () => ({ p: 0, w: 0, d: 0, l: 0, f: 0, a: 0 });

/* ---- the draw */
/* Eight rounds for n places: everybody against everybody by the circle method, eight of those rounds picked by chance. Place i belongs to the i-th ball out of the bowl, so the balls decide every fixture.
   Home and away are shared out evenly: every club ends with four of each. */
function pairs(n) {
  const ring = [...Array(n).keys()];
  const all = [];
  for (let w = 0; w < n - 1; w += 1) {
    all.push(Array.from({ length: n / 2 }, (_, i) => [ring[i], ring[n - 1 - i]]));
    ring.splice(1, 0, ring.pop());
  }
  const rounds = mix(all).slice(0, GAMES);
  // Every place has eight games, an even number: walk along the games in closed tours and let the walk decide who is at home. Each visit comes in once and goes out once.
  const next = Array.from({ length: n }, () => []);
  rounds.forEach((r, w) => r.forEach(([a, b], i) => { const g = { w, i, a, b, used: false }; next[a].push(g); next[b].push(g); }));
  for (let from = 0; from < n; from += 1) {
    let at = from;
    for (;;) {
      const g = next[at].find((x) => !x.used);
      if (!g) { if (at === from) break; throw new Error('the tour broke'); }
      g.used = true;
      const to = g.a === at ? g.b : g.a;
      rounds[g.w][g.i] = [at, to];
      at = to;
    }
  }
  return rounds;
}
function startSeason(c) {
  const names = new Set(c.managers.map((m) => m.club.name.split(' ')[0]));
  const paints = new Set(c.managers.map((m) => m.club.kits[0].a));
  const level = Math.round(c.managers.reduce((s, m) => s + m.club.power, 0) / c.managers.length);
  // Some computer clubs stay from last season, the weakest go and new ones come up.
  let stay = [];
  if (c.season) { const order = table(c).filter((t) => !c.teams[t].human); stay = order.slice(0, Math.max(0, Math.min(order.length - 3, c.clubs - c.managers.length))).map((t) => c.teams[t]); }
  for (const t of stay) { names.add(t.name.split(' ')[0]); paints.add(t.kits[0].a); t.power = Math.max(42, Math.min(88, t.power + rnd(5) - 1)); }
  const fresh = [];
  while (c.managers.length + stay.length + fresh.length < c.clubs) fresh.push(computerClub(c.size, level - 7 + rnd(14), names, paints));
  c.managers.forEach((m, i) => { m.t = i; });
  c.teams = [...c.managers.map((m) => ({ human: true, manager: m.name, seed: 0, ...m.club })), ...[...stay, ...fresh].map((t) => ({ ...t, human: false }))];
  c.season += 1; c.table = c.teams.map(row); c.best = {}; c.final = null; c.party = null;
  const order = mix(c.teams.map((_, i) => i)); // the order in which the balls come out
  const ball = mix(c.teams.map((_, i) => i + 1)); // the number of every club
  c.games = [];
  pairs(c.clubs).forEach((r, w) => mix(r).forEach(([a, b]) => c.games.push({ n: c.games.length, w, h: order[a], a: order[b], x: -1, y: -1, how: '', at: 0 })));
  c.draw = { at: Date.now() + 12000, order, ball, beat: BEAT, len: BEAT.intro + c.clubs * (BEAT.ball + GAMES * BEAT.game + BEAT.rest) + BEAT.outro, skip: [] };
  c.phase = 'draw';
  note(c, -1, 'draw', `SEASON ${c.season}`, 'The fixture draw starts now');
}
const drawn = (c) => c.phase !== 'draw' || Date.now() >= c.draw.at + c.draw.len * 1000;

/* ---- the table */
const diff = (r) => r.f - r.a;
const points = (r) => r.w * 3 + r.d;
function table(c) { return c.table.map((_, i) => i).sort((a, b) => points(c.table[b]) - points(c.table[a]) || diff(c.table[b]) - diff(c.table[a]) || c.table[b].f - c.table[a].f || c.draw.order.indexOf(a) - c.draw.order.indexOf(b)); }
const done = (g) => g.x >= 0;
const both = (c, g) => c.teams[g.h].human && c.teams[g.a].human;
const line = (c, t, who) => { const k = `${t}|${who}`; return c.best[k] || (c.best[k] = [0, 0, 0]); }; // goals, assists, clean sheets

/* The only place where a result gets into the league. A game that has one never gets another. */
function count(c, g, x, y, goals, how) {
  if (done(g)) return false;
  Object.assign(g, { x, y, how, at: Date.now() });
  for (const k of ['ready', 'go', 'room', 'claims', 'ticket', 'start', 'later', 'when', 'by', 'agreed', 'auto']) delete g[k];
  const one = (r, f, a) => { r.p += 1; r.f += f; r.a += a; if (f > a) r.w += 1; else if (f < a) r.l += 1; else r.d += 1; };
  one(c.table[g.h], x, y); one(c.table[g.a], y, x);
  for (const [t, who, help] of goals) { if (who) line(c, t, who)[0] += 1; if (help) line(c, t, help)[1] += 1; }
  if (y === 0) line(c, g.h, c.teams[g.h].squad[0])[2] += 1;
  if (x === 0) line(c, g.a, c.teams[g.a].squad[0])[2] += 1;
  for (const m of c.managers) if (m.t === g.h || m.t === g.a) { const mine = m.t === g.h ? x : y; const other = m.t === g.h ? y : x; one(m.rec, mine, other); }
  if (both(c, g)) for (const t of [g.h, g.a]) note(c, t, 'result', how === 'auto' ? 'SIMULATED RESULT' : 'FULL TIME', `${c.teams[g.h].name} ${x} - ${y} ${c.teams[g.a].name}`);
  return true;
}
function goalsOf(mine, theirs, home) {
  const l = Math.exp(-Math.min(5, Math.max(0.2, 1.35 * 1.055 ** (mine - theirs) + (home ? 0.2 : 0))));
  let p = 1; let k = 0;
  do { k += 1; p *= rnd(1000000) / 1000000; } while (p > l && k < 10);
  return k - 1;
}
/* Two clubs that nobody plays with. */
function simulate(c, g, how) {
  const x = goalsOf(c.teams[g.h].power, c.teams[g.a].power, true); const y = goalsOf(c.teams[g.a].power, c.teams[g.h].power, false);
  const goals = [];
  for (const [t, k] of [[g.h, x], [g.a, y]]) for (let i = 0; i < k; i += 1) {
    const squad = c.teams[t].squad; const at = c.teams[t].human ? squad.map((_, s) => (s ? 5 : 0)) : PLACES[c.size];
    const draw = (not) => { const bag = []; squad.forEach((who, s) => { const w = at[s] === 0 || at[s] === undefined ? 0 : at[s] < 4 ? 1 : at[s] < 9 ? 4 : 9; if (who !== not) for (let q = 0; q < w; q += 1) bag.push(who); }); return pick(bag); };
    const who = draw(''); goals.push([t, who, rnd(10) < 7 ? draw(who) : '']);
  }
  return count(c, g, x, y, goals, how);
}
/* A manager is through with round w: the computer clubs play theirs. When nothing is open any more, the season is over. */
function move(c, w) {
  for (const g of c.games) if (!done(g) && g.w <= w && !c.teams[g.h].human && !c.teams[g.a].human) simulate(c, g, 'sim');
  if (c.games.some((g) => !done(g) && (c.teams[g.h].human || c.teams[g.a].human))) return;
  for (const g of c.games) if (!done(g)) simulate(c, g, 'sim');
  finish(c);
}
function top(c, k) { let best = null; for (const [key, v] of Object.entries(c.best)) { const at = key.indexOf('|'); if (v[k] > 0 && (!best || v[k] > best.n || (v[k] === best.n && v[1] > best.also))) best = { who: key.slice(at + 1), t: Number(key.slice(0, at)), n: v[k], also: v[1] }; } return best ? { who: best.who, club: c.teams[best.t].name, n: best.n } : { who: '', club: '', n: 0 }; }
function finish(c) {
  if (c.phase !== 'season') return;
  const order = table(c);
  const strong = c.teams.map((_, i) => i).sort((a, b) => c.teams[b].power - c.teams[a].power);
  let star = order[0]; let most = -99;
  order.forEach((t, place) => { const up = strong.indexOf(t) - place + (place === 0 ? 2 : 0); if (up > most) { most = up; star = t; } });
  const say = (t) => ({ t, name: c.teams[t].name, human: c.teams[t].human, manager: c.teams[t].manager || `Manager of ${c.teams[t].name}` });
  c.final = { season: c.season, champion: say(order[0]), second: say(order[1]), manager: say(star), scorer: top(c, 0), assists: top(c, 1), keeper: top(c, 2) };
  const shape = ({ name, abbr, shield, sign, kits }) => ({ name, abbr, shield, sign, kits: [kits[0]] });
  c.past.push({ ...c.final, at: Date.now(), club: shape(c.teams[order[0]]), table: order.map((t) => ({ name: c.teams[t].name, human: c.teams[t].human, ...c.table[t] })) });
  if (c.past.length > 30) c.past.shift();
  for (const m of c.managers) { m.seasons += 1; const place = order.indexOf(m.t) + 1; m.places.push(place); if (place === 1) m.titles += 1; if (place === 2) m.seconds += 1; }
  c.phase = 'over';
  note(c, -1, 'over', `${c.teams[order[0]].name} ARE CHAMPIONS`, `Season ${c.season} is over. The trophy is waiting`);
}

/* ---- what a headset gets to see */
function view(c, m, more, knows) {
  const notes = c.notes.filter((x) => x.to === -1 || (m && x.to === m.t));
  const game = (g) => ({ n: g.n, w: g.w, h: g.h, a: g.a, x: g.x, y: g.y, how: g.how, ready: m && g.ready ? c.managers.filter((q) => fresh(g, q)).map((q) => q.t) : [], go: Boolean(g.go), room: m && g.room && (m.t === g.h || m.t === g.a) ? g.room : '', later: Boolean(g.later), when: g.when || 0, by: g.by === undefined ? -1 : g.by, agreed: Boolean(g.agreed), auto: g.auto || [], claimed: g.claims ? Object.keys(g.claims).map(Number) : [], claim: g.claims ? Object.values(g.claims).map((q) => `${q.x} - ${q.y}`)[0] : '', tries: g.tries || 0 });
  const phase = c.phase === 'draw' && drawn(c) ? 'season' : c.phase;
  // Nothing new since this headset last asked: only who is there and the matches between managers, which change by the second.
  if (knows === c.v) return { ok: true, same: true, now: Date.now(), v: c.v, code: c.code, phase, there: c.managers.map((x) => here(c, x)), live: c.games.filter((g) => !done(g) && both(c, g)).map(game) };
  const best = Object.entries(c.best).map(([k, v]) => ({ t: Number(k.split('|')[0]), who: k.slice(k.indexOf('|') + 1), goals: v[0], assists: v[1], clean: v[2] })).sort((a, b) => b.goals - a.goals || b.assists - a.assists || b.clean - a.clean).slice(0, 12);
  return {
    ok: true, now: Date.now(), v: c.v, code: c.code, name: c.name, size: c.size, clubs: c.clubs, open: c.open, season: c.season, phase,
    me: m ? c.managers.indexOf(m) : -1, mine: m ? m.t : -1, host: m === c.managers[0],
    managers: c.managers.map((x) => ({ name: x.name, t: x.t, here: here(c, x), club: x.club.name, look: { name: x.club.name, abbr: x.club.abbr, shield: x.club.shield, sign: x.club.sign, power: x.club.power, kits: x.club.kits }, titles: x.titles, seconds: x.seconds, seasons: x.seasons, rec: x.rec, draw: Boolean(c.draw && c.draw.skip.includes(x.id)) })),
    teams: c.teams, table: c.teams.length ? table(c).map((t) => ({ t, ...c.table[t] })) : [],
    games: c.games.map(game),
    draw: c.draw ? { at: c.draw.at, order: c.draw.order, ball: c.draw.ball, beat: c.draw.beat, len: c.draw.len } : undefined, best, final: c.final || undefined, party: c.party ? c.party.at : 0, past: c.past, notes: notes.slice(-12), ...more,
  };
}
const fresh = (g, m) => Boolean(g.ready && Date.now() - (g.ready[m.id] || 0) < READY_MS);

/* ---- what a manager can do */
async function create(id, body) {
  const size = Number(body.size) === 11 ? 11 : 7;
  const clubs = body.clubs === undefined ? 10 : Number(body.clubs);
  if (!SIZES.includes(clubs)) return { error: 'A league has 10, 12, 14 or 16 clubs.' };
  const mine = club(body.club, size);
  if (!mine) return { error: 'Your club could not be read.' };
  const name = words(body.name, 20) || 'MANAGER';
  return inLine(`of ${id}`, async () => {
    const all = await list(OF, id);
    if (all.length >= MOST) return { error: `You are in ${MOST} careers already. Leave one first.` };
    let code;
    do code = Array.from({ length: 6 }, () => pick(LETTERS)).join(''); while (await redis.command('EXISTS', KEY(code)));
    const c = { code, v: 0, at: Date.now(), name: words(body.league, 24) || 'FIRST KICK LEAGUE', size, clubs, open: body.open === true, season: 0, phase: 'lobby', managers: [manager(id, name, mine)], teams: [], table: [], games: [], best: {}, draw: null, final: null, party: null, past: [], notes: [], noted: 0 };
    await save(c); await keep(OF, id, [...all, code]); await advertise(c);
    seen.set(`${code}|${id}`, Date.now());
    return view(c, c.managers[0]);
  });
}
const manager = (id, name, mine) => ({ id, name, club: mine, t: -1, titles: 0, seconds: 0, seasons: 0, places: [], rec: row() });
async function join(id, body) {
  const code = String(body.code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const name = words(body.name, 20) || 'MANAGER';
  return inLine(`of ${id}`, async () => {
    const all = await list(OF, id);
    return inLine(code, async () => {
      const c = /^[0-9A-Z]{6}$/.test(code) ? await load(code) : null;
      if (!c) return { error: 'There is no career with that code.' };
      const was = c.managers.find((m) => m.id === id);
      if (was) { if (!all.includes(code)) await keep(OF, id, [...all, code]); return view(c, was); }
      if (all.length >= MOST) return { error: `You are in ${MOST} careers already. Leave one first.` };
      if (c.phase !== 'lobby' && c.phase !== 'over') return { error: 'That season has started. You can join when it is over.' };
      if (c.managers.length >= MANAGERS) return { error: 'That career is full.' };
      if (Number(body.size) !== c.size) return { error: `That career is ${c.size}v${c.size}. Found a ${c.size}v${c.size} club first.`, size: c.size };
      const mine = club(body.club, c.size);
      if (!mine) return { error: 'Your club could not be read.' };
      if (c.managers.some((m) => m.club.name.toLowerCase() === mine.name.toLowerCase())) return { error: 'A club with that name is in this league already. Change your name first.' };
      const m = manager(id, name, mine);
      c.managers.push(m); note(c, -1, 'join', `${name} JOINED`, mine.name);
      await save(c); await keep(OF, id, [...all, code]); await advertise(c);
      const left = (await list(INVITES, id)).filter((i) => i.code !== code); await keep(INVITES, id, left);
      seen.set(`${code}|${id}`, Date.now());
      return view(c, m);
    });
  });
}
async function mine(id) {
  const all = []; const gone = [];
  const codes = await list(OF, id);
  for (const code of codes) { const c = await load(code); const m = c && c.managers.find((x) => x.id === id); if (m) all.push({ code, name: c.name, size: c.size, clubs: c.clubs, season: c.season, phase: c.phase === 'draw' && drawn(c) ? 'season' : c.phase, managers: c.managers.map((x) => x.name).join(', '), place: c.teams.length ? table(c).indexOf(m.t) + 1 : 0 }); else gone.push(code); }
  if (gone.length) await keep(OF, id, codes.filter((x) => !gone.includes(x)));
  const invites = (await list(INVITES, id)).filter((i) => Date.now() - i.at < 7 * DAY);
  return { ok: true, careers: all, invites };
}
async function search(body) {
  const raw = await redis.command('HGETALL', OPEN);
  const size = Number(body.size) === 11 ? 11 : 7; const found = [];
  for (let i = 0; i < raw.length; i += 2) { try { const x = JSON.parse(raw[i + 1]); if (x.size === size && Date.now() - x.at < 14 * DAY) found.push(x); } catch { /* skip a broken one */ } }
  return { ok: true, found: found.sort((a, b) => b.at - a.at).slice(0, 8) };
}
async function invite(id, c, m, body) {
  const who = cleanId(body.to);
  if (!who || who.id === id) return { error: "That isn't a friend's ID. It looks like B-972-152." };
  await inLine(`of ${who.id}`, async () => { const all = (await list(INVITES, who.id)).filter((i) => i.code !== c.code && Date.now() - i.at < 7 * DAY); await keep(INVITES, who.id, [...all, { code: c.code, from: m.name, name: c.name, at: Date.now() }].slice(-5)); });
  return view(c, m, { said: 'invited' });
}
async function leave(id, c, m) {
  const t = m.t; c.managers = c.managers.filter((x) => x !== m);
  await inLine(`of ${id}`, async () => keep(OF, id, (await list(OF, id)).filter((x) => x !== c.code)));
  if (!c.managers.length) { await redis.command('HDEL', OPEN, c.code); await redis.command('DEL', KEY(c.code)); cache.delete(c.code); return { ok: true, said: 'left' }; }
  if (c.teams[t]) {
    // The club stays in the league and the computer takes over. What it has played stays played.
    Object.assign(c.teams[t], { human: false, manager: '', seed: 1 + rnd(2000000000) });
    for (const g of c.games) if (!done(g) && (g.h === t || g.a === t)) for (const k of ['ready', 'go', 'room', 'claims', 'later', 'when', 'by', 'agreed', 'auto', 'ticket', 'start']) delete g[k];
    if (c.phase === 'draw' && drawn(c)) c.phase = 'season';
    if (c.phase === 'season') move(c, Math.min(...c.managers.map((x) => upTo(c, x.t))));
  }
  note(c, -1, 'left', `${m.name} LEFT`, 'The computer takes over the club');
  await save(c); await advertise(c);
  return { ok: true, said: 'left' };
}
/* The last round in which a club has nothing open. */
function upTo(c, t) { const open = c.games.filter((g) => !done(g) && !g.later && (g.h === t || g.a === t)).map((g) => g.w); return open.length ? Math.min(...open) - 1 : GAMES - 1; }

/* Goals as the headset tells them. Names that are not in the squad are left out; the number of goals has to fit. */
function goals(c, g, body) {
  const x = whole(body.x, 0, 20, -1); const y = whole(body.y, 0, 20, -1);
  if (x < 0 || y < 0) return null;
  const left = { [g.h]: x, [g.a]: y }; const out = [];
  for (const q of Array.isArray(body.goals) ? body.goals.slice(0, 40) : []) {
    const t = q && Number(q.home) === 1 ? g.h : g.a; const who = words(q && q.who, 24);
    if (!left[t] || !c.teams[t].squad.includes(who)) continue;
    left[t] -= 1; const help = words(q.help, 24); out.push([t, who, help !== who && c.teams[t].squad.includes(help) ? help : '']);
  }
  return { x, y, goals: out };
}

const acts = {
  /* Only looking. ready: the number of the match this manager is still waiting for. */
  see: async (c, m, body) => {
    const g = c.games[body.ready];
    if (g && g.ready && g.ready[m.id] && !done(g)) g.ready[m.id] = Date.now(); // not worth saving
    let news = false;
    if (c.phase === 'draw' && drawn(c)) { c.phase = 'season'; news = true; }
    for (const q of c.games) {
      if (done(q)) continue;
      // One headset told the result and the other never did: after a day it counts.
      if (q.claims && Date.now() - q.told > DAY) { const k = Object.values(q.claims)[0]; count(c, q, k.x, k.y, k.goals, 'live'); move(c, upTo(c, m.t)); news = true; }
      if (q.go && !q.claims && Date.now() - q.go > 40 * 60 * 1000) { delete q.go; delete q.room; delete q.ready; news = true; }
    }
    if (news) await save(c);
    return view(c, m, {}, body.v);
  },
  club: async (c, m, body) => {
    const next = club(body.club, c.size, c.phase === 'lobby' && !c.season ? null : m.club);
    if (!next) return { error: 'Your club could not be read.' };
    if (c.managers.some((x) => x !== m && x.club.name.toLowerCase() === next.name.toLowerCase())) return { error: 'A club with that name is in this league already.' };
    if (c.phase === 'season' || c.phase === 'draw') next.name = m.club.name; // a new name counts from the next season on
    m.club = next; m.name = words(body.name, 20) || m.name;
    if (c.teams[m.t] && m.t >= 0) Object.assign(c.teams[m.t], next, { manager: m.name });
    await save(c);
    return view(c, m);
  },
  open: async (c, m, body) => { if (m !== c.managers[0]) return { error: 'Only the host can do that.' }; c.open = body.on === true; await save(c); await advertise(c); return view(c, m); },
  clubs: async (c, m, body) => { if (m !== c.managers[0] || (c.phase !== 'lobby' && c.phase !== 'over')) return { error: 'The host can change that before the draw.' }; if (!SIZES.includes(Number(body.clubs))) return { error: 'A league has 10, 12, 14 or 16 clubs.' }; c.clubs = Number(body.clubs); await save(c); await advertise(c); return view(c, m); },
  /* The host starts the draw. It is made and saved here, in one step; the show on the headsets only tells what is already true. */
  draw: async (c, m) => {
    if (m !== c.managers[0]) return { error: 'Only the host can start the draw.' };
    if (c.phase !== 'lobby' && c.phase !== 'over') return { error: 'The draw is already made.' };
    startSeason(c); await save(c); await advertise(c);
    return view(c, m);
  },
  /* Everybody who is there has seen enough. */
  skip: async (c, m) => {
    if (c.phase !== 'draw') return view(c, m);
    if (!c.draw.skip.includes(m.id)) c.draw.skip.push(m.id);
    if (c.managers.every((x) => !here(c, x) || c.draw.skip.includes(x.id))) c.phase = 'season';
    await save(c);
    return view(c, m);
  },
  /* A match against the computer begins. Leaving and starting again has an end, so nobody can play until the result is right. */
  kickoff: async (c, m, body) => {
    const g = c.games[body.n];
    if (c.phase === 'draw' && drawn(c)) c.phase = 'season';
    if (c.phase !== 'season' || !g || done(g) || (g.h !== m.t && g.a !== m.t) || both(c, g)) return { error: 'That match can not be played now.' };
    if (c.games.some((q) => !done(q) && !q.later && q.w < g.w && (q.h === m.t || q.a === m.t))) return { error: 'Play your earlier match first.' };
    if ((g.tries || 0) >= TRIES) { const home = g.h === m.t; count(c, g, home ? 0 : 3, home ? 3 : 0, [], 'forfeit'); note(c, m.t, 'result', 'MATCH AWARDED', 'You left it three times: 0 - 3'); move(c, upTo(c, m.t)); await save(c); return view(c, m, { said: 'forfeit' }); }
    g.tries = (g.tries || 0) + 1; g.start = Date.now(); g.ticket = crypto.randomBytes(12).toString('hex');
    await save(c);
    return view(c, m, { ticket: g.ticket });
  },
  result: async (c, m, body) => {
    const g = c.games[body.n];
    if (!g || (g.h !== m.t && g.a !== m.t) || both(c, g)) return { error: 'That is not your match.' };
    if (done(g)) return view(c, m, { said: 'counted' }); // the answer got lost on the way: say it again, count once
    if (!g.ticket || g.ticket !== body.ticket || Date.now() - g.start < QUICK_MS) return { error: 'That result does not count.' };
    const r = goals(c, g, body);
    if (!r) return { error: 'That result does not count.' };
    count(c, g, r.x, r.y, r.goals, 'quick'); move(c, upTo(c, m.t)); await save(c);
    return view(c, m, { said: 'counted' });
  },
  /* ---- manager against manager */
  ready: async (c, m, body) => {
    const g = c.games[body.n];
    if (c.phase === 'draw' && drawn(c)) c.phase = 'season';
    if (c.phase !== 'season' || !g || done(g) || !both(c, g) || (g.h !== m.t && g.a !== m.t)) return { error: 'That match can not be played now.' };
    if (g.claims) return { error: 'That match has been played. Confirm the result first.' };
    g.ready = g.ready || {};
    const other = c.managers.find((x) => x.t === (g.h === m.t ? g.a : g.h));
    // A match that has begun is not called off by one who lost the connection: the other one may still be playing it.
    if (body.on === false) { delete g.ready[m.id]; if (!g.go || Date.now() - g.go < 60000) { delete g.go; delete g.room; } } else {
      const was = fresh(g, m); g.ready[m.id] = Date.now();
      if (fresh(g, other) && !g.go) { g.go = Date.now(); delete g.room; for (const t of [g.h, g.a]) note(c, t, 'go', 'MATCH READY', 'Both managers have confirmed'); } else if (!was && !fresh(g, other)) note(c, other.t, 'ready', 'MATCHDAY!', `${c.teams[m.t].name} is ready to play you`);
    }
    await save(c);
    return view(c, m);
  },
  /* The home side opens the room, the others find the code here. */
  room: async (c, m, body) => {
    const g = c.games[body.n];
    if (!g || done(g) || !g.go || g.h !== m.t || !/^[6789BCDFGHJKLMNPQRTW]{6}$/.test(String(body.room))) return { error: 'That did not work.' };
    g.room = String(body.room); g.go = Date.now(); await save(c);
    return view(c, m);
  },
  /* Both headsets tell the result for themselves. It counts when they say the same. */
  claim: async (c, m, body) => {
    const g = c.games[body.n];
    if (!g || !both(c, g) || (g.h !== m.t && g.a !== m.t)) return { error: 'That is not your match.' };
    if (done(g)) return view(c, m, { said: 'counted' });
    if (!g.go || Date.now() - g.go < LONG_MS) return { error: 'That result does not count.' };
    const r = goals(c, g, body);
    if (!r) return { error: 'That result does not count.' };
    g.claims = g.claims || {}; g.claims[m.t] = r; g.told = g.told || Date.now();
    return settle(c, m, g);
  },
  /* The other headset lost the connection before the end: this manager says yes or no to the result by hand. */
  confirm: async (c, m, body) => {
    const g = c.games[body.n];
    if (!g || done(g) || !g.claims || (g.h !== m.t && g.a !== m.t) || g.claims[m.t]) return { error: 'There is nothing to confirm.' };
    const k = Object.values(g.claims)[0];
    g.claims[m.t] = body.yes === true ? k : { x: -1, y: -1, goals: [] };
    return settle(c, m, g);
  },
  /* The other one is not there. Play on and meet later, at a time if there is one. */
  later: async (c, m, body) => {
    const g = c.games[body.n];
    if (c.phase !== 'season' || !g || done(g) || g.go || !both(c, g) || (g.h !== m.t && g.a !== m.t)) return { error: 'That match can not be moved now.' };
    const when = Number(body.when) || 0;
    if (when && (when < Date.now() - 60000 || when > Date.now() + 30 * DAY)) return { error: 'Pick a time in the next 30 days.' };
    g.later = true; g.when = when; g.by = m.t; g.agreed = false;
    note(c, g.h === m.t ? g.a : g.h, 'later', `${c.teams[m.t].name} MOVED YOUR MATCH`, when ? 'Say if the time is good for you' : 'Play it any time before the season ends'); move(c, upTo(c, m.t)); await save(c);
    return view(c, m);
  },
  agree: async (c, m, body) => {
    const g = c.games[body.n];
    if (!g || done(g) || !g.when || g.by === m.t || (g.h !== m.t && g.a !== m.t)) return { error: 'There is no time to agree to.' };
    g.agreed = true; note(c, g.by, 'agree', `${c.teams[m.t].name} AGREED`, 'The time for your match is set'); await save(c);
    return view(c, m);
  },
  /* No match at all: the computer works out a result, and it is marked as that for ever. Both have to want it, or the other one has been away for a week. */
  auto: async (c, m, body) => {
    const g = c.games[body.n];
    if (c.phase !== 'season' || !g || done(g) || g.go || g.claims || !both(c, g) || (g.h !== m.t && g.a !== m.t)) return { error: 'That match can not be simulated now.' };
    g.auto = g.auto || [];
    const other = c.managers.find((x) => x.t === (g.h === m.t ? g.a : g.h));
    if (!g.auto.includes(m.t)) { g.auto.push(m.t); note(c, other.t, 'auto', `${c.teams[m.t].name} WANTS TO SIMULATE`, 'It only happens if you want it too'); }
    if (g.auto.length > 1 || Date.now() - (other.last || c.at) > 7 * DAY) { simulate(c, g, 'auto'); move(c, Math.max(upTo(c, g.h), upTo(c, g.a))); }
    await save(c);
    return view(c, m);
  },
  party: async (c, m) => { if (c.phase !== 'over') return { error: 'The season is not over.' }; if (!c.party || Date.now() > c.party.at + PARTY * 1000) { c.party = { at: Date.now() + 12000 }; note(c, -1, 'party', 'TROPHY CEREMONY', 'It starts in a few seconds'); await save(c); } return view(c, m); },
};
async function settle(c, m, g) {
  const [a, b] = [g.claims[g.h], g.claims[g.a]];
  if (!a || !b) { note(c, g.h === m.t ? g.a : g.h, 'claim', 'CONFIRM THE RESULT', `${c.teams[g.h].name} ${a ? a.x : b.x} - ${a ? a.y : b.y} ${c.teams[g.a].name}`); await save(c); return view(c, m, { said: 'wait' }); }
  if (a.x === b.x && a.y === b.y) { count(c, g, a.x, a.y, a.goals, 'live'); move(c, Math.max(upTo(c, g.h), upTo(c, g.a))); await save(c); return view(c, m, { said: 'counted' }); }
  for (const k of ['claims', 'told', 'go', 'room', 'ready']) delete g[k];
  for (const t of [g.h, g.a]) note(c, t, 'void', 'RESULT NOT CLEAR', 'The two results were different. Play it again');
  await save(c);
  return view(c, m, { said: 'void' });
}

async function forGame(body) {
  const who = cleanId(body.id);
  if (!who || !who.game) return { error: 'Only the game can do that.' };
  const act = String(body.act);
  if (act === 'mine') return mine(who.id);
  if (act === 'search') return search(body);
  if (act === 'create') return create(who.id, body);
  if (act === 'join') return join(who.id, body);
  const code = String(body.code || '');
  if (!/^[0-9A-Z]{6}$/.test(code)) return { error: 'There is no career with that code.' };
  return inLine(code, async () => {
    const c = await load(code);
    const m = c && c.managers.find((x) => x.id === who.id);
    if (!m) return { error: 'You are not in that career.', gone: true };
    const away = !here(c, m);
    seen.set(`${code}|${who.id}`, Date.now());
    if (Date.now() - (m.last || 0) > 60 * 60 * 1000) m.last = Date.now(); // saved with the next change
    if (away && c.phase === 'season') for (const g of c.games) if (!done(g) && both(c, g) && (g.h === m.t || g.a === m.t) && upTo(c, g.h) >= g.w - 1 && upTo(c, g.a) >= g.w - 1) { const other = g.h === m.t ? g.a : g.h; note(c, other, 'online', 'YOUR OPPONENT IS ONLINE', `${c.teams[m.t].name} is here`); }
    if (act === 'invite') return invite(who.id, c, m, body);
    if (act === 'leave') return leave(who.id, c, m);
    return Object.hasOwn(acts, act) ? acts[act](c, m, body) : { error: 'That did not work.' };
  });
}

module.exports = { forGame, pairs, GAMES, SIZES };
