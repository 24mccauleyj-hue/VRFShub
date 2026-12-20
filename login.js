/* ==========================================================================
   VRFS Hub — log in / create account / log in with VRFS

   1. Username + password (the VRFS ID only picks the profile picture).
   2. VRFS login: type your player ID, confirm it's you, get a one-time code,
      set it as your VRFS username, press Check. The server does the checking.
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
    tabVrfs: $("tab-vrfs"),
    formLogin: $("form-login"),
    formSignup: $("form-signup"),
    formVrfs: $("form-vrfs"),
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
    vrfsIdForm: $("vrfs-id-form"),
    vrfsId: $("vrfs-id"),
    vrfsFind: $("vrfs-find"),
    vrfsConfirm: $("vrfs-confirm"),
    vrfsAvatar: $("vrfs-avatar"),
    vrfsAvatarFallback: $("vrfs-avatar-fallback"),
    vrfsName: $("vrfs-name"),
    vrfsUid: $("vrfs-uid"),
    vrfsYes: $("vrfs-yes"),
    vrfsNo: $("vrfs-no"),
    vrfsCode: $("vrfs-code"),
    vrfsCodeValue: $("vrfs-code-value"),
    vrfsCopy: $("vrfs-copy"),
    vrfsMeter: $("vrfs-meter"),
    vrfsTimer: $("vrfs-timer"),
    vrfsCheck: $("vrfs-check"),
    vrfsRestart: $("vrfs-restart"),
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
    const tabs = { login: els.tabLogin, signup: els.tabSignup, vrfs: els.tabVrfs };
    const forms = { login: els.formLogin, signup: els.formSignup, vrfs: els.formVrfs };
    for (const key of Object.keys(tabs)) {
      tabs[key].setAttribute("aria-selected", String(key === name));
      forms[key].hidden = key !== name;
    }
    clearStatus();
    if (name !== "vrfs") vrfsReset();
    const focusTarget = name === "signup" ? els.signupUser : name === "vrfs" ? els.vrfsId : els.loginUser;
    focusTarget.focus({ preventScroll: true });
  }

  els.tabLogin.addEventListener("click", () => showTab("login"));
  els.tabSignup.addEventListener("click", () => showTab("signup"));
  els.tabVrfs.addEventListener("click", () => showTab("vrfs"));

  /* ---------- Success ---------- */

  function finish(user, message) {
    setStatus("success", message);
    setTimeout(() => { window.location.href = "index.html"; }, REDIRECT_MS);
  }

  /* ---------- Log in (username + password) ---------- */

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

  /* ---------- Log in with VRFS ---------- */

  let vrfsUid = "";
  let vrfsChallenge = "";
  let vrfsEndsAt = 0;
  let vrfsTotal = 600;
  let vrfsTimerId = 0;

  function vrfsStep(step) {
    els.vrfsIdForm.hidden = step !== "id";
    els.vrfsConfirm.hidden = step !== "confirm";
    els.vrfsCode.hidden = step !== "code";
  }

  function vrfsStopTimer() {
    clearInterval(vrfsTimerId);
    vrfsTimerId = 0;
  }

  function vrfsReset() {
    vrfsStopTimer();
    vrfsUid = "";
    vrfsChallenge = "";
    els.vrfsCodeValue.textContent = "";
    vrfsStep("id");
  }

  function vrfsTick() {
    const left = Math.max(0, Math.ceil((vrfsEndsAt - Date.now()) / 1000));
    const minutes = Math.floor(left / 60);
    const seconds = String(left % 60).padStart(2, "0");
    els.vrfsTimer.textContent = minutes + ":" + seconds;
    els.vrfsMeter.style.transform = "scaleX(" + (left / vrfsTotal) + ")";
    if (left <= 0) {
      vrfsStopTimer();
      vrfsReset();
      setStatus("error", "That code expired. Enter your ID to get a new one.");
    }
  }

  els.vrfsIdForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearStatus();

    const uid = els.vrfsId.value.trim();
    if (!ID_RE.test(uid)) {
      setStatus("error", "Enter your numeric VRFS player ID. Usernames won't work here.");
      els.vrfsId.focus();
      return;
    }

    setBusy(els.vrfsFind, true);
    try {
      const { status, data } = await api("/api/lookup?uid=" + encodeURIComponent(uid));
      if (data && data.ok === true) {
        vrfsUid = uid;
        els.vrfsName.textContent = data.username || "Player " + uid;
        els.vrfsUid.textContent = uid;
        previewAvatar(els.vrfsAvatar, els.vrfsAvatarFallback, uid);
        vrfsStep("confirm");
        return;
      }
      setStatus("error", status === 404
        ? "No player found with that ID. Double-check the number."
        : (data && data.error) || "Something went wrong. Please try again.");
    } catch (err) {
      setStatus("error", err.message);
    } finally {
      setBusy(els.vrfsFind, false);
    }
  });

  els.vrfsNo.addEventListener("click", () => {
    clearStatus();
    vrfsReset();
    els.vrfsId.focus();
  });

  els.vrfsYes.addEventListener("click", async () => {
    clearStatus();
    setBusy(els.vrfsYes, true);
    try {
      const { data } = await api("/api/vrfs/start", { method: "POST", body: JSON.stringify({ uid: vrfsUid }) });
      if (data && data.ok === true && data.code) {
        vrfsChallenge = data.challenge;
        vrfsTotal = Number(data.expiresIn) || 600;
        vrfsEndsAt = Date.now() + vrfsTotal * 1000;
        els.vrfsCodeValue.textContent = data.code;
        els.vrfsCopy.textContent = "Copy";
        els.vrfsCopy.classList.remove("is-copied");
        vrfsStep("code");
        vrfsStopTimer();
        vrfsTick();
        vrfsTimerId = setInterval(vrfsTick, 1000);
        return;
      }
      setStatus("error", (data && data.error) || "Something went wrong. Please try again.");
    } catch (err) {
      setStatus("error", err.message);
    } finally {
      setBusy(els.vrfsYes, false);
    }
  });

  els.vrfsCopy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(els.vrfsCodeValue.textContent);
      els.vrfsCopy.textContent = "Copied";
      els.vrfsCopy.classList.add("is-copied");
      setTimeout(() => {
        els.vrfsCopy.textContent = "Copy";
        els.vrfsCopy.classList.remove("is-copied");
      }, 1600);
    } catch (_) {
      setStatus("error", "Couldn't copy. Select the code and copy it yourself.");
    }
  });

  els.vrfsCheck.addEventListener("click", async () => {
    clearStatus();
    setBusy(els.vrfsCheck, true);
    try {
      const { data } = await api("/api/vrfs/check", { method: "POST", body: JSON.stringify({ challenge: vrfsChallenge }) });
      if (data && data.ok === true && data.user) {
        vrfsStopTimer();
        finish(data.user, "You're in, " + data.user.username + ".");
        return;
      }
      if (data && data.expired) {
        vrfsReset();
        setStatus("error", data.error);
        return;
      }
      setStatus(data && data.pending ? "loading" : "error", (data && data.error) || "Something went wrong. Please try again.");
    } catch (err) {
      setStatus("error", err.message);
    } finally {
      setBusy(els.vrfsCheck, false);
    }
  });

  els.vrfsRestart.addEventListener("click", () => {
    clearStatus();
    vrfsReset();
    els.vrfsId.focus();
  });

  /* ---------- Logged in ---------- */

  function showAccount(user) {
    els.guest.hidden = true;
    els.account.hidden = false;
    els.accountName.textContent = user.username;
    els.accountId.textContent = user.uid;
    els.accountAvatar.alt = user.username + "'s profile picture";

    // VRFS logins use their real VRFS picture, so hide the "change picture" form.
    els.formAvatar.hidden = user.vrfs === true;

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