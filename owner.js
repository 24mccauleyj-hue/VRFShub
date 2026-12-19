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
    beta:     { label: "Beta",      src: "assets/img/badges/beta.png" }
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
    idInput: $("give-id"),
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
    els.status.className = "login-status login-status--" + kind;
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
    const profile = data && data.ok === true
      ? { username: typeof data.username === "string" ? data.username.trim() : "", avatar: typeof data.avatar === "string" ? data.avatar.trim() : "" }
      : null;
    profiles.set(uid, profile);
    return profile;
  }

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
    els.pwSubmit.classList.add("is-loading");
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
      els.pwSubmit.classList.remove("is-loading");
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
    entries = data.entries.slice().sort((a, b) => a.uid.localeCompare(b.uid, undefined, { numeric: true }));
    renderList();
  }

  function chip(entry, key) {
    const info = BADGES[key];
    const button = document.createElement("button");
    button.type = "button";
    button.className = "owner-chip owner-chip--" + key;
    button.title = "Remove " + info.label;
    button.setAttribute("aria-label", "Remove " + info.label + " badge from " + entry.uid);

    const img = document.createElement("img");
    img.src = info.src;
    img.alt = "";
    img.width = 18;
    img.height = 18;

    const text = document.createElement("span");
    text.textContent = info.label;
    const x = document.createElement("b");
    x.textContent = "×";
    x.setAttribute("aria-hidden", "true");

    button.append(img, text, x);
    button.addEventListener("click", () => removeBadge(entry.uid, key));
    return button;
  }

  function row(entry) {
    const li = document.createElement("li");
    li.className = "owner-row";
    li.dataset.uid = entry.uid;

    const avatar = document.createElement("div");
    avatar.className = "owner-avatar";
    const img = document.createElement("img");
    img.alt = "";
    img.hidden = true;
    avatar.appendChild(img);

    const text = document.createElement("div");
    text.className = "owner-row__text";
    const name = document.createElement("strong");
    name.className = "owner-row__name";
    name.textContent = "Player " + entry.uid;
    const id = document.createElement("span");
    id.className = "owner-row__id";
    id.textContent = "ID " + entry.uid;
    text.append(name, id);

    const chips = document.createElement("div");
    chips.className = "owner-chips";
    entry.badges.forEach((key) => { if (BADGES[key]) chips.appendChild(chip(entry, key)); });

    const removeAll = document.createElement("button");
    removeAll.type = "button";
    removeAll.className = "owner-remove-all";
    removeAll.textContent = "Remove all";
    removeAll.addEventListener("click", () => removeBadge(entry.uid, null));

    li.append(avatar, text, chips, removeAll);

    // Fill in the real name and picture once the lookup comes back.
    lookupProfile(entry.uid).then((profile) => {
      if (!profile) return;
      if (profile.username) {
        name.textContent = profile.username;
        li.dataset.name = profile.username.toLowerCase();
      }
      const src = safeImageUrl(profile.avatar);
      if (src) { img.src = src; img.hidden = false; img.onerror = () => { img.hidden = true; }; }
    });
    return li;
  }

  function renderList() {
    const term = els.search.value.trim().toLowerCase();
    els.list.replaceChildren();

    const shown = entries.filter((entry) => {
      if (!term) return true;
      const profile = profiles.get(entry.uid);
      const name = profile && profile.username ? profile.username.toLowerCase() : "";
      return entry.uid.includes(term) || name.includes(term);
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

    const uid = els.idInput.value.trim();
    const picked = [...els.form.querySelectorAll('input[name="badge"]:checked')].map((input) => input.value);

    if (!UID_RE.test(uid)) { setStatus("error", "Enter a valid player ID (numbers only)."); els.idInput.focus(); return; }
    if (!picked.length) { setStatus("error", "Pick at least one badge."); return; }

    els.submit.disabled = true;
    els.submit.classList.add("is-loading");
    try {
      const { status, data } = await api("/api/owner/badges", { method: "POST", body: JSON.stringify({ uid, badges: picked }) });
      if (status === 403) { window.location.reload(); return; }
      if (data && data.ok === true) {
        const profile = await lookupProfile(uid);
        const who = profile && profile.username ? profile.username + " (" + uid + ")" : "player " + uid;
        setStatus("success", "Saved. " + who + " now has: " + data.badges.map((k) => BADGES[k].label).join(", ") + ".");
        els.idInput.value = "";
        els.form.querySelectorAll('input[name="badge"]').forEach((input) => { input.checked = false; });
        await refresh();
      } else {
        setStatus("error", (data && data.error) || "Couldn't save that. Try again.");
      }
    } finally {
      els.submit.disabled = false;
      els.submit.classList.remove("is-loading");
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