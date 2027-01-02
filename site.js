(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const BADGES = { verified: "Verified", owner: "Owner", coowner: "Co-owner", bod: "BOD", developer: "Developer", silvercc: "Silver CC", goldcc: "Gold CC", platinumcc: "Platinum CC", uvl: "UVL", fvl: "FVL", vxl: "VXL", ch: "CH", statzone: "ZONE", fkl: "FKL", vrhl: "VRHL" };
  const VIEWS = { silvercc: "5K", goldcc: "10K", platinumcc: "15K" }, BACKS = { ...VIEWS, uvl: "POC", fvl: "POC", vxl: "POC", ch: "POC", statzone: "POC", fkl: "POC", vrhl: "POC" }; // badges for TikTok views: the number is on the back
  let me = null, data = null, tab = "", picked = null, editing = null, busy = false;

  function make(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function picture(src, alt) { const i = make("img"); i.src = src; i.alt = alt; return i; }
  function note(id, kind, text) { $(id).className = "note " + kind; $(id).textContent = text; }
  const plain = (t) => t.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const isId = (t) => /^[A-HJ-NP-Z]\d{6}$/.test(plain(t));

  async function call(route, body) {
    try {
      const r = await fetch(route, { method: body ? "POST" : "GET", credentials: "same-origin", headers: { "X-Requested-With": "vrfs-hub", ...(body && { "Content-Type": "application/json" }) }, body: body && JSON.stringify(body) });
      const a = await r.json();
      if (r.status === 401 && route !== "/api/login") { me = null; draw(); note("login-note", "", "You were logged out. Log in again."); }
      return a;
    } catch (_) { return { ok: false, error: "No connection. Try again." }; }
  }
  async function once(work) { if (busy) return; busy = true; try { await work(); } finally { busy = false; } }

  /* ---------- Orders ---------- */
  const when = (t) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  function table(list, owner, none) {
    if (!list.length) return make("p", "empty", none);
    const t = make("table"), head = make("tr"), body = make("tbody"), heads = [...(owner ? ["League", "Sent by"] : []), "Item", "Player", "Why", "Sent", "Status", ...(owner ? [""] : [])];
    heads.forEach((h) => head.append(make("th", "", h)));
    for (const o of list) {
      const row = make("tr"), cell = (name, x, cls) => { const d = make("td", cls); d.dataset.t = name; d.append(x); row.append(d); };
      if (owner) { cell("League", o.league); cell("Sent by", o.by); }
      cell("Item", o.itemName); cell("Player", o.player, "id");
      cell("Why", reason(o, "Open message"));
      cell("Sent", when(o.at));
      cell("Status", stateOf(o) === "accepted" ? "Accepted, waiting for their game" : o.cancelled ? "Cancelled" : LABEL[stateOf(o)], { locker: "got", taken: "gone", declined: "no", pending: "wait" }[stateOf(o)] || "");
      if (owner) {
        const b = make("button", "plain", "Take back"); b.type = "button"; b.hidden = Boolean(o.taken) || o.status !== "accepted";
        b.onclick = () => { if (confirm(`Take ${o.itemName} away from ${o.player}?`)) once(async () => { const r = await call("/api/owner/take", { number: o.number }); if (!r.ok) alert(r.error); await load(); }); };
        cell("", b);
      }
      body.append(row);
    }
    const th = make("thead"); th.append(head); t.append(th, body); return t;
  }
  function drawOrders() {
    drawToAnswer();
    const w = $("find").value.trim().toLowerCase(), list = data.orders.filter((o) => !w || [o.player, plain(o.player), o.itemName, o.league, o.by].some((x) => x.toLowerCase().includes(w)));
    $("count").textContent = data.orders.length === 1 ? "1 order" : data.orders.length + " orders";
    $("all-orders").replaceChildren(table(list, true, w ? "No order matches that." : "Nothing has been sent yet. Every item a league sends comes here first, and you accept or decline it."));
  }

  /* Only a real Discord message link can be clicked. Anything else they typed is shown as plain text. */
  function reason(o, text) {
    if (!/^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(?:\d{15,22}|@me)\/\d{15,22}\/\d{15,22}\/?$/.test(o.link)) return make("span", "why", o.link);
    const a = make("a", "", text); a.href = o.link; a.target = "_blank"; a.rel = "noopener noreferrer"; return a;
  }

  /* ---------- Badges ---------- */
  const person = () => data.people.find((p) => plain(p.id) === plain($("badge-id").value));
  function badge(k, alt) {
    const front = picture(`/assets/badges/${k}.png`, alt); if (!BACKS[k]) return front;
    const box = make("span", "flip"), plate = make("span", "plate"); plate.append(front, picture(`/assets/badges/${k}_back.png`, ""), make("i"), make("i")); plate.classList.add(k); box.append(plate); return box;
  }
  function drawBadges() {
    const now = person(), ready = isId($("badge-id").value);
    $("picks").replaceChildren(...Object.keys(BADGES).filter((k) => k !== "statzone" || now && now.badges.includes(k) || $("badge-id").value.toUpperCase().replace(/[^A-Z0-9]/g, "") === "T072954").map((k) => {
      const b = make("button", "pick"), on = Boolean(now && now.badges.includes(k)); b.type = "button"; b.disabled = !ready; b.setAttribute("aria-pressed", String(on));
      b.append(badge(k, ""), make("span", "", BADGES[k])); if (VIEWS[k]) b.append(make("small", "", `${VIEWS[k]} TikTok views`)); else if (BACKS[k]) b.append(make("small", "", `${BACKS[k]} from behind`));
      b.onclick = () => once(async () => {
        const r = await call("/api/owner/badge", { id: $("badge-id").value, badge: k, on: !on, name: $("badge-name").value });
        if (!r.ok) return note("badge-note", "bad", r.error);
        data.people = data.people.filter((p) => p.id !== r.id); if (r.badges.length) data.people.unshift(r);
        note("badge-note", "good", `${r.name || r.id} ${on ? "no longer has" : "now has"} the ${BADGES[k]} badge.`); drawBadges();
      });
      return b;
    }));
    const rows = data.people.map((p) => {
      const li = make("li"), who = make("button", "who"), has = make("span", "has"); who.type = "button"; who.append(make("strong", "", p.name || "No name"), make("small", "id", p.id));
      who.onclick = () => { $("badge-id").value = p.id; $("badge-name").value = p.name; note("badge-note", "", ""); drawBadges(); $("badge-id").focus(); };
      p.badges.forEach((k) => BADGES[k] && has.append(badge(k, BADGES[k]))); li.append(who, has); return li;
    });
    $("people").replaceChildren(...(rows.length ? rows : [make("li", "empty", "No player has a badge yet.")]));
  }

  /* ---------- Leagues ---------- */
  function edit(l) {
    editing = l ? l.key : null; $("league-title").textContent = l ? l.league + " login" : "New league"; $("l-league").value = l ? l.league : ""; $("l-manager").value = l ? l.manager : ""; $("l-user").value = l ? l.user : ""; $("l-pass").value = "";
    $("l-hint").textContent = l && l.on ? "Leave the password empty to keep the one they have." : "At least 8 characters."; note("league-note", "", "");
  }
  function drawLeagues() {
    $("support-state").textContent = data.support ? "Support can log in on the help desk and answer tickets." : "Nobody can log in as support yet. Set a password first."; $("support-off").hidden = !data.support;
    $("league-list").replaceChildren(...data.leagues.map((l) => {
      const li = make("li"), who = make("button", "who"); who.type = "button"; who.append(make("strong", "", l.league), make("small", "", `${l.manager || "Nobody runs it yet"}, ${l.on ? "logs in as " + l.user : "no login yet"}, ${l.items === 1 ? "1 item" : l.items + " items"}`)); who.onclick = () => { edit(l); $("l-user").focus(); }; li.append(who);
      if (l.on) { const off = make("button", "plain", "Turn off login"); off.type = "button"; off.onclick = () => { if (confirm(`${l.manager} can't log in any more until you set a new password. Turn it off?`)) once(async () => { await call("/api/owner/league/stop", { key: l.key }); await load(); edit(data.leagues.find((x) => x.key === l.key)); }); }; li.append(off); }
      return li;
    }));
  }

  /* ---------- A league's own page ---------- */
  const CRESTS = { fvl: "/assets/leagues/fvl-badge.webp", uvl: "/assets/leagues/uvl-badge.webp", ksl: "/assets/leagues/ksl-badge.webp", vxl: "/assets/leagues/vxl-badge.webp", ch: "/assets/leagues/ch-badge.webp", vrhl: "/assets/leagues/vrhl-badge.webp", statzone: "/assets/leagues/statzone-badge.webp", fkl: "/assets/leagues/fkl-badge.webp" };
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  /* The item on the stage: 24 pictures of a full turn on one sheet. Drag it and it keeps rolling for a moment. */
  const show = (() => {
    const c = $("spin"), g = c.getContext("2d"), N = 24, sheets = new Map();
    let id = null, turn = 0, speed = 0, from = null, grab = null, drop = 0, leave = 0, last = 0, moving = false;
    function get(k) { let s = sheets.get(k); if (!s) { s = { spin: new Image(), still: new Image() }; for (const i of [s.spin, s.still]) i.onload = wake; s.still.src = `/assets/items/${k}.png`; s.spin.src = `/assets/spin/${k}.webp?v=3`; sheets.set(k, s); } return s; }
    const ready = (i) => i.complete && i.naturalWidth > 0;
    function paint() {
      g.clearRect(0, 0, c.width, c.height); if (!id) return;
      const s = get(id), inn = 1 - (1 - drop) ** 3, y = (1 - inn) * -70 - leave * leave * c.height * 1.1, k = .94 + .06 * inn - .25 * leave, w = c.width * k, x = (c.width - w) / 2;
      g.globalAlpha = Math.min(1, drop * 2.5) * (1 - leave * .6);
      if (ready(s.spin)) { const f = ((Math.round(turn) % N) + N) % N, q = s.spin.naturalWidth / 6; g.drawImage(s.spin, f % 6 * q, Math.floor(f / 6) * q, q, q, x, x + y, w, w); }
      else if (ready(s.still)) g.drawImage(s.still, x, x + y, w, w);
      g.globalAlpha = 1;
    }
    function step(now) {
      const t = Math.min(.05, (now - last) / 1000); last = now; let more = false;
      if (drop < 1) { drop = Math.min(1, drop + t / .45); more = true; }
      if (from !== null) { from = Math.min(1, from + t / 1.3); turn = -N * (1 - from) ** 3; more = true; if (from === 1) { from = null; turn = 0; } }
      else if (!grab && Math.abs(speed) > .4) { turn += speed * t; speed *= Math.exp(-3.2 * t); more = true; }
      if (leave) { leave += t / .5; more = true; if (leave >= 1) { leave = 0; drop = 0; } }
      paint(); moving = more; if (more) requestAnimationFrame(step);
    }
    function wake() { if (moving) return; moving = true; last = performance.now(); requestAnimationFrame(step); }
    c.onpointerdown = (e) => { grab = { x: e.clientX, turn, at: e.timeStamp }; from = null; speed = 0; c.setPointerCapture(e.pointerId); };
    c.onpointermove = (e) => { if (!grab) return; const was = turn; turn = grab.turn + (e.clientX - grab.x) / c.clientWidth * N * .9; const t = Math.max(8, e.timeStamp - grab.at) / 1000; grab.at = e.timeStamp; speed = speed * .6 + (turn - was) / t * .4; wake(); };
    c.onpointerup = c.onpointercancel = () => { grab = null; if (calm.matches) speed = 0; wake(); };
    return {
      put(k) { if (k === id) return; id = k; get(k); speed = 0; if (calm.matches) { drop = 1; turn = 0; } else { drop = 0; from = 0; } wake(); },
      fly() { if (!calm.matches) { leave = .01; wake(); } },
      near(list) { list.forEach(get); },
    };
  })();

  /* A league sees its own page. The owner and Luke have the FKL page as a tab too: the same page with other items. */
  const extra = () => tab === "fkl";
  const dash = () => (extra() && data.dash ? data.dash : me.role === "owner" ? { items: [], orders: [] } : data);
  const hint = () => note("send-note", "", dash().instant ? "It goes straight to their locker." : "The owner accepts it first. Then it goes to their locker.");
  let railWas = "", seen = null;
  function pick(id) { picked = id; closeRename(); note("rename-note", "", ""); drawLeague(); }
  function closeRename() { $("rename").hidden = true; $("title").hidden = false; }
  function drawLeague() {
    if (!dash().items.some((x) => x.id === picked)) picked = dash().items.length ? dash().items[0].id : null;
    const item = dash().items.find((x) => x.id === picked); $("no-items").hidden = Boolean(item); $("no-items").textContent = dash().inGame ? `${dash().league || me.league} items are only given out in the game, on the LUKE GIFTS page of the menu.` : `${dash().league || me.league} has no items yet. Go to Request an item and send your first design.`; $("stage").hidden = $("rail").hidden = !item;
    if (item) {
      $("item-name").textContent = item.name; $("item-text").textContent = item.text || ""; $("spin").setAttribute("aria-label", item.name); show.put(item.id);
      const now = JSON.stringify([picked, dash().items]);
      if (now !== railWas) {
        const at = document.activeElement && document.activeElement.dataset.item; railWas = now;
        $("rail").replaceChildren(...dash().items.map((x) => { const b = make("button", "tile"); b.type = "button"; b.dataset.item = x.id; b.setAttribute("aria-pressed", String(x.id === picked)); b.append(picture(`/assets/items/${x.id}.png`, ""), make("span", "", x.name)); b.onclick = () => pick(x.id); return b; }));
        if (at) { const b = $("rail").querySelector(`[data-item="${CSS.escape(at)}"]`); if (b) b.focus({ preventScroll: true }); }
      }
      setTimeout(() => data && dash() && dash().items && show.near(dash().items.map((x) => x.id)), 1500);
    }
    drawSent();
  }
  const LABEL = { pending: "Pending", accepted: "Accepted", locker: "In their locker", declined: "Declined", taken: "Taken back" };
  const stateOf = (o) => (o.taken ? "taken" : o.status === "accepted" ? (o.got ? "locker" : "accepted") : o.status);
  function drawSent() {
    const list = dash().orders, count = (...k) => list.filter((o) => k.includes(stateOf(o))).length;
    $("tally").textContent = list.length ? `${count("pending")} pending, ${count("accepted", "locker")} accepted` : "";
    $("sent").replaceChildren(...(list.length ? list.map((o) => {
      const k = stateOf(o), li = make("li", "parcel " + k), info = make("div", "parcel-what"), a = reason(o, "Discord message"), way = make("ol", "way"), old = seen && seen.get(o.number);
      info.append(make("strong", "", o.itemName), make("span", "id", o.player), a); if (seen && old !== k) li.classList.add("fresh");
      const steps = k === "declined" ? ["Sent", o.cancelled ? "Cancelled" : "Declined"] : k === "taken" ? ["Sent", "Accepted", "Taken back"] : ["Sent", k === "pending" ? "Pending" : "Accepted", "In their locker"], done = { pending: 1, accepted: 2, locker: 3, declined: 2, taken: 3 }[k];
      steps.forEach((t, i) => { const s = make("li", i < done ? "done" : i === done && k !== "declined" ? "now" : "", t); if (i === 1 && k === "pending") s.className = "now"; way.append(s); });
      li.append(picture(`/assets/items/${o.item}.png`, ""), info, way, make("p", "when", o.status === "declined" && o.answer ? `“${o.answer}”` : k === "accepted" ? "Arrives when they open the game" : when(o.at))); return li;
    }) : [make("li", "empty", "Nothing sent yet. Pick an item, type the winner's player ID and send it.")]));
    if (seen) for (const o of list) { const k = stateOf(o), was = seen.get(o.number); if (was && was !== k) toast(k === "accepted" || k === "locker" && was === "pending" ? `Accepted! ${o.itemName} goes to ${o.player}.` : `${o.itemName} for ${o.player}: ${o.cancelled ? "cancelled" : LABEL[k].toLowerCase()}.`, k); }
    seen = new Map(list.map((o) => [o.number, stateOf(o)]));
  }
  let toastEnd = 0;
  function toast(text, kind) { const t = $("toast"); t.textContent = text; t.className = "toast " + (kind || ""); t.hidden = false; clearTimeout(toastEnd); toastEnd = setTimeout(() => { t.hidden = true; }, 5000); }

  /* ---------- The owner answers orders ---------- */
  function drawToAnswer() {
    const list = data.orders.filter((o) => o.status === "pending").reverse(); $("answer-box").hidden = !list.length;
    $("to-answer").replaceChildren(...list.map((o) => {
      const li = make("li", "ask order"), box = make("div"), a = reason(o, "Open the Discord message"), line = make("div", "answer"), why = make("input");
      box.append(make("h3", "", `${o.itemName} for ${o.player}`), make("p", "dim", `${o.league}, sent by ${o.by}, ${when(o.at)}`)); const p = make("p"); p.append(a); box.append(p);
      why.type = "text"; why.maxLength = 200; why.placeholder = "Message to them (optional)"; why.setAttribute("aria-label", `Message about ${o.itemName} for ${o.player}`); line.append(why);
      for (const [status, text, cls] of [["accepted", "Accept", "go"], ["declined", "Decline", "go no"]]) { const b = make("button", cls, text); b.type = "button"; b.onclick = () => once(async () => { const r = await call("/api/owner/order", { number: o.number, status, answer: why.value }); if (!r.ok) alert(r.error); else toast(status === "accepted" ? `${o.itemName} is going to ${o.player}.` : `Declined ${o.itemName} for ${o.player}.`, status); await load(); }); line.append(b); }
      box.append(line); li.append(picture(`/assets/items/${o.item}.png`, ""), box); return li;
    }));
  }

  /* ---------- Banned players and the owner's headset ---------- */
  function drawPlayers() {
    const p = data.players, act = (text, cls, run) => { const b = make("button", cls, text); b.type = "button"; b.onclick = () => once(async () => { const r = await run(); if (!r.ok) alert(r.error); await load(); }); return b; };
    const row = (name, small, ...buttons) => { const li = make("li"), who = make("div", "who"), has = make("span", "has"); who.append(make("strong", "", name), make("small", "id", small)); has.append(...buttons); li.append(who, has); return li; };
    const undo = { banned: ["Unban", "unban"], frozen: ["Unfreeze", "unfreeze"], muted: ["Unmute", "unmute"] };
    $("case-list").replaceChildren(...(p.cases.length ? p.cases.map((c) => { const is = ["banned", "frozen", "muted"].filter((k) => c[k]); return row(c.name || "No name", `${c.id}, ${is.map((k) => (k === "muted" ? `muted for ${Math.ceil(c.muted / 60)} min` : k)).join(", ")}`, ...is.map((k) => act(undo[k][0], "plain", () => call("/api/owner/player", { player: c.id, name: c.name, act: undo[k][1] })))); }) : [make("li", "empty", "Nobody is banned, frozen or muted.")]));
    $("menu-list").replaceChildren(...(p.menus.length ? p.menus.map((m) => row(m.name || "No name", `${m.id}, ${m.menu === "bod" ? "BOD Menu" : "Owner Menu 2.0"}, ${m.linked ? "in use" : "not opened yet"}`, ...(m.linked ? [act("New headset", "plain", () => call("/api/owner/menu", { player: m.id, menu: m.menu, again: true }))] : []), act("Take away", "go no", () => call("/api/owner/menu", { player: m.id, menu: "" })))) : [make("li", "empty", "Nobody has a menu yet.")]));
    const on = p.headsets.map((h) => row(`Headset of ${h.id}`, `allowed ${when(h.at)}`, act("Remove", "plain", () => call("/api/owner/headset", { mark: h.mark, on: false }))));
    const wait = p.asking.map((h) => row(`Code ${h.code}`, `asked by ${h.id}`, act("Allow", "go", () => call("/api/owner/headset", { mark: h.mark, on: true })), act("No", "go no", () => call("/api/owner/headset", { mark: h.mark, on: false }))));
    $("headset-list").replaceChildren(...(on.length + wait.length ? [...wait, ...on] : [make("li", "empty", "No headset yet.")]));
  }

  /* ---------- Item requests ---------- */
  const STATE = { pending: "Pending", accepted: "Accepted", declined: "Declined" };
  function card(r, owner) {
    const li = make("li", "ask"), a = make("a"), box = make("div"); a.href = `/api/design/${r.number}`; a.target = "_blank"; a.rel = "noopener"; a.append(picture(a.href, `Design of ${r.name}, opens full size`));
    box.append(make("p", "state " + r.status, STATE[r.status]), make("h3", "", r.name), make("p", "dim", (owner ? `${r.league}, ${r.by}. ` : "") + `${r.type}, ${when(r.at)}`)); if (r.text) box.append(make("p", "", r.text)); if (r.answer) box.append(make("p", "dim", `${owner ? "You said" : "Answer"}: ${r.answer}`));
    if (owner) {
      const line = make("div", "answer"), why = make("input"); why.type = "text"; why.maxLength = 200; why.placeholder = "Message to them (optional)"; why.setAttribute("aria-label", `Message about ${r.name}`);
      const button = (status, text, cls) => { if (r.status === status) return; const b = make("button", cls, text); b.type = "button"; b.onclick = () => once(async () => { const q = await call("/api/owner/review", { number: r.number, status, answer: why.value }); if (!q.ok) return alert(q.error); await load(); }); line.append(b); };
      line.append(why); button("accepted", "Accept", "go"); button("declined", "Decline", "go no"); box.append(line);
    }
    li.append(a, box); return li;
  }
  function drawRequests() {
    const list = [...data.requests].sort((a, b) => (b.status === "pending") - (a.status === "pending"));
    $("review-list").replaceChildren(...(list.length ? list.map((r) => card(r, true)) : [make("li", "empty", "No league has asked for an item yet.")]));
  }
  let design = null, shown = "";
  function drawAsk() {
    if (!$("ask-type").options.length) $("ask-type").append(...["Pick one", ...data.types].map((t, i) => { const o = make("option", "", t); o.value = i ? t : ""; return o; }));
    $("ask-list").replaceChildren(...(data.requests.length ? data.requests.map((r) => card(r, false)) : [make("li", "empty", "You haven't asked for an item yet.")]));
  }
  /* Phone photos are huge: make them smaller here, before they are sent. */
  async function shrink(file) {
    const image = await createImageBitmap(file); let side = 1400;
    for (;;) {
      const k = Math.min(1, side / Math.max(image.width, image.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(image.width * k)); c.height = Math.max(1, Math.round(image.height * k)); c.getContext("2d").drawImage(image, 0, 0, c.width, c.height);
      const blob = await new Promise((done) => c.toBlob(done, "image/webp", 0.88)); if (blob && (blob.size < 400 * 1024 || side < 300)) return blob; side = Math.round(side * 0.75);
    }
  }
  function preview(blob) { if (shown) URL.revokeObjectURL(shown); shown = blob ? URL.createObjectURL(blob) : ""; $("ask-preview").hidden = !blob; $("drop-text").textContent = blob ? "Tap to pick another picture" : "Drop your design here, or tap to choose a picture"; if (blob) $("ask-preview").src = shown; else $("ask-preview").removeAttribute("src"); }
  const base64 = (blob) => new Promise((done, fail) => { const f = new FileReader(); f.onload = () => done(f.result.split(",")[1]); f.onerror = fail; f.readAsDataURL(blob); });

  /* ---------- Pages ---------- */
  const OWNER = { orders: ["Orders", drawOrders], requests: ["Requests", drawRequests], badges: ["Badges", drawBadges], players: ["Players", drawPlayers], leagues: ["Leagues", drawLeagues] };
  const LEAGUE = { league: ["Items", drawLeague], ask: ["Request an item", drawAsk] }, FKL = { fkl: ["FKL", drawLeague] };
  function draw() {
    $("login").hidden = $("help-link").hidden = Boolean(me); $("app").hidden = !me; document.title = me ? (me.role === "owner" ? "Owner" : me.league) + " · FIRST KICK" : "FIRST KICK";
    if (!me) { data = null; seen = null; document.body.dataset.league = ""; return; }
    const owner = me.role === "owner", tabs = owner ? { ...OWNER, ...FKL } : data && data.dash ? { league: LEAGUE.league, ...FKL, ask: LEAGUE.ask } : LEAGUE; if (!Object.hasOwn(tabs, tab)) tab = Object.keys(tabs)[0];
    const open = (list) => (owner && data ? list.filter((r) => r.status === "pending").length : 0), waiting = data && owner ? { requests: open(data.requests), orders: open(data.orders), players: data.players.asking.length } : {}, key = extra() ? "fkl" : owner ? "" : me.key, crest = CRESTS[key] || ""; document.body.dataset.league = key; $("crest").hidden = !crest; if (crest && $("crest").getAttribute("src") !== crest) $("crest").src = crest; $("hello").textContent = owner || extra() ? tabs[tab][0] : `Welcome, ${me.name}`;
    $("tabs").replaceChildren(...Object.keys(tabs).map((k) => { const b = make("button", "", tabs[k][0] + (waiting[k] ? ` (${waiting[k]})` : "")); b.type = "button"; if (k === "fkl") b.prepend(picture(CRESTS.fkl, "")); if (k === tab) b.setAttribute("aria-current", "page"); b.onclick = () => { if (k === tab) return; tab = k; seen = null; draw(); closeRename(); note("rename-note", "", ""); if (data) hint(); }; return b; }));
    for (const k of new Set([...Object.keys(OWNER), ...Object.keys(LEAGUE)])) $(k).hidden = k !== (extra() ? "league" : tab);
    if (data) tabs[tab][1]();
  }
  async function load() { const r = await call(me.role === "owner" ? "/api/owner" : "/api/league"); if (r.ok && me) { data = r; draw(); } return r; }
  async function start() { const r = await call("/api/me"); me = r.me || null; draw(); if (!r.ok) note("login-note", "bad", r.error); if (me) { await load(); if (data) hint(); if (data && data.leagues) edit(data.leagues.find((l) => !l.on)); } else $("user").focus(); }

  $("login-form").onsubmit = (e) => { e.preventDefault(); once(async () => { note("login-note", "", "Logging in…"); const r = await call("/api/login", { user: $("user").value, pass: $("pass").value }); if (!r.ok) return note("login-note", "bad", r.error); $("pass").value = ""; note("login-note", "", ""); if (r.go) { location.href = r.go; return; } await start(); }); };
  $("logout").onclick = async () => { await call("/api/logout", {}); location.reload(); };
  $("find").oninput = drawOrders;
  $("badge-id").oninput = () => { const p = person(); if (p) $("badge-name").value = p.name; note("badge-note", "", "Tap a badge to give it. Tap it again to take it away."); drawBadges(); };
  $("badge-form").onsubmit = (e) => e.preventDefault();
  const DID = { daily: "Daily KICKS", owner: "You changed it", robot: "Robot goalkeeper", accuracy: "Accuracy wall", zones: "Target zones", crossbar: "Crossbar", penalty: "Penalties", dribble: "Dribbling", bank: "Crack the Bank" };
  const did = (what) => DID[what] || (what.endsWith(" win") ? `Won online: ${what.slice(0, -4)}` : `Bought ${what.replace(/_/g, " ")}`);
  $("kicks-form").onsubmit = (e) => { e.preventDefault(); const act = e.submitter ? e.submitter.value : "see"; once(async () => {
    const n = $("kicks-n").value.trim(), r = await call("/api/owner/kicks", { player: $("kicks-id").value, do: act, amount: n === "" ? null : Number(n) }); if (!r.ok) return note("kicks-note", "bad", r.error);
    note("kicks-note", "good", `${r.player} has ${r.kicks} KICKS${r.change ? ` (${r.change > 0 ? "+" : ""}${r.change})` : ""}${r.items.length ? ` and bought ${r.items.length} item${r.items.length > 1 ? "s" : ""}` : ""}.`); if (act !== "see") $("kicks-n").value = "";
    $("kicks-list").hidden = false; $("kicks-list").replaceChildren(...(r.history.length ? r.history.map((h) => { const li = make("li"), who = make("div", "who"); who.append(make("strong", "", did(h.what)), make("small", "id", when(h.at))); li.append(who, make("strong", "", (h.n > 0 ? "+" : "") + h.n)); return li; }) : [make("li", "empty", "Nothing happened yet.")]));
  }); };
  $("menu-form").onsubmit = (e) => { e.preventDefault(); const menu = e.submitter ? e.submitter.value : "two"; once(async () => { const id = $("menu-id").value, r = await call("/api/owner/menu", { player: id, name: $("menu-name").value, menu }); if (!r.ok) return note("menu-note", "bad", r.error); $("menu-id").value = $("menu-name").value = ""; await load(); note("menu-note", "good", `${id} has the ${menu === "bod" ? "BOD Menu" : "Owner Menu 2.0"}. It opens with X in the game.`); }); };
  $("ban-form").onsubmit = (e) => { e.preventDefault(); once(async () => { const r = await call("/api/owner/player", { player: $("ban-id").value, name: $("ban-name").value, act: "ban" }); if (!r.ok) return note("ban-note", "bad", r.error); const id = $("ban-id").value; $("ban-id").value = $("ban-name").value = ""; await load(); note("ban-note", "good", `${id} can't play online any more.`); }); };
  $("support-form").onsubmit = (e) => { e.preventDefault(); once(async () => { const r = await call("/api/owner/support", { pass: $("sup-pass").value }); if (!r.ok) return note("support-note", "bad", r.error); $("sup-pass").value = ""; await load(); note("support-note", "good", "Saved. Support can log in now."); }); };
  $("support-off").onclick = () => { if (confirm("Support can't log in any more until you set a new password. Turn it off?")) once(async () => { await call("/api/owner/support", { off: true }); await load(); note("support-note", "", "Support login is off."); }); };
  $("league-new").onclick = () => { edit(null); $("l-league").focus(); };
  $("league-form").onsubmit = (e) => { e.preventDefault(); once(async () => {
    const name = $("l-manager").value.trim() || $("l-league").value.trim(), r = await call("/api/owner/league", { key: editing, league: $("l-league").value, manager: name, user: $("l-user").value, pass: $("l-pass").value });
    if (!r.ok) return note("league-note", "bad", r.error); const user = $("l-user").value.trim(); await load(); edit(data.leagues.find((l) => l.user === user)); note("league-note", "good", `Saved. ${name} can log in now.`);
  }); };
  $("send").onsubmit = (e) => { e.preventDefault(); once(async () => {
    const r = await call(extra() ? "/api/dash/send" : "/api/league/send", { item: picked, id: $("send-id").value, link: $("send-link").value });
    if (!r.ok) return note("send-note", "bad", r.error); $("send-id").value = $("send-link").value = ""; show.fly(); await load(); note("send-note", "good", dash().instant ? `Sent. ${r.order.itemName} is in the locker of ${r.order.player} when they open the game.` : `Sent. ${r.order.itemName} for ${r.order.player} is pending until the owner accepts it.`);
  }); };
  $("rename-open").onclick = () => { const x = dash().items.find((i) => i.id === picked); $("title").hidden = true; $("rename").hidden = false; $("new-name").value = x.name; note("rename-note", "", x.first !== x.name ? `Leave it empty to go back to ${x.first}.` : ""); $("new-name").select(); };
  $("rename-close").onclick = () => { closeRename(); note("rename-note", "", ""); $("rename-open").focus(); };
  $("rename").onsubmit = (e) => { e.preventDefault(); once(async () => { const r = await call(extra() ? "/api/dash/rename" : "/api/league/rename", { item: picked, name: $("new-name").value }); if (!r.ok) return note("rename-note", "bad", r.error); closeRename(); await load(); note("rename-note", "good", `It is called ${r.name} now, in the game too.`); $("rename-open").focus(); }); };
  $("ask-file").onchange = async () => {
    const f = $("ask-file").files[0]; design = null; preview(null); note("ask-note", "", ""); if (!f) return;
    try { const small = await shrink(f); if ($("ask-file").files[0] !== f) return; design = small; preview(small); } catch (_) { $("ask-file").value = ""; note("ask-note", "bad", "That file can't be opened as a picture. Use PNG, JPG or WebP."); }
  };
  $("ask-form").onsubmit = (e) => { e.preventDefault(); once(async () => {
    if (!design) return note("ask-note", "bad", "Add a picture of your design.");
    note("ask-note", "", "Sending…"); const r = await call("/api/league/request", { name: $("ask-name").value, type: $("ask-type").value, text: $("ask-text").value, picture: await base64(design) });
    if (!r.ok) return note("ask-note", "bad", r.error); $("ask-form").reset(); design = null; preview(null); await load(); note("ask-note", "good", `${r.request.name} is sent. It stays pending until the owner answers.`);
  }); };
  setInterval(() => { if (me && data && !busy && !document.hidden && (me.role === "league" || extra() || tab === "orders" && ![...$("to-answer").querySelectorAll("input")].some((i) => i.value || i === document.activeElement))) load(); }, 10000);
  start();
})();
