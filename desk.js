(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  let me = null, tickets = [], topics = [], tab = "", open = null, busy = false, login = null; // login: { id, ticket } while a code is asked for
  const TIPS = { "Badge application": "Tell us which badge you want and add a link to your TikTok, YouTube or Discord.", "Report a player": "Tell us their name or player ID, when it was and what they did.", "Ban appeal": "Tell us why you think the ban should end.", "Items and badges": "Tell us which item or badge, and who sent it to you.", "Bug in the game": "Tell us what you did just before it went wrong, and on which map." };

  function make(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function note(id, kind, text) { $(id).className = "note " + kind; $(id).textContent = text; }
  const when = (t) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const plain = (t) => t.toUpperCase().replace(/[^0-9A-Z]/g, "");
  async function call(route, body) {
    try {
      const r = await fetch(route, { method: body ? "POST" : "GET", credentials: "same-origin", headers: { "X-Requested-With": "vrfs-hub", ...(body && { "Content-Type": "application/json" }) }, body: body && JSON.stringify(body) });
      const a = await r.json(); if (r.status === 401 && route !== "/api/login") { me = null; draw(); } return a;
    } catch (_) { return { ok: false, error: "No connection. Try again." }; }
  }
  async function once(work) { if (busy) return; busy = true; try { await work(); } finally { busy = false; } }
  const staff = () => me && me.role !== "player";

  /* ---------- Front ---------- */
  function sign(which) {
    $("hero").hidden = which !== ""; $("sign").hidden = which === ""; $("top-login").hidden = which !== "";
    $("id-form").hidden = which !== "id"; $("code-form").hidden = which !== "code"; $("support-form").hidden = which !== "support"; $("swap").textContent = which === "support" ? "I'm a player" : "I'm support";
    const first = { id: "my-id", code: "my-code", support: "s-user" }[which]; if (first) $(first).focus();
  }
  $("top-login").onclick = $("hero-login").onclick = () => sign("id"); $("hero-support").onclick = () => sign("support"); $("swap").onclick = () => sign($("support-form").hidden ? "support" : "id");
  $("other-id").onclick = () => { login = null; note("id-note", "", ""); sign("id"); };
  $("id-form").onsubmit = (e) => { e.preventDefault(); once(async () => {
    note("id-note", "", "One moment…"); const r = await call("/api/help/start", { id: $("my-id").value }); if (!r.ok) return note("id-note", "bad", r.error);
    login = { id: r.id, ticket: r.ticket }; $("code-id").textContent = r.id; $("my-code").value = ""; note("id-note", "", ""); note("code-note", "", "The code works for 10 minutes."); sign("code");
  }); };
  $("my-code").oninput = () => { const n = $("my-code").value.replace(/\D/g, "").slice(0, 6); $("my-code").value = n.length > 3 ? n.slice(0, 3) + " " + n.slice(3) : n; };
  $("code-form").onsubmit = (e) => { e.preventDefault(); if (!login) return sign("id"); once(async () => { const r = await call("/api/help/confirm", { ...login, code: $("my-code").value }); if (!r.ok) return note("code-note", "bad", r.error); login = null; await load(); }); };
  $("support-form").onsubmit = (e) => { e.preventDefault(); once(async () => {
    note("support-note", "", "Logging in…"); const r = await call("/api/login", { user: $("s-user").value, pass: $("s-pass").value }); if (!r.ok) return note("support-note", "bad", r.error);
    $("s-pass").value = ""; note("support-note", "", ""); await load(); if (!me) location.href = "/";
  }); };

  /* ---------- Tickets ---------- */
  const STATE = { open: ["Waiting for support", "wait"], answered: ["Answered", "done"], closed: ["Closed", ""] };
  const mine = () => ({ new: ["New ticket"], all: ["My tickets", tickets] });
  const team = () => ({ open: ["Waiting", tickets.filter((t) => t.status === "open")], answered: ["Answered", tickets.filter((t) => t.status === "answered")], closed: ["Closed", tickets.filter((t) => t.status === "closed")] });
  function draw() {
    $("front").hidden = Boolean(me); $("desk").hidden = !me; if (!me) return;
    const tabs = staff() ? team() : mine(); if (!Object.hasOwn(tabs, tab)) tab = staff() ? "open" : tickets.length ? "all" : "new";
    $("who").textContent = me.role === "player" ? me.id : me.role === "owner" ? "Owner" : "Support";
    $("tabs").replaceChildren(...Object.entries(tabs).map(([k, [name, list]]) => { const b = make("button", "", name + (list && list.length ? ` (${list.length})` : "")); b.type = "button"; if (k === tab) b.setAttribute("aria-current", "page"); b.onclick = () => { tab = k; open = null; draw(); }; return b; }));
    const t = tickets.find((x) => x.number === open); if (!t) open = null;
    $("new").hidden = Boolean(t) || tab !== "new"; $("lists").hidden = Boolean(t) || tab === "new"; $("ticket").hidden = !t; $("find-bar").hidden = !staff();
    if (t) return drawTicket(t); if (tab !== "new") drawList(tabs[tab][1]);
  }
  function drawList(list) {
    const w = staff() ? $("find").value.trim().toLowerCase() : "", id = plain(w);
    // Who waits longest comes first.
    const show = (tab === "open" ? [...list].reverse() : list).filter((t) => !w || t.subject.toLowerCase().includes(w) || String(t.number) === w.replace("#", "") || (id && plain(t.player).includes(id)));
    $("tickets").replaceChildren(...(show.length ? show.map((t) => {
      const li = make("li"), b = make("button", "row"), [name, cls] = STATE[t.status]; b.type = "button";
      b.append(make("strong", "", t.subject), make("span", "state " + cls, !staff() && t.status === "answered" ? "Support answered" : name), make("span", "", `#${t.number}, ${t.topic}${staff() ? ", " + t.player : ""}`), make("span", "", when(t.changed)));
      b.onclick = () => { open = t.number; $("r-text").value = ""; note("reply-note", "", ""); draw(); scrollTo(0, 0); }; li.append(b); return li;
    }) : [make("li", "empty", w ? "No ticket matches that." : staff() ? { open: "Nobody is waiting for an answer.", answered: "No answered tickets.", closed: "No closed tickets." }[tab] : "You haven't sent a ticket yet.")]));
  }
  function drawTicket(t) {
    $("t-title").textContent = t.subject; $("t-sub").textContent = `Ticket #${t.number}, ${t.topic}${staff() ? ", player " + t.player : ""}. ${STATE[t.status][0]}.`; const shut = t.status === "closed";
    $("t-close").textContent = shut ? "Open again" : "Close ticket"; $("t-close").onclick = () => once(async () => { const r = await call("/api/help/close", { number: t.number, open: shut }); if (!r.ok) return note("reply-note", "bad", r.error); await load(); });
    $("talk").replaceChildren(...t.messages.map((m) => { const player = m.by === "player", li = make("li", (player ? "" : "team ") + (player !== Boolean(staff()) ? "mine" : "")); li.append(make("small", "", `${player ? (staff() ? t.player : "You") : m.by === "owner" ? "Owner" : "Support"}, ${when(m.at)}`), make("p", "", m.text)); return li; }));
    $("reply").hidden = shut;
  }
  $("find").oninput = draw; $("back").onclick = () => { open = null; draw(); };
  $("n-topic").onchange = () => { $("n-tip").textContent = TIPS[$("n-topic").value] || ""; };
  $("new").onsubmit = (e) => { e.preventDefault(); once(async () => {
    const r = await call("/api/help/ticket", { topic: $("n-topic").value, subject: $("n-subject").value, text: $("n-text").value }); if (!r.ok) return note("new-note", "bad", r.error);
    $("new").reset(); $("n-tip").textContent = ""; note("new-note", "", ""); tab = "all"; open = r.ticket.number; await load(); note("reply-note", "good", "Sent. Our answer will be on this page."); scrollTo(0, 0);
  }); };
  $("reply").onsubmit = (e) => { e.preventDefault(); once(async () => { const r = await call("/api/help/reply", { number: open, text: $("r-text").value }); if (!r.ok) return note("reply-note", "bad", r.error); $("r-text").value = ""; await load(); note("reply-note", "good", "Sent."); }); };
  $("logout").onclick = async () => { await call("/api/help/logout", {}); location.reload(); };

  async function load() {
    const r = await call("/api/help"); if (!r.ok) return r; me = r.me; tickets = r.tickets; topics = r.topics;
    if ($("n-topic").options.length === 0) $("n-topic").append(...["Pick one", ...topics].map((t, i) => { const o = make("option", "", t); o.value = i ? t : ""; return o; })); draw(); return r;
  }
  setInterval(() => { if (me && !busy && !document.hidden) load(); }, 10000);
  sign(""); load().then((r) => { if (!r.ok) $("front").hidden = false; });
})();
