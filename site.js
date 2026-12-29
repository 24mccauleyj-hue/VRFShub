(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const BADGES = { verified: "Verified", owner: "Owner", coowner: "Co-owner", bod: "BOD", developer: "Developer" };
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
    const t = make("table"), head = make("tr"), body = make("tbody"), heads = [...(owner ? ["League", "Sent by"] : []), "Item", "Player", "Proof", "Sent", "Status", ...(owner ? [""] : [])];
    heads.forEach((h) => head.append(make("th", "", h)));
    for (const o of list) {
      const row = make("tr"), cell = (name, x, cls) => { const d = make("td", cls); d.dataset.t = name; d.append(x); row.append(d); };
      if (owner) { cell("League", o.league); cell("Sent by", o.by); }
      cell("Item", o.itemName); cell("Player", o.player, "id");
      const a = make("a", "", "Open message"); a.href = o.link; a.target = "_blank"; a.rel = "noopener noreferrer"; cell("Proof", a);
      cell("Sent", when(o.at));
      cell("Status", o.taken ? "Taken back" : o.got ? "In their locker" : "Waiting for their game", o.taken ? "gone" : o.got ? "got" : "");
      if (owner) {
        const b = make("button", "plain", "Take back"); b.type = "button"; b.hidden = Boolean(o.taken);
        b.onclick = () => { if (confirm(`Take ${o.itemName} away from ${o.player}?`)) once(async () => { const r = await call("/api/owner/take", { number: o.number }); if (!r.ok) alert(r.error); await load(); }); };
        cell("", b);
      }
      body.append(row);
    }
    const th = make("thead"); th.append(head); t.append(th, body); return t;
  }
  function drawOrders() {
    const w = $("find").value.trim().toLowerCase(), list = data.orders.filter((o) => !w || [o.player, plain(o.player), o.itemName, o.league, o.by].some((x) => x.toLowerCase().includes(w)));
    $("count").textContent = data.orders.length === 1 ? "1 order" : data.orders.length + " orders";
    $("all-orders").replaceChildren(table(list, true, w ? "No order matches that." : "Nothing has been sent yet. Every item a league sends shows up here."));
  }

  /* ---------- Badges ---------- */
  const person = () => data.people.find((p) => plain(p.id) === plain($("badge-id").value));
  function drawBadges() {
    const now = person(), ready = isId($("badge-id").value);
    $("picks").replaceChildren(...Object.keys(BADGES).map((k) => {
      const b = make("button", "pick"), on = Boolean(now && now.badges.includes(k)); b.type = "button"; b.disabled = !ready; b.setAttribute("aria-pressed", String(on));
      b.append(picture(`/assets/badges/${k}.png`, ""), make("span", "", BADGES[k]));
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
      p.badges.forEach((k) => BADGES[k] && has.append(picture(`/assets/badges/${k}.png`, BADGES[k]))); li.append(who, has); return li;
    });
    $("people").replaceChildren(...(rows.length ? rows : [make("li", "empty", "No player has a badge yet.")]));
  }

  /* ---------- Leagues ---------- */
  function edit(l) {
    editing = l ? l.key : null; $("league-title").textContent = l ? l.league + " login" : "New league"; $("l-league").value = l ? l.league : ""; $("l-manager").value = l ? l.manager : ""; $("l-user").value = l ? l.user : ""; $("l-pass").value = "";
    $("l-hint").textContent = l && l.on ? "Leave the password empty to keep the one they have." : "At least 8 characters."; note("league-note", "", "");
  }
  function drawLeagues() {
    $("league-list").replaceChildren(...data.leagues.map((l) => {
      const li = make("li"), who = make("button", "who"); who.type = "button"; who.append(make("strong", "", l.league), make("small", "", `${l.manager || "Nobody runs it yet"}, ${l.on ? "logs in as " + l.user : "no login yet"}, ${l.items === 1 ? "1 item" : l.items + " items"}`)); who.onclick = () => { edit(l); $("l-user").focus(); }; li.append(who);
      if (l.on) { const off = make("button", "plain", "Turn off login"); off.type = "button"; off.onclick = () => { if (confirm(`${l.manager} can't log in any more until you set a new password. Turn it off?`)) once(async () => { await call("/api/owner/league/stop", { key: l.key }); await load(); edit(data.leagues.find((x) => x.key === l.key)); }); }; li.append(off); }
      return li;
    }));
  }

  /* ---------- A league's own page ---------- */
  function drawLeague() {
    if (!data.items.some((x) => x.id === picked)) picked = null;
    $("items").replaceChildren(...data.items.map((x) => {
      const b = make("button", "item"); b.type = "button"; b.setAttribute("aria-pressed", String(x.id === picked)); b.append(picture(`/assets/items/${x.id}.png`, ""), make("strong", "", x.name), make("span", "", x.text || ""));
      b.onclick = () => { picked = x.id; note("send-note", "", ""); drawLeague(); }; return b;
    }));
    $("no-items").hidden = data.items.length > 0; $("no-items").textContent = `${me.league} has no items yet. They show up here as soon as they are made.`;
    $("send").querySelector(".go").disabled = !data.items.length;
    $("league-orders").replaceChildren(table(data.orders, false, "You haven't sent anything yet."));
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
  function preview(blob) { if (shown) URL.revokeObjectURL(shown); shown = blob ? URL.createObjectURL(blob) : ""; $("ask-preview").hidden = !blob; if (blob) $("ask-preview").src = shown; else $("ask-preview").removeAttribute("src"); }
  const base64 = (blob) => new Promise((done, fail) => { const f = new FileReader(); f.onload = () => done(f.result.split(",")[1]); f.onerror = fail; f.readAsDataURL(blob); });

  /* ---------- Pages ---------- */
  const OWNER = { orders: ["Orders", drawOrders], requests: ["Requests", drawRequests], badges: ["Badges", drawBadges], leagues: ["Leagues", drawLeagues] };
  const LEAGUE = { league: ["Send items", drawLeague], ask: ["Request an item", drawAsk] };
  function draw() {
    $("login").hidden = Boolean(me); $("app").hidden = !me; document.title = me ? (me.role === "owner" ? "Owner" : me.league) + " · FIRST KICK" : "FIRST KICK";
    if (!me) { data = null; return; }
    const owner = me.role === "owner", tabs = owner ? OWNER : LEAGUE; if (!Object.hasOwn(tabs, tab)) tab = Object.keys(tabs)[0];
    const waiting = owner && data ? data.requests.filter((r) => r.status === "pending").length : 0; $("hello").textContent = owner ? tabs[tab][0] : `Welcome, ${me.name}`;
    $("tabs").replaceChildren(...Object.keys(tabs).map((k) => { const b = make("button", "", tabs[k][0] + (k === "requests" && waiting ? ` (${waiting})` : "")); b.type = "button"; if (k === tab) b.setAttribute("aria-current", "page"); b.onclick = () => { tab = k; draw(); }; return b; }));
    for (const k of [...Object.keys(OWNER), ...Object.keys(LEAGUE)]) $(k).hidden = k !== tab;
    if (data) tabs[tab][1]();
  }
  async function load() { const r = await call(me.role === "owner" ? "/api/owner" : "/api/league"); if (r.ok && me) { data = r; draw(); } return r; }
  async function start() { const r = await call("/api/me"); me = r.me || null; draw(); if (!r.ok) note("login-note", "bad", r.error); if (me) { await load(); if (data && data.leagues) edit(data.leagues.find((l) => !l.on)); } else $("user").focus(); }

  $("login-form").onsubmit = (e) => { e.preventDefault(); once(async () => { note("login-note", "", "Logging in…"); const r = await call("/api/login", { user: $("user").value, pass: $("pass").value }); if (!r.ok) return note("login-note", "bad", r.error); $("pass").value = ""; note("login-note", "", ""); await start(); }); };
  $("logout").onclick = async () => { await call("/api/logout", {}); location.reload(); };
  $("find").oninput = drawOrders;
  $("badge-id").oninput = () => { const p = person(); if (p) $("badge-name").value = p.name; note("badge-note", "", "Tap a badge to give it. Tap it again to take it away."); drawBadges(); };
  $("badge-form").onsubmit = (e) => e.preventDefault();
  $("league-new").onclick = () => { edit(null); $("l-league").focus(); };
  $("league-form").onsubmit = (e) => { e.preventDefault(); once(async () => {
    const name = $("l-manager").value.trim(), r = await call("/api/owner/league", { key: editing, league: $("l-league").value, manager: name, user: $("l-user").value, pass: $("l-pass").value });
    if (!r.ok) return note("league-note", "bad", r.error); const user = $("l-user").value.trim(); await load(); edit(data.leagues.find((l) => l.user === user)); note("league-note", "good", `Saved. ${name} can log in now.`);
  }); };
  $("send").onsubmit = (e) => { e.preventDefault(); once(async () => {
    const r = await call("/api/league/send", { item: picked, id: $("send-id").value, link: $("send-link").value });
    if (!r.ok) return note("send-note", "bad", r.error); $("send-id").value = $("send-link").value = ""; await load(); note("send-note", "good", `${r.order.itemName} is on its way to ${r.order.player}.`);
  }); };
  $("ask-file").onchange = async () => {
    const f = $("ask-file").files[0]; design = null; preview(null); note("ask-note", "", ""); if (!f) return;
    try { const small = await shrink(f); if ($("ask-file").files[0] !== f) return; design = small; preview(small); } catch (_) { $("ask-file").value = ""; note("ask-note", "bad", "That file can't be opened as a picture. Use PNG, JPG or WebP."); }
  };
  $("ask-form").onsubmit = (e) => { e.preventDefault(); once(async () => {
    if (!design) return note("ask-note", "bad", "Add a picture of your design.");
    note("ask-note", "", "Sending…"); const r = await call("/api/league/request", { name: $("ask-name").value, type: $("ask-type").value, text: $("ask-text").value, picture: await base64(design) });
    if (!r.ok) return note("ask-note", "bad", r.error); $("ask-form").reset(); design = null; preview(null); await load(); note("ask-note", "good", `${r.request.name} is sent. It stays pending until the owner answers.`);
  }); };
  setInterval(() => { if (me && data && !busy && !document.hidden && (me.role === "league" || tab === "orders")) load(); }, 20000);
  start();
})();
