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
    verified: { label: "Verified", tip: "This user is verified",      src: BADGE_DIR + "verified.png" },
    beta:     { label: "Beta tester",      tip: "This user is a beta tester", src: BADGE_DIR + "beta.png" }
  };

  /* ---------- Styles (injected, so every page gets them) ---------- */

  function injectStyles() {
    if (document.getElementById("vrfs-badge-styles")) return;
    const style = document.createElement("style");
    style.id = "vrfs-badge-styles";
    style.textContent = `
.user-badges { display:inline-flex; align-items:center; gap:2px; margin-left:.4rem; vertical-align:middle; flex:none; line-height:0; white-space:nowrap; }
.user-badges .user-badge { position:relative; display:grid; place-items:center; width:1.25rem; height:1.25rem; flex:none; border-radius:5px; outline:0; cursor:default; }
.user-badges .user-badge img { display:block; width:100%; height:100%; object-fit:contain; }
.user-badges .user-badge:hover { background:rgba(255,255,255,.1); }
.user-badges .user-badge:focus-visible { outline:2px solid #fff; outline-offset:1px; }
/* Cancel the older glow and zoom from login.css */
.user-badges .user-badge img,
.user-badges .user-badge:hover img,
.user-badges .user-badge:focus-visible img { filter:none; transform:none; transition:none; }
.user-badges .user-badge::after { border:0; }

/* Name on hover */
.user-badges .user-badge::after { content:attr(data-name); position:absolute; left:50%; bottom:calc(100% + 6px); transform:translateX(-50%); padding:6px 8px; border-radius:6px; background:#111214; color:#f2f3f5; font:500 12px/1 var(--font-body, "Inter", system-ui, sans-serif); letter-spacing:0; text-transform:none; white-space:nowrap; pointer-events:none; opacity:0; transition:opacity .1s; z-index:50; }
.user-badges .user-badge:hover::after,
.user-badges .user-badge:focus-visible::after { opacity:1; }
.user-badges.user-badges--below .user-badge::after { bottom:auto; top:calc(100% + 6px); }

/* Name box in the header */
.account__row .user-badges .user-badge { width:1.1rem; height:1.1rem; }

/* Account menu: each badge with its name written out */
.account__badges .user-badges { display:flex; flex-wrap:wrap; gap:6px; margin:0; }
.account__badges .user-badges .user-badge { display:flex; align-items:center; gap:6px; width:auto; height:28px; padding:0 9px 0 7px; border:1px solid rgba(255,255,255,.12); border-radius:7px; background:rgba(255,255,255,.05); }
.account__badges .user-badges .user-badge img { width:16px; height:16px; }
.account__badges .user-badges .user-badge::after { position:static; transform:none; padding:0; background:none; opacity:1; }
`;
    document.head.appendChild(style);
  }
  injectStyles();

  /* ---------- Same size for every badge ----------
     Cuts the empty space off each picture, so they all fill the same box. */

  const trimmed = {};

  function trim(src) {
    if (!trimmed[src]) {
      trimmed[src] = new Promise((resolve) => {
        const source = new Image();
        source.onerror = () => resolve(src);
        source.onload = () => {
          try {
            const w = source.naturalWidth;
            const h = source.naturalHeight;
            const full = document.createElement("canvas");
            full.width = w;
            full.height = h;
            const ctx = full.getContext("2d");
            ctx.drawImage(source, 0, 0);
            const pixels = ctx.getImageData(0, 0, w, h).data;

            let left = w, top = h, right = -1, bottom = -1;
            for (let y = 0; y < h; y += 1) {
              for (let x = 0; x < w; x += 1) {
                if (pixels[(y * w + x) * 4 + 3] > 20) {
                  left = Math.min(left, x);
                  right = Math.max(right, x);
                  top = Math.min(top, y);
                  bottom = Math.max(bottom, y);
                }
              }
            }
            if (right < 0) return resolve(src);

            const cw = right - left + 1;
            const ch = bottom - top + 1;
            const side = Math.max(cw, ch);
            const out = document.createElement("canvas");
            out.width = out.height = Math.min(side, 128);
            const scale = out.width / side;
            out.getContext("2d").drawImage(source, left, top, cw, ch,
              (side - cw) / 2 * scale, (side - ch) / 2 * scale, cw * scale, ch * scale);
            resolve(out.toDataURL("image/png"));
          } catch (_) {
            resolve(src);
          }
        };
        source.src = src;
      });
    }
    return trimmed[src];
  }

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
      badge.dataset.name = info.label;
      if (opts.focusable !== false) badge.tabIndex = 0;
      badge.setAttribute("role", "img");
      badge.setAttribute("aria-label", info.tip);

      const img = document.createElement("img");
      trim(info.src).then((url) => { img.src = url; });
      img.alt = "";
      img.width = 20;
      img.height = 20;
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
