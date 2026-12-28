/* Club page: stats, trophies and the "catch 1st" calculator. */
(() => {
  "use strict";

  const { $, el, load, now, clock, dayName, plural, countdown, regions, score, repeat } = window.Cups;
  const view = $("club-view");
  const status = $("club-status");
  const input = $("club-id");
  const PLACES = ["1st", "2nd", "3rd"];

  const params = new URLSearchParams(location.search);
  const asked = (params.get("id") || "").trim().replace(/^#/, "");
  const date = (time) => new Date(time * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  const one = (value) => (Math.round(value * 10) / 10).toLocaleString([], { maximumFractionDigits: 1 });
  const signed = (value) => (value > 0 ? `+${value}` : String(value));

  function place(number) {
    const tens = number % 100;
    const end = tens > 10 && tens < 14 ? "th" : ["th", "st", "nd", "rd"][number % 10] || "th";
    return `${number.toLocaleString()}${end}`;
  }

  function say(message, isError = false) {
    status.hidden = !message;
    status.classList.toggle("status--error", isError);
    if (status.textContent !== message) status.textContent = message;
  }

  const link = (id, name) => Object.assign(el("a", "", name), { href: `/club?id=${id}` });

  input.value = asked;
  $("club-form").addEventListener("submit", (event) => {
    if (input.value.trim()) return;
    event.preventDefault();
    input.focus();
  });

  if (/^\d+$/.test(asked)) showClub(asked);
  else if (asked) showFound(asked);
  else showTop();

  function table(heads, rows) {
    return el("div", "table-scroll", el("table", "league club-table",
      el("thead", "", el("tr", "", ...heads.map((head) => Object.assign(el("th", "", head), { scope: "col" })))),
      el("tbody", "", ...rows.map((row) => el("tr", "", ...row.map((cell) => el("td", "", cell instanceof Node ? cell : String(cell))))))));
  }

  async function showTop() {
    let mine = "";
    try { mine = localStorage.getItem("vrfs-hub-club") || ""; } catch (_) { /* fine without it */ }
    if (/^\d+$/.test(mine)) input.value = mine;
    say("Loading clubs…");
    try {
      const { top, cups, since } = await load("/api/clubs");
      say("");
      view.replaceChildren(
        el("h2", "club-h", "Most cups won"),
        el("p", "club-p", `From ${cups.toLocaleString()} daily and weekend cups since ${date(since)}.`),
        table(["#", "Club", ...PLACES], top.map((club, index) => [index + 1, link(club.id, club.name), ...club.medals])));
    } catch (error) {
      say(error.message, true);
    }
  }

  async function showFound(words) {
    say("Searching…");
    try {
      const { found } = await load(`/api/clubs?q=${encodeURIComponent(words)}`);
      if (!found.length) {
        say(`No club called "${words}" has played a daily or weekend cup. Try its club ID.`);
        return;
      }
      say("");
      view.replaceChildren(
        el("h2", "club-h", "Which club?"),
        el("p", "club-p", "Different clubs can share a name, so check the ID."),
        table(["", "Club", "ID", "Cups", "Best"], found.map((club) => ["", link(club.id, club.name), club.id, club.cups, place(club.best)])));
    } catch (error) {
      say(error.message, true);
    }
  }

  /* ---------- The calculator ---------- */

  // What it takes for `you` to finish above `them`. Cups rank on points,
  // then goal difference, then goals scored.
  function chase(you, them, left, theirLeft, pace) {
    const extra = pace && them.played ? theirLeft / them.played : 0;
    const points = Math.round(them.points * (1 + extra));
    const difference = Math.round((them.scored - them.conceded) * (1 + extra));
    const yours = you.scored - you.conceded;
    const most = you.points + left * 3;
    return {
      points, difference, most,
      goals: difference + 1 - yours, // one better, so goals scored never matters
      wins: Math.max(0, Math.floor((points - you.points) / 3) + 1),
    };
  }

  function answer(you, them, left, sum, leading) {
    const box = el("div", "chase__answer");
    const big = (number, words) => box.append(el("b", "chase__big", number), el("strong", "", words));
    const line = (words) => box.append(el("p", "", words));
    const against = you.played ? you.conceded / you.played : 0;

    if (!left) {
      if (sum.goals > 0) {
        big(one(Math.ceil((sum.goals / Math.max(1, you.played)) * 10) / 10), "more goals a game");
        line(`No games left. That's how much better you needed to be, ${plural(sum.goals, "goal")} over ${plural(you.played, "game")}, to beat ${them.name} on goal difference.`);
      } else {
        big(signed(1 - sum.goals), "goal difference ahead");
        line(`No games left. Your goal difference is better than ${them.name}'s.`);
      }
    } else if (sum.goals <= 0) {
      big(signed(1 - sum.goals), "goal difference ahead");
      line(`You're already beating ${them.name} on goal difference. ${1 - sum.goals > 1 ? `You can lose ${plural(-sum.goals, "goal")} of it and still be ahead.` : "It's only one goal, so keep scoring."}`);
    } else {
      const margin = Math.ceil((sum.goals / left) * 10) / 10;
      big(one(margin), margin === 1 ? "goal a game, winning margin" : "goals a game, winning margin");
      line(`Win your last ${left === 1 ? "game" : `${left} games`} by ${one(margin)} on average (${plural(sum.goals, "goal")} in total) to beat ${them.name} on goal difference.`);
      if (you.played) line(`You let in ${one(against)} a game, so that means scoring about ${one(margin + against)} a game. Right now you score ${one(you.scored / you.played)}.`);
    }

    // Points come first, so always say where those stand.
    if (sum.most < sum.points) line(left
      ? `But points count first: winning all ${left} gets you to ${sum.most}, and ${them.name} would have ${sum.points}. You'd need them to drop points.`
      : `But points count first: you have ${you.points} and ${them.name} has ${sum.points}.`);
    else if (left && sum.most === sum.points) line(`You need to win ${left === 1 ? "it" : `all ${left}`} to draw level on ${sum.points} points. Then goal difference decides it.`);
    else if (left && !leading) line(sum.wins
      ? `Or pass them on points: ${plural(sum.wins, "win")} from ${plural(left, "game")} puts you ahead of ${sum.points}, whatever the scores.`
      : `You're already ahead on points.`);
    return box;
  }

  const saved = {}; // what was picked, so a live refresh doesn't undo it
  let count = 0;

  function calculator(key, cup) {
    const { you, limit } = cup;
    const targets = [[cup.leading ? "2nd place" : "1st place", cup.first]];
    if (cup.above) targets.push([`${place(cup.above.place)}, just above you`, cup.above]);
    const pick = saved[key] ||= { target: 0, left: null, pace: true };
    if (!targets[pick.target]) pick.target = 0;

    const number = (count += 1);
    const natural = cup.over ? 0 : Math.max(0, limit - you.played);
    const left = el("input");
    Object.assign(left, { type: "number", min: 0, max: limit, inputMode: "numeric", id: `left-${number}`, value: pick.left ?? natural });
    const target = el("select", "", ...targets.map(([label], index) => Object.assign(el("option", "", label), { value: index })));
    target.id = `target-${number}`;
    target.value = pick.target;
    const pace = Object.assign(el("input"), { type: "checkbox", checked: pick.pace });
    const paceLabel = el("label", "hide-free", pace, el("span", "toggle-ui"), "They keep up their pace");
    const field = (id, label, control) => Object.assign(el("label", "section-select-label", el("span", "", label), control), { htmlFor: id });
    const result = el("div", "chase__result");
    result.setAttribute("aria-live", "polite");

    function work() {
      const them = targets[pick.target][1];
      const theirLeft = cup.over ? 0 : Math.max(0, limit - them.played);
      const mine = Math.min(limit, Math.max(0, Math.floor(Number(left.value)) || 0));
      paceLabel.hidden = !theirLeft;
      const sum = chase(you, them, mine, theirLeft, pick.pace);
      const later = pick.pace && theirLeft > 0;
      const compare = el("table", "versus", el("tbody", "",
        el("tr", "", el("td", "", ""), el("th", "", "You"), el("th", "", them.name)),
        ...[
          ["Place", place(you.place), place(them.place)],
          ["Points", you.points, them.points],
          ["Goal difference", signed(you.scored - you.conceded), signed(them.scored - them.conceded)],
          ["Goals a game", one(you.scored / (you.played || 1)), one(them.scored / (them.played || 1))],
          ["Let in a game", one(you.conceded / (you.played || 1)), one(them.conceded / (them.played || 1))],
          ["Games played", `${you.played} of ${limit}`, `${them.played} of ${limit}`],
          ...(later ? [["Heading for", "", `${sum.points} pts, ${signed(sum.difference)}`]] : []),
        ].map(([label, a, b]) => el("tr", "", Object.assign(el("th", "", label), { scope: "row" }), el("td", "", String(a)), el("td", "", String(b))))));
      result.replaceChildren(answer(you, them, mine, sum, cup.leading), compare);
    }

    left.oninput = () => { pick.left = left.value; work(); };
    target.onchange = () => { pick.target = Number(target.value); work(); };
    pace.onchange = () => { pick.pace = pace.checked; work(); };
    work();

    const controls = el("div", "cup-filters chase__controls");
    if (targets.length > 1) controls.append(field(target.id, "Catch", target));
    if (!cup.over) controls.append(field(left.id, "Games you have left", left), paceLabel);
    return el("div", "chase", controls, result);
  }

  /* ---------- One club ---------- */

  function showClub(id) {
    let data = null;
    let drawn = "";

    const cupLink = (cup) => Object.assign(el("a", "", cup.name), { href: `/tournaments?id=${cup.id}` });

    function trophy(kind) {
      const box = el("span", `trophy trophy--${kind}`);
      box.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M13 5h22v5h8c0 10-4 15-11 16-1 3-3 5-5 6v5h7v6H14v-6h7v-5c-2-1-4-3-5-6C9 25 5 20 5 10h8Zm0 9H9c.5 3 2 5.500 4.500 6.600A28 28 0 0 1 13 14Zm22 0c0 2.500-.1 4.700-.5 6.600C37 19.500 38.500 17 39 14Z"/></svg>';
      return box;
    }

    function drawLive(cup) {
      const leading = cup.you.place === 1;
      const parts = [
        el("h2", "club-h", leading ? "You're 1st" : `${place(cup.you.place)} right now`),
        el("p", "club-p", el("i", "live-dot"), cupLink(cup.info), `, ${regions[cup.info.region] || cup.info.region}. ${plural(cup.clubs, "club")} playing, `, countdown(cup.info.ends * 1000, "ending now", "ends in "), "."),
      ];
      if (cup.playing) parts.push(score(cup.playing.blue, cup.playing.red, cup.playing.score,
        el("small", "", countdown(cup.updated + cup.playing.left * 1000, "Finishing", "Playing now, time left ")), true));
      if (cup.first) parts.push(calculator(cup.info.id, { ...cup, leading }));
      if (cup.games.length) {
        parts.push(el("h3", "club-h3", "Latest games"), ...cup.games.map((game) => score(game.blue.name, game.red.name, game.score,
          game.time ? el("small", "", `${dayName(game.time)}, ${clock(game.time)}`) : null)));
      }
      return el("section", "club-part", ...parts);
    }

    function drawLast(cup) {
      const won = cup.place === 1;
      const you = { name: data.name, place: cup.place, played: cup.played, points: cup.points, scored: cup.scored, conceded: cup.conceded };
      const parts = [
        el("h2", "club-h", won ? "You won your last cup" : "Last cup against 1st"),
        el("p", "club-p", cupLink(cup), `, ${regions[cup.region] || cup.region}, ${date(cup.ends)}. You finished ${place(cup.place)} of ${cup.clubs.toLocaleString()}.`),
      ];
      if (!won) parts.push(calculator(`last-${cup.id}`, { you, first: { ...cup.first, place: 1 }, limit: cup.limit, over: true }));
      return el("section", "club-part", ...parts);
    }

    function draw() {
      const { totals: all, medals } = data;
      document.title = `${data.name} · VRFS Hub`;
      $("club-title").textContent = data.name;
      $("club-intro").textContent = `Club ID ${data.id}`;
      $("club-medals").replaceChildren(...medals.map((number, index) => el("div", "", trophy(index + 1), el("b", "", String(number)), el("span", "", PLACES[index]))));
      $("club-medals").hidden = !all.cups;

      say(data.liveFailed ? "Live cups can't be loaded right now, so this only shows finished ones." : "");
      const parts = data.live.map(drawLive);
      if (!data.live.length && data.recent.length && data.recent[0].first) parts.push(drawLast(data.recent[0]));

      if (all.cups) {
        const rate = Math.round((all.won / Math.max(1, all.played)) * 100);
        const facts = [
          [all.cups, "cups played"], [place(all.best), "best finish"], [all.played, "games"], [`${rate}%`, "games won"],
          [`${all.won.toLocaleString()} / ${all.drawn.toLocaleString()} / ${all.lost.toLocaleString()}`, "won, drawn, lost"], [signed(all.scored - all.conceded), "goal difference"],
          [one(all.scored / Math.max(1, all.played)), "goals a game"], [one(all.conceded / Math.max(1, all.played)), "let in a game"],
        ];
        parts.push(el("section", "club-part", el("h2", "club-h", "All cups"),
          el("dl", "facts", ...facts.map(([value, label]) => el("div", "", el("dt", "", label), el("dd", "", typeof value === "number" ? value.toLocaleString() : value))))));

        const list = el("ul", "trophies", ...data.trophies.map((cup) => el("li", "", trophy(cup.place),
          el("span", "", el("strong", "", PLACES[cup.place - 1]), " ", cupLink(cup), el("small", "", `${regions[cup.region] || cup.region}, ${date(cup.ends)}, ${plural(cup.clubs, "club")}`)))));
        const total = medals.reduce((sum, value) => sum + value, 0);
        parts.push(el("section", "club-part", el("h2", "club-h", "Trophies"),
          total ? list : el("p", "club-p", "No top 3 finishes yet."),
          total > data.trophies.length ? el("p", "cup-note", `Showing the latest ${data.trophies.length} of ${total}.`) : null));

        parts.push(el("section", "club-part", el("h2", "club-h", "Recent cups"),
          table(["Place", "Cup", "P", "GD", "Pts", "Behind 1st"], data.recent.map((cup) => [place(cup.place), el("span", "", cupLink(cup), el("small", "", date(cup.ends))), cup.played, signed(cup.scored - cup.conceded), cup.points,
            cup.place === 1 ? "Won it" : cup.first.points > cup.points ? `${cup.first.points - cup.points} pts` : `${cup.first.scored - cup.first.conceded - cup.scored + cup.conceded} GD`]))));
      }
      parts.push(el("p", "cup-note", `Counts daily and weekend cups that finished since ${date(data.since)}. Hourly knockouts aren't counted, because VRFS doesn't show club IDs for them.${data.updating ? " Still adding the newest cups." : ""}`));
      view.replaceChildren(...parts);
    }

    async function refresh() {
      if (data && !data.live.length && !data.updating) return;
      // Don't redraw while someone is using the calculator.
      if (view.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName)) return;
      try {
        const next = await load(`/api/club?id=${id}`);
        if (!data) try { localStorage.setItem("vrfs-hub-club", id); } catch (_) { /* fine without it */ }
        data = next;
        const fresh = JSON.stringify([data.totals, data.recent, data.live.map((cup) => ({ ...cup, updated: 0 })), data.updating]);
        if (fresh === drawn) return;
        view.classList.toggle("is-steady", Boolean(drawn));
        drawn = fresh;
        draw();
      } catch (error) {
        if (!data) say(error.message, true);
      }
    }

    say("Loading club…");
    refresh();
    repeat(30, refresh);
  }
})();
