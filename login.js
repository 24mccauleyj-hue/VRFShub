/* ==========================================================================
   VRFS Hub — log in / create account

   Username + password. The VRFS ID a person types is only used to pick the
   profile picture. The server checks everything; this file drives the page.
   ========================================================================== */

(() => {
  "use strict";

  const USERNAME_RE = /^[A-Za-z0-9_.-]{3,20}$/;
  const ID_RE = /^\d{1,20}$/;
  const AVATAR_BASE = "https://userpic.vrfs.org/avatar/avatar-pics/";
  const PASSWORD_MIN = 8;
  const PASSWORD_MAX = 128;
  const REDIRECT_MS = 700;

  const $ = (id) => document.getElementById(id);

  const els = {
    guest: $("panel-guest"),
    account: $("panel-account"),
    status: $("login-status"),
    tabLogin: $("tab-login"),
    tabSignup: $("tab-signup"),
    formLogin: $("form-login"),
    formSignup: $("form-signup"),
    loginUser: $("login-username"),
    loginPass: $("login-password"),
    loginSubmit: $("login-submit"),
    signupUser: $("signup-username"),
    signupPass: $("signup-password"),
    signupConfirm: $("signup-confirm"),
    signupPfp: $("signup-pfp"),
    signupAvatar: $("signup-avatar"),
    signupFallback: $("signup-fallback"),
    signupSubmit: $("signup-submit"),
    accountAvatar: $("account-avatar"),
    accountFallback: $("account-fallback"),
    accountName: $("account-name"),
    accountId: $("account-id"),
    formAvatar: $("form-avatar"),
    avatarPfp: $("avatar-pfp"),
    avatarSubmit: $("avatar-submit"),
    logout: $("logout-btn")
  };

  /* ---------- Helpers ---------- */

  async function api(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const headers = { Accept: "application/json" };
    if (options.body) headers["Content-Type"] = "application/json";

    try {
      const response = await fetch(path, { ...options, headers, credentials: "same-origin", signal: controller.signal });
      let data = null;
      try {
        data = await response.json();
      } catch (_) {
        /* not JSON */
      }
      return { status: response.status, data };
    } catch (err) {
      throw new Error(err && err.name === "AbortError"
        ? "That took too long. Please try again."
        : "We couldn't reach the server. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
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

  function setBusy(button, busy) {
    button.disabled = busy;
    button.classList.toggle("is-loading", busy);
    button.setAttribute("aria-busy", String(busy));
  }

  function safeImageUrl(raw) {
    try {
      const url = new URL(raw, window.location.origin);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  /** Show the picture for an ID in an <img>, or the silhouette if it can't load. */
  function previewAvatar(img, fallback, rawId) {
    const id = String(rawId || "").trim();
    const showFallback = () => { img.hidden = true; fallback.hidden = false; };
    if (!ID_RE.test(id)) {
      img.removeAttribute("src");
      showFallback();
      return;
    }
    img.onload = () => { img.hidden = false; fallback.hidden = true; };
    img.onerror = showFallback;
    img.src = AVATAR_BASE + id + ".png";
  }

  function debounce(fn, ms) {
    let timer = 0;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  }

  /* ---------- Tabs ---------- */

  function showTab(name) {
    const signup = name === "signup";
    els.tabLogin.setAttribute("aria-selected", String(!signup));
    els.tabSignup.setAttribute("aria-selected", String(signup));
    els.formLogin.hidden = signup;
    els.formSignup.hidden = !signup;
    clearStatus();
    (signup ? els.signupUser : els.loginUser).focus({ preventScroll: true });
  }

  els.tabLogin.addEventListener("click", () => showTab("login"));
  els.tabSignup.addEventListener("click", () => showTab("signup"));

  /* ---------- Success ---------- */

  function finish(user, message) {
    setStatus("success", message);
    setTimeout(() => { window.location.href = "index.html"; }, REDIRECT_MS);
  }

  /* ---------- Log in ---------- */

  els.formLogin.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearStatus();

    const username = els.loginUser.value.trim();
    const password = els.loginPass.value;
    if (!username || !password) {
      setStatus("error", "Enter your username and password.");
      (username ? els.loginPass : els.loginUser).focus();
      return;
    }

    setBusy(els.loginSubmit, true);
    try {
      const { data } = await api("/api/login", { method: "POST", body: JSON.stringify({ username, password }) });
      els.loginPass.value = "";
      if (data && data.ok === true && data.user) {
        finish(data.user, "Welcome back, " + data.user.username + ".");
        return;
      }
      setStatus("error", (data && data.error) || "Something went wrong. Please try again.");
    } catch (err) {
      setStatus("error", err.message);
    } finally {
      setBusy(els.loginSubmit, false);
    }
  });

  /* ---------- Create account ---------- */

  els.signupPfp.addEventListener("input", debounce(() => {
    previewAvatar(els.signupAvatar, els.signupFallback, els.signupPfp.value);
  }, 350));

  els.formSignup.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearStatus();

    const username = els.signupUser.value.trim();
    const password = els.signupPass.value;
    const again = els.signupConfirm.value;
    const pfpId = els.signupPfp.value.trim();

    const problem = (message, field) => { setStatus("error", message); field.focus(); };
    if (!USERNAME_RE.test(username)) return problem("Usernames are 3 to 20 characters: letters, numbers, dots, dashes and underscores.", els.signupUser);
    if (password.length < PASSWORD_MIN) return problem("Use at least " + PASSWORD_MIN + " characters for your password.", els.signupPass);
    if (password.length > PASSWORD_MAX) return problem("Use at most " + PASSWORD_MAX + " characters for your password.", els.signupPass);
    if (password !== again) return problem("The two passwords don't match.", els.signupConfirm);
    if (!ID_RE.test(pfpId)) return problem("Enter the numeric VRFS ID whose picture you want. Usernames won't work here.", els.signupPfp);

    setBusy(els.signupSubmit, true);
    try {
      const { data } = await api("/api/signup", { method: "POST", body: JSON.stringify({ username, password, pfpId }) });
      if (data && data.ok === true && data.user) {
        els.signupPass.value = "";
        els.signupConfirm.value = "";
        finish(data.user, "Account created. Welcome, " + data.user.username + ".");
        return;
      }
      setStatus("error", (data && data.error) || "Something went wrong. Please try again.");
    } catch (err) {
      setStatus("error", err.message);
    } finally {
      setBusy(els.signupSubmit, false);
    }
  });

  /* ---------- Logged in ---------- */

  function showAccount(user) {
    els.guest.hidden = true;
    els.account.hidden = false;
    els.accountName.textContent = user.username;
    els.accountId.textContent = user.uid;
    els.accountAvatar.alt = user.username + "'s profile picture";

    const src = safeImageUrl(user.avatar);
    els.accountAvatar.hidden = false;
    els.accountFallback.hidden = true;
    els.accountAvatar.onerror = () => { els.accountAvatar.hidden = true; els.accountFallback.hidden = false; };
    if (src) els.accountAvatar.src = src;
    else els.accountAvatar.onerror();
  }

  els.formAvatar.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearStatus();

    const pfpId = els.avatarPfp.value.trim();
    if (!ID_RE.test(pfpId)) {
      setStatus("error", "Enter the numeric VRFS ID whose picture you want.");
      els.avatarPfp.focus();
      return;
    }

    setBusy(els.avatarSubmit, true);
    try {
      const { data } = await api("/api/account/avatar", { method: "POST", body: JSON.stringify({ pfpId }) });
      if (data && data.ok === true && data.user) {
        showAccount(data.user);
        els.avatarPfp.value = "";
        setStatus("success", "Picture saved.");
        return;
      }
      setStatus("error", (data && data.error) || "Something went wrong. Please try again.");
    } catch (err) {
      setStatus("error", err.message);
    } finally {
      setBusy(els.avatarSubmit, false);
    }
  });

  els.logout.addEventListener("click", async () => {
    setBusy(els.logout, true);
    try {
      await api("/api/logout", { method: "POST" });
    } catch (_) {
      /* reload shows the real state */
    }
    window.location.reload();
  });

  (async function init() {
    try {
      const { data } = await api("/api/session");
      if (data && data.ok === true && data.user) showAccount(data.user);
    } catch (_) {
      /* not logged in, or the server is unreachable: show the normal form */
    }
  })();
})();