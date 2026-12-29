(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const BADGES = { verified: "Verified", owner: "Owner", coowner: "Co-owner", bod: "BOD", developer: "Developer" };
  let me = null, data = null, tab = "orders", picked = null, editing = null, busy = false;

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

  /* ---------- Pages ---------- */
  const TABS = { orders: ["Orders", drawOrders], badges: ["Badges", drawBadges], leagues: ["Leagues", drawLeagues] };
  function draw() {
    $("login").hidden = Boolean(me); $("app").hidden = !me; document.title = me ? (me.role === "owner" ? "Owner" : me.league) + " · FIRST KICK" : "FIRST KICK";
    if (!me) { data = null; return; }
    const owner = me.role === "owner"; $("hello").textContent = owner ? TABS[tab][0] : `Welcome, ${me.name}`;
    $("tabs").replaceChildren(...(owner ? Object.keys(TABS).map((k) => { const b = make("button", "", TABS[k][0]); b.type = "button"; if (k === tab) b.setAttribute("aria-current", "page"); b.onclick = () => { tab = k; draw(); }; return b; }) : [make("strong", "", me.league + " dashboard")]));
    $("league").hidden = owner; for (const k in TABS) $(k).hidden = !owner || k !== tab;
    if (data) { if (owner) TABS[tab][1](); else drawLeague(); }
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
  setInterval(() => { if (me && data && !busy && !document.hidden && (me.role === "league" || tab === "orders")) load(); }, 20000);
  start();
})();
