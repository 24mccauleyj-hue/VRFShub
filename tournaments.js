/* Tournaments page, plus the "next up" list on the home page. */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const REGIONS = { EU: "Europe", US: "US", AU: "Australia" };
  let skew = 0; // server clock minus this device's clock

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter((child) => child != null));
    return node;
  }

  async function load(url) {
    let response;
    try {
      response = await fetch(url);
    } catch (_) {
      throw new Error("Can't connect. Check your internet and try again.");
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Something went wrong. Try again in a moment.");
    skew = data.now - Date.now();
    return data;
  }

  const now = () => Date.now() + skew;
  const clock = (time) => new Date(time * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dayKey = (ms) => new Date(ms).toDateString();
  const plural = (count, word) => `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

  function dayName(time) {
    const key = dayKey(time * 1000);
    const near = [[0, "Today"], [1, "Tomorrow"], [-1, "Yesterday"]].find(([shift]) => {
      const day = new Date(now());
      day.setDate(day.getDate() + shift);
      return dayKey(day.getTime()) === key;
    });
    return near ? near[1] : new Date(time * 1000).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  }

  function duration(ms) {
    const total = Math.max(0, Math.round(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const pad = (value) => String(value).padStart(2, "0");
    if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
    return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
  }

  /* Anything with data-until counts down by itself */
  function countdown(until, done, before = "") {
    const node = el("span");
    node.dataset.until = until;
    node.dataset.done = done;
    node.dataset.before = before;
    tick(node);
    return node;
  }
  function tick(node) {
    const left = Number(node.dataset.until) - now();
    node.textContent = left > 0 ? node.dataset.before + duration(left) : node.dataset.done;
  }
  setInterval(() => document.querySelectorAll("[data-until]").forEach(tick), 1000);

  function cupRow(cup, state) {
    const when = el("span", "cup__when");
    if (state === "upcoming") when.append(countdown(cup.starts * 1000, "Kicking off", "in "));
    else if (state === "ongoing") when.append(el("i", "live-dot"), countdown(cup.ends * 1000, "Ending", "ends in "));
    else when.append("See results");

    const row = el("a", "cup",
      el("span", "cup__time", clock(cup.starts)),
      el("span", "", el("span", "cup__name", cup.name),
        el("small", "", [REGIONS[cup.region] || cup.region, cup.seconds ? `${Math.round(cup.seconds / 60)} minute games` : ""].filter(Boolean).join(", "))),
      el("span", "cup__teams", plural(cup.teams, "team")),
      when);
    row.href = `/tournaments?id=${cup.id}`;
    return row;
  }

  const score = (blue, red, goals, note, live) => el("div", `score${live ? " score--live" : ""}`,
    el("span", "", blue), el("b", "", `${goals[0]} - ${goals[1]}`), el("span", "", red), note);

  /* Look for news every so often, only while the page is being looked at */
  function repeat(seconds, job) {
    let last = Date.now();
    const run = () => {
      if (document.hidden || Date.now() - last < seconds * 1000) return;
      last = Date.now();
      job();
    };
    setInterval(run, 5000);
    document.addEventListener("visibilitychange", run);
  }

  window.Cups = { $, el, load, now, clock, dayName, plural, countdown, regions: REGIONS, score, repeat }; // for club.js

  /* ---------- Home page ---------- */

  const home = $("next-up");
  if (home) {
    const show = () => load("/api/tournaments?state=upcoming").then(({ list }) => {
      const next = list.filter((cup) => cup.starts * 1000 > now()).slice(0, 4);
      home.replaceChildren(...next.map((cup) => cupRow(cup, "upcoming")));
      home.hidden = !next.length;
    }).catch(() => { /* the button still works without the list */ });

    if ("IntersectionObserver" in window) {
      new IntersectionObserver((entries, observer) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        show();
      }, { rootMargin: "600px" }).observe(home.parentElement);
    } else show();
  }

  const view = $("cup-view");
  if (!view) return;

  const status = $("cup-status");
  const tabs = $("cup-tabs");
  const clockBox = $("cup-clock");

  function say(message, isError = false) {
    status.hidden = !message;
    status.classList.toggle("status--error", isError);
    if (status.textContent !== message) status.textContent = message;
  }

  function drawTabs(options, current, choose) {
    const wanted = JSON.stringify(options);
    if (tabs.dataset.now !== wanted) {
      tabs.dataset.now = wanted;
      tabs.replaceChildren(...options.map(([key, label]) => {
        const button = el("button", "locker-tab", label);
        button.type = "button";
        button.dataset.key = key;
        button.onclick = () => choose(key);
        return button;
      }));
    }
    for (const button of tabs.children) {
      const on = button.dataset.key === current;
      button.classList.toggle("locker-tab--active", on);
      button.setAttribute("aria-pressed", String(on));
    }
  }

  const id = new URLSearchParams(location.search).get("id");
  if (id) showOne(id);
  else showList();

  /* ---------- The list ---------- */

  function showList() {
    const TABS = [["ongoing", "Live now"], ["upcoming", "Coming up"], ["finished", "Finished"]];
    const EMPTY = { ongoing: "Nothing is being played right now.", upcoming: "Nothing is scheduled right now.", finished: "No finished tournaments to show." };
    const region = $("cup-region");
    const size = $("cup-size");
    const lists = {};
    const remember = (key, value) => { try { sessionStorage.setItem(`cup-${key}`, value); } catch (_) { /* fine without it */ } };
    const recall = (key) => { try { return sessionStorage.getItem(`cup-${key}`) || ""; } catch (_) { return ""; } };

    let state = TABS.some(([key]) => key === recall("state")) ? recall("state") : "upcoming";
    let limit = 40;
    region.value = recall("region");
    size.value = recall("size");
    if (region.selectedIndex < 0) region.value = "";
    if (size.selectedIndex < 0) size.value = "";
    $("cup-filters").hidden = false;
    $("cup-club").hidden = false;

    const matching = (list) => list.filter((cup) => (!region.value || cup.region === region.value) && (!size.value || cup.name.includes(size.value)));

    function drawClock() {
      const next = lists.upcoming && matching(lists.upcoming).find((cup) => cup.starts * 1000 > now());
      clockBox.hidden = !next;
      if (!next || clockBox.dataset.id === next.id) return;
      clockBox.dataset.id = next.id;
      clockBox.replaceChildren(el("span", "", "Next kick-off in"), el("b", "", countdown(next.starts * 1000, "Now")),
        el("span", "", `${next.name}, ${REGIONS[next.region] || next.region}`));
    }

    function draw(animate) {
      drawTabs(TABS, state, (key) => {
        state = key;
        limit = 40;
        remember("state", key);
        draw(true);
        refresh();
      });
      drawClock();

      const all = lists[state];
      if (!all) {
        view.replaceChildren();
        say("Loading tournaments…");
        return;
      }

      const list = matching(all);
      if (state !== "upcoming") list.sort((one, two) => two.starts - one.starts);
      say(list.length ? "" : all.length ? "No tournaments match those filters." : EMPTY[state]);

      const box = el("div", animate ? "cup-list" : "");
      let day = "";
      for (const cup of list.slice(0, limit)) {
        const name = dayName(cup.starts);
        if (name !== day) box.append(el("h2", "cup-day", name));
        day = name;
        box.append(cupRow(cup, state));
      }
      if (list.length > limit) {
        const more = el("button", "btn cup-more", "Show more");
        more.type = "button";
        more.onclick = () => {
          const from = box.querySelectorAll(".cup").length;
          limit += 40;
          draw();
          view.querySelectorAll(".cup")[from]?.focus({ preventScroll: true });
        };
        box.append(more);
      }

      // Keep keyboard users where they were when the list refreshes.
      const focused = view.contains(document.activeElement) ? document.activeElement.getAttribute("href") : null;
      view.replaceChildren(box);
      if (focused) view.querySelector(`a[href="${focused}"]`)?.focus({ preventScroll: true });
    }

    async function get(key) {
      const first = !lists[key];
      try {
        lists[key] = (await load(`/api/tournaments?state=${key}`)).list;
        if (key === state) draw(first);
        else drawClock();
      } catch (error) {
        if (key === state && first) say(error.message, true);
      }
    }
    const refresh = () => {
      get(state);
      if (state !== "upcoming") get("upcoming"); // for the clock
    };

    for (const select of [region, size]) {
      select.onchange = () => {
        remember("region", region.value);
        remember("size", size.value);
        limit = 40;
        draw(true);
      };
    }

    draw();
    refresh();
    repeat(60, refresh);
  }

  /* ---------- One tournament ---------- */

  function showOne(id) {
    let data = null;
    let tab = "";
    let drawn = "";
    $("cup-back").hidden = false;
    $("cup-title").textContent = "Tournament";
    $("cup-intro").textContent = "";
    document.querySelector(".hub-nav [aria-current]")?.setAttribute("aria-current", "true");
    if (/^\d+$/.test(id)) $("cup-source").href = `https://api.vrfs.gg/webhooks/v1/tournaments_standings_pub_table_2.php?tournament_id=${id}&group_id=1`;

    const names = { bracket: "Bracket", table: "Standings", live: "Live games", matches: "Results" };

    function winner() {
      if (!data.ended) return "";
      const final = data.stages.find((stage) => stage.name === "Final");
      if (final) return final.matches[0]?.teams.find((side) => side.won)?.name || "";
      return data.table[0]?.name || "";
    }

    function drawTop() {
      const { info } = data;
      $("cup-title").textContent = data.name;
      document.title = `${data.name} · VRFS Hub`;
      const started = info && info.starts * 1000 <= now();
      $("cup-intro").textContent = [
        info && `${dayName(info.starts)} at ${clock(info.starts)}`,
        info && (REGIONS[info.region] || info.region),
        info && plural(info.teams, "team"),
      ].filter(Boolean).join(", ");

      const champion = winner();
      let label = "";
      let big = null;
      if (champion) {
        label = "Winner";
        big = el("b", "is-text", champion);
      } else if (info && !data.ended) {
        label = started ? "Ends in" : "Kicks off in";
        big = el("b", "", countdown((started ? info.ends : info.starts) * 1000, "Now"));
      }
      clockBox.hidden = !big;
      if (big && clockBox.dataset.id !== label) {
        clockBox.dataset.id = label;
        clockBox.replaceChildren(el("span", "", label), big);
      }
    }

    function liveGame(teams) {
      return data.live.find((game) => teams.length === 2 && [game.blue, game.red].sort().join("\n") === teams.map((side) => side.name).sort().join("\n"));
    }

    function drawBracket() {
      const box = el("div", "bracket");
      box.tabIndex = 0;
      box.setAttribute("role", "region");
      box.setAttribute("aria-label", "Bracket, scrolls sideways");
      for (const stage of [...data.stages].reverse()) {
        const games = el("div", "bracket__games");
        for (const match of stage.matches) {
          const on = match.status === "in_progress";
          const game = on && liveGame(match.teams);
          const tie = el("div", `tie${on ? " tie--on" : ""}`);
          if (on) tie.append(el("div", "tie__state", el("i", "live-dot"), "Playing now"));
          for (const side of match.teams) {
            const known = side.name && side.name !== "(TBD)";
            const score = game ? game.score[game.blue === side.name ? 0 : 1] : side.score;
            const line = el("div", `tie__side${side.won ? " is-won" : ""}`, el("span", "", known ? side.name : "To be decided"), el("b", "", String(score)));
            if (known) {
              line.dataset.team = side.name;
              line.title = side.name;
            }
            tie.append(line);
          }
          games.append(tie);
        }
        box.append(el("section", "bracket__stage", el("h2", "", stage.name), games));
      }
      // Point at (or tap) a team to follow its run
      const follow = (event) => {
        const team = event.target.closest?.("[data-team]")?.dataset.team;
        box.querySelectorAll("[data-team]").forEach((line) => line.classList.toggle("is-same", line.dataset.team === team));
      };
      box.addEventListener("pointerover", follow);
      box.addEventListener("click", follow);
      box.addEventListener("pointerleave", (event) => { if (event.pointerType === "mouse") follow({ target: box }); });
      return box;
    }

    function drawTable() {
      const heads = [["#", "Place"], ["Team"], ["P", "Played"], ["W", "Won"], ["D", "Drawn"], ["L", "Lost"], ["GD", "Goal difference"], ["Pts", "Points"], ["Form", "Recent games"]];
      const head = el("tr", "", ...heads.map(([short, long]) => {
        const cell = el("th", "", short);
        cell.scope = "col";
        if (long) cell.title = long;
        return cell;
      }));
      const rows = data.table.map((row) => {
        const name = el("td", "", row.name);
        name.title = row.name;
        return el("tr", "", el("td", "", String(row.place)), name,
          ...[row.played, row.won, row.drawn, row.lost, row.difference > 0 ? `+${row.difference}` : row.difference].map((value) => el("td", "", String(value))),
          el("td", "is-points", String(row.points)),
          el("td", "", el("span", "form", ...[...row.form].map((letter) => el("i", letter, letter)))));
      });
      const box = el("div", "", el("div", "table-scroll", el("table", "league", el("thead", "", head), el("tbody", "", ...rows))));
      if (data.teams > rows.length) box.append(el("p", "cup-note", `Showing the top ${rows.length} of ${plural(data.teams, "team")}.`));
      return box;
    }

    function drawLive() {
      return el("div", "scores", ...data.live.map((game) => {
        const note = el("small", "", game.left === null ? "Not started" : countdown(data.updated + game.left * 1000, "Finishing", "Time left "));
        if (game.code) note.append(` · Spectator code ${game.code}`);
        return score(game.blue, game.red, game.score, note, game.left !== null);
      }));
    }

    function drawMatches() {
      const box = el("div", "scores", ...data.matches.map((match) => score(match.blue.name, match.red.name, match.score,
        match.time ? el("small", "", `${dayName(match.time)}, ${clock(match.time)}`) : null)));
      if (data.played > data.matches.length) box.append(el("p", "cup-note", `Showing the latest ${data.matches.length} of ${plural(data.played, "game")}.`));
      return box;
    }

    function draw() {
      drawTop();
      const has = { live: data.live.length, bracket: data.stages.length, table: data.table.length, matches: data.matches.length };
      const options = Object.keys(has).filter((key) => has[key]).map((key) => [key, names[key]]);
      if (!has[tab]) tab = has.bracket ? "bracket" : options[0]?.[0] || "";
      drawTabs(options, tab, (key) => {
        tab = key;
        draw();
      });

      if (!tab) {
        view.replaceChildren();
        drawn = "";
        say(data.ended ? "VRFS has no results for this tournament." : "No games yet. Scores and the bracket show up here once it kicks off.");
        return;
      }
      say("");

      // Only redraw when something changed, and stay at the same spot in the bracket.
      const fresh = tab + JSON.stringify([data.live, data[{ bracket: "stages" }[tab] || tab]]);
      if (fresh === drawn) return;
      const same = drawn.startsWith(tab);
      const left = same ? view.querySelector(".bracket, .table-scroll")?.scrollLeft : 0;
      drawn = fresh;
      const content = { bracket: drawBracket, table: drawTable, live: drawLive, matches: drawMatches }[tab]();
      if (same) content.style.animation = "none";
      view.replaceChildren(content);
      if (left) view.querySelector(".bracket, .table-scroll").scrollLeft = left;
    }

    async function refresh() {
      if (data?.ended) return;
      try {
        data = await load(`/api/tournament?id=${encodeURIComponent(id)}`);
        draw();
      } catch (error) {
        if (!data) say(error.message, true);
      }
    }

    say("Loading results…");
    refresh();
    repeat(30, refresh);
  }
})();
