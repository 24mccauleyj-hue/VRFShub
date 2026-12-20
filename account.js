/* ==========================================================================
   VRFS Hub — account chip in the header
   Signed out: "Log in" button.
   Signed in:  picture, username + badges (in one row), ID, and a menu with
               "Log out" and, under it, "Owner dash" (shown to everyone;
               the dashboard itself needs the owner password).
   Always:     a "Discord" button next to it.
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
.account-discord { gap: .45rem; }
.account-discord svg { width: 16px; height: 16px; flex: none; }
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

  /* ---------- Discord button ---------- */

  function renderDiscord() {
    const link = el("a", "account-login account-discord");
    link.href = "https://discord.gg/ESCVzK8Gk";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", "Join our Discord (opens in a new tab)");
    link.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.292a.074.074 0 0 1 .078-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .079.009c.12.1.246.199.373.293a.077.077 0 0 1-.007.128 12.3 12.3 0 0 1-1.873.891.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.029 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.06.06 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg><span>Discord</span>';
    end.insertBefore(link, end.firstChild);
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

    // Owner dash: for everyone, under Log out. The page needs the owner password.
    const owner = el("a", "account__logout account__owner", "Owner dash");
    owner.href = "/owner";

    menu.append(who, badgeRow, logout, owner);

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

    return { row, badgeRow };
  }

  /* ---------- Start ---------- */

  (async function start() {
    renderDiscord();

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

    // Show the chip (with the Owner dash button) straight away, then add badges.
    const ui = renderLoggedIn(user);

    const badges = await getBadges();
    if (badges) {
      await badges.ready;
      badges.attach(ui.row, user.uid, { below: true, focusable: false });
      badges.attach(ui.badgeRow, user.uid);
    }
  })();
})();
