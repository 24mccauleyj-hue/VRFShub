/* ==========================================================================
   VRFS Hub: owner dashboard (give / see / remove badges)
   The owner password is asked for every time this page is opened.
   ========================================================================== */

(() => {
  "use strict";

  const UID_RE = /^\d{1,20}$/;
  const BADGES = {
    dev:      { label: "Developer", src: "assets/img/badges/dev.png" },
    verified: { label: "Verified",  src: "assets/img/badges/verified.png" },
    beta:     { label: "Beta",      src: "assets/img/badges/beta.png" },
    quest:    { label: "Quest", src: "assets/img/badges/badgequest.png" }
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    gate: $("owner-gate"),
    gateText: $("owner-gate-text"),
    pwForm: $("pw-form"),
    pwInput: $("pw-input"),
    pwSubmit: $("pw-submit"),
    pwStatus: $("pw-status"),
    logout: $("owner-logout"),
    app: $("owner-app"),
    form: $("give-form"),
    who: $("give-who"),
    hint: $("give-hint"),
    matches: $("give-matches"),
    picks: $("give-picks"),
    submit: $("give-submit"),
    status: $("owner-status"),
    list: $("owner-list"),
    empty: $("owner-empty"),
    count: $("owner-count"),
    search: $("owner-search")
  };

  let entries = []; // [{ uid, badges }]
  const profiles = new Map(); // uid -> { username, avatar } | null

  /* ---------- Helpers ---------- */

  async function api(path, options = {}) {
    const headers = { Accept: "application/json", "X-Requested-With": "vrfs-hub" };
    if (options.body) headers["Content-Type"] = "application/json";
    try {
      const response = await fetch(path, { ...options, headers, credentials: "same-origin" });
      let data = null;
      try { data = await response.json(); } catch (_) { /* not JSON */ }
      return { status: response.status, data };
    } catch (_) {
      return { status: 0, data: null };
    }
  }

  function setStatus(kind, text) {
    els.status.hidden = false;
    els.status.className = "dash-status dash-status--" + kind;
    els.status.textContent = text;
  }

  function clearStatus() {
    els.status.hidden = true;
    els.status.textContent = "";
  }

  function safeImageUrl(raw) {
    if (!raw) return "";
    try {
      const url = new URL(raw, window.location.origin);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  async function lookupProfile(uid) {
    if (profiles.has(uid)) return profiles.get(uid);
    const { data } = await api("/api/lookup?uid=" + encodeURIComponent(uid));
    if (!data || data.ok !== true) return null;
    const profile = { uid, username: data.username || "", avatar: data.avatar || "", type: "Player ID" };
    profiles.set(uid, profile);
    return profile;
  }

  function avatar(src) {
    const box = document.createElement("span");
    box.className = "dash-avatar";
    const url = safeImageUrl(src);
    if (url) {
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      img.onerror = () => img.remove();
      box.appendChild(img);
    }
    return box;
  }

  function person(uid, profile) {
    const wrap = document.createElement("span");
    wrap.className = "dash-person";
    const text = document.createElement("span");
    const name = document.createElement("strong");
    name.textContent = (profile && profile.username) || "Player " + uid;
    const small = document.createElement("small");
    small.textContent = (profile && profile.type && profile.type !== "Player ID" ? profile.type + " \u00b7 " : "ID ") + uid;
    text.append(name, small);
    wrap.append(avatar(profile && profile.avatar), text);
    return wrap;
  }

  /* ---------- Find who you typed (name or ID) ---------- */

  let target = null;   // the player ID that will get the badges
  let searchRun = 0;
  let searchTimer = 0;

  function choose(uid, button) {
    target = uid;
    els.matches.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
  }

  async function find() {
    const run = ++searchRun;
    const typed = els.who.value.trim();
    target = null;
    els.matches.replaceChildren();
    els.hint.textContent = typed ? "Searching\u2026" : "";
    if (!typed) return;

    let found;
    if (UID_RE.test(typed)) {
      found = [(await lookupProfile(typed)) || { uid: typed }];
    } else {
      const { data } = await api("/api/owner/find?name=" + encodeURIComponent(typed));
      found = (data && data.matches) || [];
    }
    if (run !== searchRun) return; // you kept typing

    els.hint.textContent = !found.length
      ? "No one found with that username. Try their player ID."
      : found.length > 1 ? "More than one match. Pick the right one." : "";

    found.forEach((profile) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dash-match";
      button.setAttribute("aria-pressed", "false");
      button.appendChild(person(profile.uid, profile));
      button.addEventListener("click", () => choose(profile.uid, button));
      els.matches.appendChild(button);
      if (found.length === 1) choose(profile.uid, button);
    });
  }

  els.who.addEventListener("input", () => {
    target = null;
    searchRun += 1;
    els.matches.replaceChildren();
    els.hint.textContent = "";
    clearTimeout(searchTimer);
    searchTimer = setTimeout(find, 350);
  });

  /* Badge tick boxes are built from the BADGES list above */
  Object.entries(BADGES).forEach(([key, info]) => {
    const label = document.createElement("label");
    label.className = "dash-pick";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "badge";
    input.value = key;
    const img = document.createElement("img");
    img.src = info.src;
    img.alt = "";
    img.className = "dash-icon dash-icon--" + key;
    const text = document.createElement("span");
    text.textContent = info.label;
    label.append(input, img, text);
    els.picks.appendChild(label);
  });

  /* ---------- Access check ---------- */

  function showApp() {
    els.gate.hidden = true;
    els.app.hidden = false;
    return refresh();
  }

  async function init() {
    // Always lock first, so the password is needed every time the dashboard is opened.
    await api("/api/owner/logout", { method: "POST", body: JSON.stringify({}) });

    const { data } = await api("/api/owner/check");
    if (data && data.owner === true) {
      await showApp();
      return;
    }

    if (data && data.passwordRequired) {
      els.gateText.textContent = "Enter the owner password to continue.";
      els.pwForm.hidden = false;
      els.pwInput.focus();
      return;
    }

    els.gateText.textContent = "Couldn't reach the server. Make sure it is running, then refresh.";
  }

  els.pwForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    els.pwStatus.hidden = true;
    const password = els.pwInput.value;
    if (!password) {
      els.pwStatus.textContent = "Type the password.";
      els.pwStatus.hidden = false;
      return;
    }

    els.pwSubmit.disabled = true;
        try {
      const { data } = await api("/api/owner/login", { method: "POST", body: JSON.stringify({ password }) });
      els.pwInput.value = "";
      if (data && data.ok === true) {
        await showApp();
      } else {
        els.pwStatus.textContent = (data && data.error) || "Couldn't reach the server. Try again.";
        els.pwStatus.hidden = false;
      }
    } finally {
      els.pwSubmit.disabled = false;
    }
  });

  els.logout.addEventListener("click", async () => {
    await api("/api/owner/logout", { method: "POST", body: JSON.stringify({}) });
    window.location.reload();
  });

  /* ---------- List ---------- */

  async function refresh() {
    const { status, data } = await api("/api/owner/badges");
    if (status === 403) { window.location.reload(); return; }
    if (!data || data.ok !== true) {
      setStatus("error", "Couldn't load the list. Try again in a moment.");
      return;
    }
    data.entries.forEach((e) => { if (e.username) profiles.set(e.uid, e); });
    entries = data.entries.slice().sort((a, b) => a.uid.localeCompare(b.uid, undefined, { numeric: true }));
    renderList();
  }

  function chip(entry, key) {
    const info = BADGES[key];
    const button = document.createElement("button");
    button.type = "button";
    button.className = "dash-badge";
    button.title = "Remove " + info.label;
    button.setAttribute("aria-label", "Remove " + info.label + " badge from " + (entry.username || entry.uid));
    const img = document.createElement("img");
    img.src = info.src;
    img.alt = "";
    img.className = "dash-icon dash-icon--" + key;
    button.appendChild(img);
    button.addEventListener("click", () => removeBadge(entry.uid, key));
    return button;
  }

  function row(entry) {
    const li = document.createElement("li");
    li.className = "dash-row";

    const holder = document.createElement("div");
    holder.appendChild(person(entry.uid, profiles.get(entry.uid)));

    const badges = document.createElement("div");
    badges.className = "dash-badges";
    entry.badges.forEach((key) => { if (BADGES[key]) badges.appendChild(chip(entry, key)); });

    const removeAll = document.createElement("button");
    removeAll.type = "button";
    removeAll.className = "dash-link";
    removeAll.textContent = "Remove all";
    removeAll.addEventListener("click", () => removeBadge(entry.uid, null));

    li.append(holder, badges, removeAll);

    // Players without a Hub account: get their name and picture from VRFS.
    if (!profiles.has(entry.uid)) {
      lookupProfile(entry.uid).then((profile) => {
        if (profile) holder.replaceChildren(person(entry.uid, profile));
      });
    }
    return li;
  }

  function renderList() {
    const term = els.search.value.trim().toLowerCase();
    els.list.replaceChildren();

    const shown = entries.filter((entry) => {
      const profile = profiles.get(entry.uid);
      const name = ((profile && profile.username) || "").toLowerCase();
      return !term || entry.uid.includes(term) || name.includes(term);
    });

    shown.forEach((entry) => els.list.appendChild(row(entry)));
    els.count.textContent = String(entries.length);
    els.empty.hidden = shown.length > 0;
    els.empty.textContent = entries.length ? "No matches." : "No one has a badge yet.";
  }

  els.search.addEventListener("input", renderList);

  /* ---------- Give ---------- */

  els.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearStatus();

    const picked = [...els.form.querySelectorAll('input[name="badge"]:checked')].map((input) => input.value);

    if (!target) { setStatus("error", "Type a username or player ID, then pick who you mean."); els.who.focus(); return; }
    if (!picked.length) { setStatus("error", "Pick at least one badge."); return; }

    const uid = target;
    const name = els.who.value.trim();
    els.submit.disabled = true;
    try {
      const { status, data } = await api("/api/owner/badges", { method: "POST", body: JSON.stringify({ uid, badges: picked }) });
      if (status === 403) { window.location.reload(); return; }
      if (data && data.ok === true) {
        setStatus("success", "Saved. " + name + " now has: " + data.badges.map((k) => BADGES[k].label).join(", ") + ".");
        els.form.reset();
        els.who.value = "";
        find();
        await refresh();
      } else {
        setStatus("error", (data && data.error) || "Couldn't save that. Try again.");
      }
    } finally {
      els.submit.disabled = false;
    }
  });

  /* ---------- Remove ---------- */

  async function removeBadge(uid, key) {
    const profile = profiles.get(uid);
    const who = profile && profile.username ? profile.username : "player " + uid;
    const what = key ? "the " + BADGES[key].label + " badge" : "ALL badges";
    if (!window.confirm("Remove " + what + " from " + who + "?")) return;

    clearStatus();
    const { status, data } = await api("/api/owner/badges/remove", {
      method: "POST",
      body: JSON.stringify(key ? { uid, badge: key } : { uid })
    });
    if (status === 403) { window.location.reload(); return; }
    if (data && data.ok === true) {
      setStatus("success", "Removed " + what + " from " + who + ".");
      await refresh();
    } else {
      setStatus("error", (data && data.error) || "Couldn't remove that. Try again.");
    }
  }

  init();
})();