/* Club stats for /club: totals, trophies and how to catch 1st place.
   Built from daily and weekend cups, the ones where VRFS shows club IDs.
   data/cup-history.json.gz holds past cups; newer ones are added as they finish
   and kept in Redis so a restart doesn't have to ask VRFS for them again. */
"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const cupsApi = require("./tournaments-api");

const HISTORY = path.join(__dirname, "data", "cup-history.json.gz");
const REDIS_KEY = "vrfs:cups";
const CHECK_EVERY = 5 * 60 * 1000;
const MAX_NEW_AT_ONCE = 60;
const RECENT = 6;

const isBig = (cup) => !/knockout/i.test(cup.name);

/* Games each club may play in one cup */
function gameLimit(name) {
  const written = /(\d+)\s*GAMES/i.exec(name);
  if (written) return Number(written[1]);
  return /weekend/i.test(name) && !/1v1/i.test(name) ? 30 : 20;
}

/* ---------- The record book ---------- */

// There are over 100,000 clubs, so each one is kept as a short string:
// its name, a tab, then its numbers. Unpacked arrays would need far more memory.
const pressClub = ([name, ...rest]) => `${name}\t${JSON.stringify(rest)}`;
const readClub = (raw) => {
  if (!raw) return null;
  const tab = raw.indexOf("\t");
  return [raw.slice(0, tab), ...JSON.parse(raw.slice(tab + 1))];
};
const clubName = (raw) => raw.slice(0, raw.indexOf("\t"));

function createBook(start = {}) {
  const cups = new Map(start.cups || []); // id -> { name, region, ends, clubs, first }
  const clubs = new Map(start.clubs || []); // id -> packed [name, cups, P, W, D, L, GF, GA, best, top3, recent]
  const ends = (id) => cups.get(id)?.ends || 0;

  // table rows: [id, name, played, won, drawn, lost, scored, conceded], best first
  function add(cup) {
    if (cups.has(cup.id)) return;
    const first = cup.table[0];
    cups.set(cup.id, {
      name: cup.name, region: cup.region, ends: cup.ends, clubs: cup.table.length,
      first: first ? { id: first[0], name: first[1], played: first[2], points: first[3] * 3 + first[4], scored: first[6], conceded: first[7] } : null,
    });

    cup.table.forEach((row, index) => {
      const place = index + 1;
      const club = readClub(clubs.get(row[0])) || ["", 0, 0, 0, 0, 0, 0, 0, place, [], []];
      if (!club[10].length || ends(club[10][0][0]) <= cup.ends) club[0] = row[1]; // newest name wins
      club[1] += 1;
      for (let i = 2; i < 8; i += 1) club[i] += row[i];
      club[8] = Math.min(club[8], place);
      if (place <= 3) club[9].push([cup.id, place]);
      club[10].push([cup.id, place, row[2], row[3] * 3 + row[4], row[6], row[7]]);
      if (club[10].length > 1) club[10].sort((a, b) => ends(b[0]) - ends(a[0]));
      club[10].length = Math.min(club[10].length, RECENT);
      clubs.set(row[0], pressClub(club));
    });
  }

  return { cups, clubs, add, save: () => ({ cups: [...cups], clubs: [...clubs] }) };
}

/* ---------- Keeping it up to date ---------- */

let redis = null;
let book = null;
let opening = null;
let checking = null;
let lastCheck = 0;

const pack = (cup) => zlib.gzipSync(JSON.stringify(cup)).toString("base64");
const unpack = (value) => JSON.parse(zlib.gunzipSync(Buffer.from(value, "base64")).toString("utf8"));

function open() {
  opening ||= (async () => {
    let start = {};
    try {
      start = JSON.parse(zlib.gunzipSync(await fs.promises.readFile(HISTORY)).toString("utf8"));
    } catch (error) {
      console.error("Club history:", error.message);
    }
    const next = createBook(start);
    try {
      const stored = (await redis.command("HVALS", REDIS_KEY)) || [];
      stored.map(unpack).sort((a, b) => a.ends - b.ends).forEach(next.add);
    } catch (error) {
      console.error("Saved cups:", error.message);
    }
    book = next;
  })();
  return opening;
}

async function check() {
  const lists = await Promise.all(["Daily", "Weekend"].map((name) => cupsApi.getFinished(name)));
  const fresh = lists.flat()
    .filter((cup) => isBig(cup) && !book.cups.has(cup.id))
    .sort((a, b) => b.ends - a.ends).slice(0, MAX_NEW_AT_ONCE).reverse();

  for (const cup of fresh) {
    const view = await cupsApi.getWhole(cup.id);
    if (!view.ended) continue;
    const entry = {
      id: cup.id, name: cup.name, region: cup.region, ends: cup.ends,
      table: view.table.map((row) => [row.id, row.name, row.played, row.won, row.drawn, row.lost, row.scored, row.conceded]),
    };
    book.add(entry);
    await redis.command("HSET", REDIS_KEY, cup.id, pack(entry)).catch((error) => console.error("Saving a cup:", error.message));
  }
}

function update() {
  if (!checking && Date.now() - lastCheck > CHECK_EVERY) {
    lastCheck = Date.now();
    checking = check()
      .catch((error) => console.error("New cups:", error.message))
      .finally(() => { checking = null; });
  }
  return checking;
}

/* Wait a little for new cups, but never hold the page up for long */
async function ready() {
  await open();
  const job = update();
  if (job) await Promise.race([job, new Promise((next) => setTimeout(next, 3000))]);
}

/* ---------- Answers ---------- */

const cupInfo = (id) => {
  const cup = book.cups.get(id);
  return cup && { id, name: cup.name, region: cup.region, ends: cup.ends, clubs: cup.clubs };
};

async function liveCups(id) {
  const { list } = await cupsApi.getList("ongoing");
  const found = await Promise.all(list.filter(isBig).map(async (info) => {
    const view = await cupsApi.getView(info.id).catch(() => null);
    const index = view ? view.table.findIndex((row) => row.id === id) : -1;
    if (index < 0 || view.ended) return null;
    const you = view.table[index];
    const mine = (game) => game.blue === you.name || game.red === you.name;
    return {
      info, you, limit: view.table.reduce((most, row) => Math.max(most, row.played), gameLimit(info.name)), clubs: view.table.length,
      first: view.table[index === 0 ? 1 : 0] || null, // when you lead, compare with 2nd
      above: index > 1 ? view.table[index - 1] : null,
      games: view.matches.filter((game) => game.blue.id === id || game.red.id === id).slice(0, 10),
      playing: view.live.find((game) => mine(game) && game.left !== null) || null,
      updated: view.updated,
    };
  }));
  return found.filter(Boolean);
}

async function getClub(id) {
  const [, live] = await Promise.all([ready(), liveCups(id).catch(() => null)]);
  const club = readClub(book.clubs.get(id));
  if (!club && !live?.length) return null;

  const [name, cups, played, won, drawn, lost, scored, conceded, best, top, recent] = club || [live[0].you.name, 0, 0, 0, 0, 0, 0, 0, 0, [], []];
  const trophies = top.map(([cup, place]) => ({ ...cupInfo(cup), place })).sort((a, b) => b.ends - a.ends);

  return {
    id, name: live?.[0]?.you.name || name,
    totals: { cups, played, won, drawn, lost, scored, conceded, best },
    medals: [1, 2, 3].map((place) => trophies.filter((cup) => cup.place === place).length),
    trophies: trophies.slice(0, 60),
    recent: recent.map(([cup, place, games, points, goals, against]) => ({
      ...cupInfo(cup), place, played: games, points, scored: goals, conceded: against,
      limit: Math.max(gameLimit(book.cups.get(cup).name), games, book.cups.get(cup).first.played), // older cups allowed more
      first: book.cups.get(cup).first,
    })),
    live: live || [], liveFailed: !live, updating: Boolean(checking),
  };
}

function findClubs(words) {
  const wanted = words.toLowerCase();
  const found = [];
  for (const [id, raw] of book.clubs) {
    const name = clubName(raw).toLowerCase();
    if (!name.includes(wanted)) continue;
    const club = readClub(raw);
    found.push({ id, name: club[0], cups: club[1], best: club[8], exact: name === wanted });
  }
  return found.sort((a, b) => b.exact - a.exact || b.cups - a.cups).slice(0, 20).map(({ exact, ...club }) => club);
}

let board = { size: 0, list: [] };
function mostTrophies() {
  if (board.size !== book.cups.size) {
    const list = [];
    for (const [id, raw] of book.clubs) {
      const club = readClub(raw);
      if (!club[9].length) continue;
      const medals = [1, 2, 3].map((place) => club[9].filter((entry) => entry[1] === place).length);
      list.push({ id, name: club[0], medals });
    }
    list.sort((a, b) => b.medals[0] - a.medals[0] || b.medals[1] - a.medals[1] || b.medals[2] - a.medals[2]);
    board = { size: book.cups.size, list: list.slice(0, 20) };
  }
  return board.list;
}

const oldest = () => Math.min(...[...book.cups.values()].map((cup) => cup.ends));

/* ---------- Routes ---------- */

module.exports = (sendJson, database) => {
  redis = database;

  return async function handleClubs(request, response, url) {
    if (url.pathname !== "/api/club" && url.pathname !== "/api/clubs") return false;
    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Use GET." });
      return true;
    }

    try {
      if (url.pathname === "/api/club") {
        const id = (url.searchParams.get("id") || "").replace(/^0+(?=\d)/, "");
        if (!/^\d{1,10}$/.test(id)) {
          sendJson(response, 400, { error: "A club ID is numbers only." });
          return true;
        }
        const club = await getClub(id);
        if (!club) sendJson(response, 404, { error: `No daily or weekend cup games found for club ${id}. Check the ID, or play a cup and come back.` });
        else sendJson(response, 200, { ...club, since: oldest(), now: Date.now() });
        return true;
      }

      await ready();
      const words = (url.searchParams.get("q") || "").trim().slice(0, 40);
      sendJson(response, 200, { ...(words ? { found: findClubs(words) } : { top: mostTrophies() }), cups: book.cups.size, since: oldest(), now: Date.now() });
    } catch (error) {
      console.error("Clubs:", error.message);
      sendJson(response, 502, { error: "Club stats can't be loaded right now. Try again in a moment." });
    }
    return true;
  };
};

Object.assign(module.exports, { createBook, readClub });
