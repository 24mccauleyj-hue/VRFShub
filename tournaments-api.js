/* Tournament data for /tournaments.
   VRFS only publishes this as web pages, so this file reads those pages and
   hands the site small, clean JSON. Results are kept for a short time so many
   visitors only cause one request to VRFS. */
"use strict";

const LIST_URL = "https://vrfs.gg/tournaments/";
const VIEW_URL = "https://api.vrfs.gg/webhooks/v1/tournaments_standings_pub_table_2.php";

const SECOND = 1000;
const LIST_SORT = { ongoing: "when_ends", upcoming: "when_starts", finished: "when_ends" };
const LIST_KEEP = { ongoing: 30 * SECOND, upcoming: 60 * SECOND, finished: 120 * SECOND };
const MAX_BYTES = 16 * 1024 * 1024; // the biggest daily tournaments are about 4 MB
const MAX_SAVED = 40;
const MAX_AT_ONCE = 4;
const MAX_IN_LINE = 30;
const MAX_TABLE = 100;
const MAX_MATCHES = 60;

/* ---------- Reading the pages ---------- */

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function text(html) {
  return String(html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? all;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/[\u0000-\u001f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

const rowsOf = (html) => html.match(/<tr\b[\s\S]*?<\/tr>/g) || [];
const cellsOf = (html) => [...html.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)].map((m) => ({ attr: m[1], html: m[2] }));
const number = (html) => {
  const value = parseInt(text(html), 10);
  return Number.isFinite(value) ? value : 0;
};

function team(html) {
  const id = /\[id:\s*(\d+)\s*\]/.exec(html);
  return { name: text(html.replace(/\[id:\s*\d+\s*\]/, "")) || "No name", id: id ? id[1] : "" };
}

function parseList(html) {
  // If VRFS redesigns the page, say so instead of showing "no tournaments".
  if (!/<tbody\b/.test(html)) throw new Error("The VRFS tournament list has changed.");

  return rowsOf(html.slice(html.indexOf("<tbody"))).map((row) => {
    const link = /tournament_id=(\d+)&(?:amp;)?group_id=(\d+)/.exec(row);
    const cells = cellsOf(row);
    if (!link || cells.length < 8) return null;

    const name = /font-semibold[^>]*>([\s\S]*?)<\/div>/.exec(cells[0].html);
    const small = /text-xs[^>]*>([\s\S]*?)<\/div>/.exec(cells[0].html);
    const time = (cell) => Number((/data-ts="(\d+)"/.exec(cell.html) || [])[1]) || 0;

    return {
      id: link[1],
      name: text(name && name[1]) || "Tournament",
      ball: text(small && small[1]).split("·")[1]?.trim() || "",
      region: text(cells[1].html),
      starts: time(cells[2]),
      ends: time(cells[3]),
      teams: number(cells[5].html),
      seconds: number(cells[6].html),
    };
  }).filter(Boolean);
}

function parseView(html) {
  // This is what VRFS shows for a number that does not exist
  if (/Provide <code>tournament_id/.test(html)) return { name: "" };

  const at = (id) => html.indexOf(`id="${id}" role="tabpanel"`);
  const marks = ["standings", "matches", "ongoing", "brackets"].map(at);
  if (marks.some((mark) => mark < 0)) throw new Error("The VRFS results page has changed.");

  const part = (index) => html.slice(marks[index], marks[index + 1]);
  const top = html.slice(0, marks[0]);

  const table = rowsOf(part(0)).map((row) => {
    const c = cellsOf(row);
    if (c.length < 11) return null;
    return {
      place: number(c[0].html),
      ...team(c[1].html),
      played: number(c[2].html), won: number(c[3].html), drawn: number(c[4].html), lost: number(c[5].html),
      scored: number(c[6].html), conceded: number(c[7].html), difference: number(c[8].html), points: number(c[9].html),
      form: (c[10].html.match(/>\s*[WDL]\s*</g) || []).map((x) => x.replace(/[^WDL]/g, "")).join("").slice(0, 5),
    };
  }).filter(Boolean);

  const matches = rowsOf(part(1)).map((row) => {
    const c = cellsOf(row);
    if (c.length < 6) return null;
    return {
      time: Number((/data-ts="(\d+)"/.exec(c[0].attr) || [])[1]) || 0,
      blue: team(c[1].html), red: team(c[5].html),
      score: [number(c[2].html), number(c[4].html)],
    };
  }).filter(Boolean).sort((a, b) => b.time - a.time);

  const live = rowsOf(part(2)).map((row) => {
    const c = cellsOf(row);
    const game = c.length >= 3 && /^([\s\S]*)<b>\s*(\d+)\s*:\s*(\d+)\s*<\/b>([\s\S]*)$/.exec(c[0].html);
    if (!game) return null;
    const left = /data-timeleft="(\d+)"/.exec(c[1].html);
    return {
      blue: text(game[1]), red: text(game[4]),
      score: [Number(game[2]), Number(game[3])],
      left: left ? Number(left[1]) : null,
      code: text(c[2].html).replace(/\D/g, ""),
    };
  }).filter(Boolean);

  const stages = part(3).split(/<div class=["']stage-block/).slice(1).map((block) => ({
    name: text((/<h5[^>]*>([\s\S]*?)<\/h5>/.exec(block) || [])[1]),
    matches: block.split(/<div class=["']match-block/).slice(1).map((match) => ({
      status: text((/badge[^>]*>([\s\S]*?)<\/span>/.exec(match) || [])[1]),
      teams: match.split(/<div class=["']team-line/).slice(1).map((line) => ({
        name: text((/team-name[^>]*>([\s\S]*?)<\/span>/.exec(line) || [])[1]),
        score: (/team-score[^>]*>\s*\(?(\d+)/.exec(line) || [])[1] ?? "",
        won: /icon-win/.test(line),
      })),
    })),
  }));

  return {
    name: text((/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(top) || [])[1]),
    ended: /Tournament ended/i.test(top),
    teams: table.length, played: matches.length,
    table, matches, live, stages,
  };
}

// The page only needs the top of a big cup. The club search uses all of it.
const trim = (view) => (view.table ? { ...view, table: view.table.slice(0, MAX_TABLE), matches: view.matches.slice(0, MAX_MATCHES) } : view);

/* ---------- Fetching, with a short memory ---------- */

const saved = new Map(); // key -> { data, until }
const waiting = new Map(); // key -> promise, so twenty visitors share one request
let running = 0;
const line = []; // downloads waiting for a free spot

async function takeTurn(job) {
  if (running >= MAX_AT_ONCE) await new Promise((next) => line.push(next)); // the finished job hands its spot over
  else running += 1;
  try {
    return await job();
  } finally {
    const next = line.shift();
    if (next) next();
    else running -= 1;
  }
}

async function download(url) {
  const response = await fetch(url, { headers: { Accept: "text/html" }, signal: AbortSignal.timeout(20 * SECOND) });
  if (!response.ok) throw new Error(`VRFS answered ${response.status}`);

  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error("The VRFS page is too big.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function get(key, url, parse, keepFor) {
  const old = saved.get(key);
  if (old && old.until > Date.now()) return Promise.resolve(old.data);
  if (waiting.has(key)) return waiting.get(key);
  if (line.length >= MAX_IN_LINE) {
    if (old) return Promise.resolve(old.data);
    return Promise.reject(Object.assign(new Error("Busy"), { busy: true }));
  }

  const job = takeTurn(() => download(url))
    .then((html) => {
      const data = { ...parse(html), updated: Date.now() };
      saved.delete(key);
      saved.set(key, { data, until: Date.now() + keepFor(data) });
      while (saved.size > MAX_SAVED) saved.delete(saved.keys().next().value);
      return data;
    })
    .catch((error) => {
      console.error("Tournaments:", error.message);
      if (!old) throw error;
      old.until = Date.now() + 15 * SECOND; // show the last good copy, try again soon
      return old.data;
    })
    .finally(() => {
      waiting.delete(key);
    });

  waiting.set(key, job);
  return job;
}

function getList(state) {
  const url = `${LIST_URL}?state=${state}&sort_by=${LIST_SORT[state]}`;
  return get(`list:${state}`, url, (html) => ({ state, list: parseList(html) }), () => LIST_KEEP[state]);
}

function getView(id) {
  const url = `${VIEW_URL}?tournament_id=${id}&group_id=1`;
  const read = (html) => {
    const view = parseView(html);
    return { id, ...(view.ended ? trim(view) : view) };
  };
  return get(`view:${id}`, url, read, (data) => (data.ended ? 600 : 30) * SECOND);
}

// For the club search: every finished cup with this word in its name, and one whole cup.
const getFinished = async (word) => parseList(await takeTurn(() => download(`${LIST_URL}?state=finished&sort_by=when_ends&q=${word}`)));
const getWhole = async (id) => parseView(await takeTurn(() => download(`${VIEW_URL}?tournament_id=${id}&group_id=1`)));

// The results page has no region or times, so borrow them from a list we already have.
function findInfo(id) {
  for (const state of Object.keys(LIST_SORT)) {
    const found = saved.get(`list:${state}`)?.data.list.find((item) => item.id === id);
    if (found) return found;
  }
  return null;
}

/* ---------- Routes ---------- */

module.exports = (sendJson) => async function handleTournaments(request, response, url) {
  if (url.pathname !== "/api/tournaments" && url.pathname !== "/api/tournament") return false;

  if (request.method !== "GET") {
    sendJson(response, 405, { error: "Use GET." });
    return true;
  }

  const one = url.pathname === "/api/tournament";
  const value = url.searchParams.get(one ? "id" : "state") || "";

  if (one ? !/^\d{1,8}$/.test(value) : !Object.hasOwn(LIST_SORT, value)) {
    sendJson(response, 400, { error: one ? "That tournament link isn't right." : "Unknown tournament list." });
    return true;
  }

  try {
    const data = await (one ? getView(value) : getList(value));
    if (one && !data.name) {
      sendJson(response, 404, { error: "No tournament found with that number." });
      return true;
    }
    sendJson(response, 200, { ...(one ? trim(data) : data), now: Date.now(), ...(one ? { info: findInfo(value) } : {}) });
  } catch (error) {
    sendJson(response, error.busy ? 503 : 502, {
      error: error.busy
        ? "Lots of people are checking tournaments. Try again in a few seconds."
        : "VRFS tournaments can't be reached right now. Try again in a moment.",
    });
  }
  return true;
};

Object.assign(module.exports, { parseList, parseView, getList, getView, getFinished, getWhole });
