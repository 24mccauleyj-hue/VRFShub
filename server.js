/* ==========================================================================
   VRFS Hub — account chip in the header
   Signed out: "Log in" button.
   Signed in:  picture, username + badges (in one row), ID, and a menu with
               "Log out" and, under it, "Owner dash" (owner / developers only).
   Works on any page with a .hub-header (add one script tag).
   ========================================================================== */

(() => {
  "use strict";

  const header = document.querySelector(".hub-header");
  if (!header) return;

  const sound = document.getElementById("sound-toggle");
  const end = document.createElement("div");
  end.className = "hub-header__end";
  header.insertBefore(end, sound);
  if (sound) end.appendChild(sound);

  /* ---------- Small extra styles ---------- */

  const style = document.createElement("style");
  style.textContent = `
.account__chip { max-width: 380px; }
.account__text { min-width: 0; }
.account__row { display: flex; flex-direction: row; flex-wrap: nowrap; align-items: center; min-width: 0; }
.account__row .account__name { flex: 0 1 auto; min-width: 0; }
.account__row .user-badges { margin-left: .45rem; }
.account__menu { min-width: 240px; }
.account__badges { display: flex; margin: 0 0 .75rem; }
.account__badges:empty { display: none; }
.account__badges .user-badges { margin-left: 0; }
.account__owner { display: block; margin: .5rem 0 0; text-align: center; text-decoration: none; line-height: 1.2; }
`;
  document.head.appendChild(style);

  /* ---------- Helpers ---------- */

  function safeImageUrl(raw) {
    try {
      const url = new URL(raw, window.location.origin);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /** Get window.VRFSBadges, loading badges.js if this page doesn't include it. */
  function getBadges() {
    return new Promise((resolve) => {
      const finish = () => resolve(window.VRFSBadges || null);
      if (window.VRFSBadges) return finish();

      if (document.querySelector('script[src$="badges.js"]')) {
        // The page already loads it (deferred). Wait for it to run.
        let tries = 0;
        const timer = setInterval(() => {
          tries += 1;
          if (window.VRFSBadges || tries > 60) {
            clearInterval(timer);
            finish();
          }
        }, 50);
        return;
      }

      const script = document.createElement("script");
      script.src = "/badges.js";
      script.onload = finish;
      script.onerror = finish;
      document.head.appendChild(script);
    });
  }

  async function ownerUnlocked() {
    try {
      const response = await fetch("/api/owner/check", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        cache: "no-store"
      });
      const data = await response.json();
      return !!(data && data.owner === true);
    } catch (_) {
      return false;
    }
  }

  /* ---------- Signed out ---------- */

  function renderLoggedOut() {
    const link = el("a", "account-login", "Log in");
    link.href = "login.html";
    end.insertBefore(link, end.firstChild);
  }

  /* ---------- Signed in ---------- */

  function renderLoggedIn(user) {
    const wrap = el("div", "account");

    const chip = el("button", "account__chip");
    chip.type = "button";
    chip.setAttribute("aria-haspopup", "true");
    chip.setAttribute("aria-expanded", "false");
    chip.setAttribute("aria-controls", "account-menu");

    const avatar = el("span", "account__avatar");
    const src = safeImageUrl(user.avatar);
    const letter = () => avatar.replaceChildren(document.createTextNode((user.username || "?").charAt(0).toUpperCase()));
    if (src) {
      const img = document.createElement("img");
      img.alt = "";
      img.width = 34;
      img.height = 34;
      img.addEventListener("error", letter);
      img.src = src;
      avatar.appendChild(img);
    } else {
      letter();
    }

    // Name + badges sit in one row (badges are added once they load)
    const row = el("span", "account__row");
    row.append(el("b", "account__name", user.username));

    const text = el("span", "account__text");
    text.append(row, el("small", "account__id", "ID " + user.uid));

    const chevron = el("span", "account__chevron");
    chevron.setAttribute("aria-hidden", "true");

    chip.append(avatar, text, chevron);

    const menu = el("div", "account__menu");
    menu.id = "account-menu";
    menu.hidden = true;
    const who = el("p", "account__who");
    who.append("Signed in as ", el("strong", null, user.username));
    const badgeRow = el("div", "account__badges");
    const logout = el("button", "account__logout", "Log out");
    logout.type = "button";
    menu.append(who, badgeRow, logout);

    function setOpen(open) {
      menu.hidden = !open;
      chip.setAttribute("aria-expanded", String(open));
    }

    chip.addEventListener("click", () => setOpen(menu.hidden));
    document.addEventListener("click", (event) => { if (!wrap.contains(event.target)) setOpen(false); });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !menu.hidden) {
        setOpen(false);
        chip.focus();
      }
    });

    logout.addEventListener("click", async () => {
      logout.disabled = true;
      try {
        await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
      } catch (_) {
        /* reload shows the real state */
      }
      window.location.reload();
    });

    wrap.append(chip, menu);
    end.insertBefore(wrap, end.firstChild);

    return { row, badgeRow, menu, logout };
  }

  /* ---------- Start ---------- */

  (async function start() {
    let user = null;
    try {
      const response = await fetch("/api/session", { credentials: "same-origin", headers: { Accept: "application/json" } });
      const data = await response.json();
      if (data && data.ok === true && data.user) user = data.user;
    } catch (_) {
      /* treated as logged out */
    }

    if (!user) {
      renderLoggedOut();
      return;
    }

    // Show the chip straight away, then add badges and the owner button.
    const ui = renderLoggedIn(user);

    const [badges, unlocked] = await Promise.all([getBadges(), ownerUnlocked()]);

    let isDev = false;
    if (badges) {
      await badges.ready;
      badges.attach(ui.row, user.uid, { below: true, focusable: false });
      badges.attach(ui.badgeRow, user.uid);
      isDev = badges.badgesFor(user.uid).includes("dev");
    }

    if (unlocked || isDev) {
      const owner = el("a", "account__logout account__owner", "Owner dash");
      owner.href = "/owner";
      ui.menu.appendChild(owner); // under the Log out button
    }
  })();
})();
