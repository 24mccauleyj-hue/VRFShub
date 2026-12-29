/* Owner dashboard: badges for players of the VR game FIRST KICK */
(() => {
  "use strict";
  const app = document.getElementById("owner-app");
  if (!app) return;

  const BADGES = { verified: "Verified", owner: "Owner", coowner: "Co-owner", bod: "BOD", developer: "Developer" };
  let people = [];

  function make(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function picture(key) {
    const img = make("img", "fk-pic");
    img.src = "assets/img/badges/fk-" + key + ".png";
    img.alt = BADGES[key];
    return img;
  }
  function field(id, label, placeholder, max) {
    const wrap = make("div");
    const l = make("label", "", label);
    l.htmlFor = id;
    const input = make("input");
    input.type = "text"; input.id = id; input.placeholder = placeholder; input.maxLength = max;
    input.autocomplete = "off"; input.spellcheck = false;
    wrap.append(l, input);
    return [wrap, input];
  }

  const card = make("section", "dash-panel fk");
  const form = make("form", "fk-form");
  form.noValidate = true;
  const [idBox, id] = field("fk-id", "Player ID", "B-972-152", 20);
  const [nameBox, name] = field("fk-name", "Name (so you remember who it is)", "Optional", 24);
  const picks = make("div", "fk-picks");
  picks.setAttribute("role", "group");
  picks.setAttribute("aria-label", "Badges");
  const status = make("p", "dash-status");
  status.setAttribute("role", "status");
  const list = make("ul", "fk-list");
  const empty = make("p", "dash-muted", "No player has a badge yet.");
  form.append(idBox, nameBox);
  card.append(make("h2", "", "FIRST KICK badges"), make("p", "dash-muted", "The player ID is in the game: menu, Profile. Tap a badge to give it, tap again to take it away."), form, picks, status, list, empty);
  app.append(card);

  const buttons = Object.keys(BADGES).map((key) => {
    const b = make("button", "fk-pick");
    b.type = "button";
    b.append(picture(key), make("span", "", BADGES[key]));
    b.onclick = () => change(id.value, key, b.getAttribute("aria-pressed") !== "true", name.value);
    picks.append(b);
    return [key, b];
  });

  const same = (text) => {
    const s = text.toUpperCase().replace(/[^0-9A-Z]/g, "");
    return s.length === 10 && s.startsWith("FK") ? s.slice(2) : s;
  };
  const find = () => people.find((p) => same(p.id) === same(id.value));

  function say(kind, text) {
    status.className = "dash-status dash-status--" + kind;
    status.textContent = text;
  }

  function draw() {
    const now = find();
    const ready = /^([A-Z]\d{6}|[0-9A-Z]{8})$/.test(same(id.value));
    for (const [key, b] of buttons) {
      b.disabled = !ready;
      b.setAttribute("aria-pressed", String(Boolean(now && now.badges.includes(key))));
    }
    empty.hidden = people.length > 0;
    list.replaceChildren(...people.map((p) => {
      const row = make("li");
      const who = make("button", "fk-who");
      who.type = "button";
      who.append(make("strong", "", p.name || "No name"), make("small", "", p.id));
      who.onclick = () => { id.value = p.id; name.value = p.name; status.textContent = ""; draw(); id.scrollIntoView({ block: "center", behavior: "smooth" }); };
      const has = make("span", "fk-has");
      p.badges.forEach((key) => { if (BADGES[key]) has.append(picture(key)); });
      row.append(who, has);
      return row;
    }));
  }

  async function api(body) {
    const headers = { Accept: "application/json", "X-Requested-With": "vrfs-hub" };
    if (body) headers["Content-Type"] = "application/json";
    try {
      const r = await fetch("/api/owner/firstkick", { method: body ? "POST" : "GET", headers, credentials: "same-origin", body: body && JSON.stringify(body) });
      if (r.status === 403) { window.location.reload(); return null; }
      return await r.json();
    } catch (_) {
      return null;
    }
  }

  async function load() {
    const data = await api();
    if (data && data.ok) people = data.people; else say("error", "Couldn't load the badges. Refresh to try again.");
    draw();
  }

  let busy = false;
  async function change(who, badge, on, label) {
    if (busy) return;
    busy = true;
    const data = await api({ id: who, badge, on, name: label });
    busy = false;
    if (!data || !data.ok) return say("error", (data && data.error) || "Couldn't save that. Try again.");
    people = people.filter((p) => p.id !== data.id);
    if (data.badges.length) people.unshift({ id: data.id, name: data.name, badges: data.badges });
    id.value = data.id;
    say("success", (data.name || data.id) + (on ? " now has the " : " no longer has the ") + BADGES[badge] + " badge.");
    draw();
  }

  id.addEventListener("input", () => {
    status.textContent = "";
    const now = find();
    if (now) name.value = now.name;
    if (/[01IO]/.test(same(id.value))) say("error", "Player IDs never have 0, 1, I or O in them. Check that letter.");
    draw();
  });
  form.addEventListener("submit", (event) => event.preventDefault());

  draw();
  // The dashboard is hidden until the owner password is entered.
  new MutationObserver(() => { if (!app.hidden) load(); }).observe(app, { attributes: true, attributeFilter: ["hidden"] });
  if (!app.hidden) load();
})();
