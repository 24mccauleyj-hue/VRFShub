/* ==========================================================================
   VRFS Hub: user badges

   Badges come from the server (/api/badges), which the owner dashboard edits.
   On the login page they show next to the name automatically.
   On any other page call:  VRFSBadges.attach(nameElement, playerId)

   Hover text:
     Verified  -> "This user is verified"
     Beta      -> "This user is a beta tester"
     Developer -> "This user is a developer"
   ========================================================================== */

(() => {
  "use strict";

  // Already loaded (for example by account.js): do nothing twice.
  if (window.VRFSBadges) return;

  const BADGE_DIR = "/assets/img/badges/";

  const BADGES = {
    dev:      { label: "Developer",        tip: "This user is a developer",   src: BADGE_DIR + "dev.png" },
    verified: { label: "Verified account", tip: "This user is verified",      src: BADGE_DIR + "verified.png" },
    beta:     { label: "Beta tester",      tip: "This user is a beta tester", src: BADGE_DIR + "beta.png" }
  };

  /* ---------- Styles (injected, so every page gets them) ---------- */

  function injectStyles() {
    if (document.getElementById("vrfs-badge-styles")) return;
    const style = document.createElement("style");
    style.id = "vrfs-badge-styles";
    style.textContent = `
.user-badges {
  display: inline-flex;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  gap: .4rem;
  margin-left: .5rem;
  vertical-align: middle;
  flex: none;
  line-height: 0;
  white-space: nowrap;
}
.user-badges .user-badge {
  position: relative;
  display: block;
  width: 1.6rem;
  height: 1.6rem;
  flex: none;
  cursor: help;
  outline: 0;
}
.user-badges .user-badge img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  filter: drop-shadow(0 1px 4px rgba(0,0,0,.45));
  transition: transform .18s;
}
.user-badges .user-badge:hover img,
.user-badges .user-badge:focus-visible img { transform: scale(1.15); }
.user-badges .user-badge:focus-visible { outline: 2px solid #fff; outline-offset: 3px; border-radius: 50%; }

/* Hover text (above the badge) */
.user-badges .user-badge::after {
  content: attr(data-label);
  position: absolute;
  left: 50%;
  bottom: calc(100% + .5rem);
  padding: .4rem .65rem;
  border: 1px solid rgba(255,255,255,.2);
  border-radius: 8px;
  background: rgba(10,10,12,.96);
  color: #fff;
  font: 600 .72rem/1 var(--font-body, "Inter", system-ui, sans-serif);
  letter-spacing: 0;
  text-transform: none;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transform: translate(-50%, 4px);
  transition: opacity .15s, transform .15s;
  z-index: 50;
}
.user-badges .user-badge:hover::after,
.user-badges .user-badge:focus-visible::after { opacity: 1; transform: translate(-50%, 0); }

/* Hover text under the badge (used in the header so it isn't cut off at the top) */
.user-badges.user-badges--below .user-badge::after { bottom: auto; top: calc(100% + .5rem); transform: translate(-50%, -4px); }
.user-badges.user-badges--below .user-badge:hover::after,
.user-badges.user-badges--below .user-badge:focus-visible::after { transform: translate(-50%, 0); }

@media (prefers-reduced-motion: reduce) {
  .user-badges .user-badge img, .user-badges .user-badge::after { transition: none; }
}
`;
    document.head.appendChild(style);
  }
  injectStyles();

  /* ---------- Load the badge list once per page ---------- */

  let map = {};
  let loaded = false;

  const ready = fetch("/api/badges", {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    cache: "no-store"
  })
    .then((response) => response.json())
    .then((data) => {
      if (data && data.ok === true && data.badges && typeof data.badges === "object") map = data.badges;
    })
    .catch(() => { /* server unreachable: no badges shown */ })
    .finally(() => { loaded = true; });

  function badgesFor(uid) {
    const list = map[String(uid).trim()];
    return Array.isArray(list) ? list.filter((key) => BADGES[key]) : [];
  }

  /* ---------- Render ----------
     opts.below     : show the hover text under the badge
     opts.focusable : false when the badges sit inside a button */

  function render(uid, opts = {}) {
    const keys = badgesFor(uid);
    if (!keys.length) return null;

    const wrap = document.createElement("span");
    wrap.className = "user-badges" + (opts.below ? " user-badges--below" : "");
    wrap.dataset.uid = String(uid).trim();
    wrap.dataset.keys = keys.join(",");

    keys.forEach((key) => {
      const info = BADGES[key];
      const badge = document.createElement("span");
      badge.className = "user-badge user-badge--" + key;
      badge.dataset.label = info.tip;
      if (opts.focusable !== false) badge.tabIndex = 0;
      badge.setAttribute("role", "img");
      badge.setAttribute("aria-label", info.tip);

      const img = document.createElement("img");
      img.src = info.src;
      img.alt = "";
      img.width = 26;
      img.height = 26;
      img.decoding = "async";
      badge.appendChild(img);
      wrap.appendChild(badge);
    });
    return wrap;
  }

  /** Put the badges at the end of a name element (replaces any old ones). */
  function attach(nameEl, uid, opts = {}) {
    if (!nameEl) return;
    if (!loaded) {
      ready.then(() => attach(nameEl, uid, opts));
      return;
    }
    const existing = nameEl.querySelector(":scope > .user-badges");
    const wanted = String(uid).trim();
    const el = render(wanted, opts);

    if (!el) {
      if (existing) existing.remove();
      return;
    }
    if (existing && existing.dataset.uid === wanted && existing.dataset.keys === el.dataset.keys) return;
    if (existing) existing.remove();
    nameEl.appendChild(el);
  }

  /* ---------- Login page: follow the profile blocks automatically ---------- */

  const PREFIXES = ["done", "already"];

  function sync(prefix) {
    const nameEl = document.getElementById(prefix + "-name");
    const idEl = document.getElementById(prefix + "-id");
    if (!nameEl || !idEl) return;
    const uid = idEl.textContent.trim();
    if (!uid) {
      const old = nameEl.querySelector(":scope > .user-badges");
      if (old) old.remove();
      return;
    }
    attach(nameEl, uid);
  }

  function watchLoginProfiles() {
    PREFIXES.forEach((prefix) => {
      const nameEl = document.getElementById(prefix + "-name");
      const idEl = document.getElementById(prefix + "-id");
      if (!nameEl || !idEl) return;

      const observer = new MutationObserver(() => sync(prefix));
      observer.observe(nameEl, { childList: true, characterData: true });
      observer.observe(idEl, { childList: true, characterData: true, subtree: true });
      sync(prefix);
    });
  }

  window.VRFSBadges = { attach, render, badgesFor, BADGES, ready };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watchLoginProfiles);
  } else {
    watchLoginProfiles();
  }
})();