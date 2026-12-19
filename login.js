/* ==========================================================================
   VRFS Hub — log in

   Two ways in:
     1. VR code:  ID → confirm it's you → set your in-game name to the code → check
     2. Password: ID → confirm it's you → "Use my password"
   After a VR login you can set a password so you don't need VR again.

   The server makes the code, looks up the username, checks passwords and
   starts the session. This file only drives the page.
   ========================================================================== */

(() => {
  "use strict";

  const ID_PATTERN = /^\d{1,20}$/;
  const REDIRECT_AFTER_MS = 1800;
  const PASSWORD_MIN = 8;
  const PASSWORD_MAX = 128;

  const $ = (id) => document.getElementById(id);

  const els = {
    stepper: $("login-stepper"),
    steps: [...document.querySelectorAll("#login-stepper li")],
    panels: {
      id: $("step-id"),
      confirm: $("step-confirm"),
      code: $("step-code"),
      done: $("step-done"),
      already: $("step-already"),
      password: $("step-password")
    },
    status: $("login-status"),
    idForm: $("id-form"),
    idInput: $("login-id"),
    idSubmit: $("id-submit"),
    confirmYes: $("confirm-yes"),
    confirmNo: $("confirm-no"),
    confirmPassword: $("confirm-password"),
    pwLoginForm: $("pwlogin-form"),
    pwLoginInput: $("pwlogin-input"),
    pwLoginSubmit: $("pwlogin-submit"),
    codeValue: $("code-value"),
    copyCode: $("copy-code"),
    meter: $("code-meter"),
    timer: $("code-timer"),
    checkBtn: $("check-btn"),
    restart: $("restart"),
    doneSetPw: $("done-setpw"),
    doneHint: $("done-hint"),
    alreadySetPw: $("already-setpw"),
    logout: $("logout-btn"),
    setpwForm: $("setpw-form"),
    setpwTitle: $("setpw-title"),
    setpwCurrentWrap: $("setpw-current-wrap"),
    setpwCurrent: $("setpw-current"),
    setpwNew: $("setpw-new"),
    setpwConfirm: $("setpw-confirm"),
    setpwSubmit: $("setpw-submit"),
    setpwCancel: $("setpw-cancel")
  };

  /* Who is logged in right now (filled after a login, or from /api/session). */
  let account = { user: null, method: "vr", hasPassword: false };
  let returnTo = "already"; // where "Cancel" / "Save" goes back to

  /* ---------- Errors and messages ---------- */

  class LoginError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }

  const MESSAGES = {
    empty: "Type your player ID to get started.",
    invalid: "That doesn't look like a player ID. Player IDs are numbers only, so usernames won't work.",
    not_found: "No player found with that ID. Double-check the number and try again.",
    no_username: "That ID exists, but VRFS isn't giving us a username for it right now, so it can't be used to log in. Try again in a moment.",
    network: "We couldn't reach the server. Check your connection and try again in a moment.",
    timeout: "That took too long. Please try again.",
    rate_limited: "Too many login attempts. Please wait a few minutes and try again.",
    unavailable: "The VRFS service couldn't be reached. Try again in a moment.",
    unknown: "Something went wrong. Please try again."
  };

  /* ---------- Small helpers ---------- */

  async function api(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const headers = { Accept: "application/json" };
    if (options.body) headers["Content-Type"] = "application/json";

    try {
      const response = await fetch(path, {
        ...options,
        headers,
        credentials: "same-origin",
        signal: controller.signal
      });
      let data = null;
      try {
        data = await response.json();
      } catch (_) {
        /* not JSON */
      }
      return { status: response.status, data };
    } catch (err) {
      throw new LoginError(err && err.name === "AbortError" ? "timeout" : "network");
    } finally {
      clearTimeout(timer);
    }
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

  function setStatus(kind, content) {
    els.status.hidden = false;
    els.status.className = "login-status login-status--" + kind;
    els.status.replaceChildren(...(Array.isArray(content) ? content : [document.createTextNode(content)]));
  }

  function clearStatus() {
    els.status.hidden = true;
    els.status.replaceChildren();
  }

  function setBusy(button, busy) {
    button.disabled = busy;
    button.classList.toggle("is-loading", busy);
    button.setAttribute("aria-busy", String(busy));
  }

  /** Fill a profile block. A missing username shows "Player <id>". */
  function renderProfile(prefix, player) {
    const img = $(prefix + "-avatar");
    const fallback = $(prefix + "-fallback");
    const name = player.username || "Player " + player.uid;
    $(prefix + "-name").textContent = name;
    $(prefix + "-id").textContent = player.uid;
    img.alt = name + "'s profile picture";

    const showFallback = () => {
      img.hidden = true;
      fallback.hidden = false;
    };
    img.hidden = false;
    fallback.hidden = true;
    img.onerror = showFallback;

    const src = safeImageUrl(player.avatar);
    if (src) img.src = src;
    else {
      img.removeAttribute("src");
      showFallback();
    }
  }

  /* ---------- Steps ---------- */

  const STEP_INDEX = { id: 0, confirm: 0, code: 1, done: 3 };

  function showStep(name) {
    Object.entries(els.panels).forEach(([key, panel]) => { panel.hidden = key !== name; });

    els.stepper.hidden = name === "already" || name === "password";
    const active = STEP_INDEX[name];
    els.steps.forEach((item, index) => {
      item.classList.toggle("is-done", index < active);
      item.classList.toggle("is-active", index === active);
    });

    const focusTarget = { id: els.idInput, confirm: els.confirmYes, code: els.checkBtn, password: els.setpwNew }[name];
    if (focusTarget) requestAnimationFrame(() => focusTarget.focus({ preventScroll: true }));
  }

  function refreshPasswordButtons() {
    const label = account.hasPassword ? "Change password" : "Set a password";
    els.doneSetPw.textContent = label;
    els.alreadySetPw.textContent = label;
  }

  /** Show the "you're in" step. offerPassword is true after a VR login. */
  function showDone(user, offerPassword) {
    stopTimer();
    challenge = null;
    renderProfile("done", user);
    refreshPasswordButtons();
    els.doneSetPw.hidden = !offerPassword;
    els.doneHint.textContent = offerPassword
      ? (account.hasPassword
        ? "You can change your in-game name back now."
        : "Set a password to skip the VR code next time. You can change your in-game name back now.")
      : "Taking you to the hub…";
    showStep("done");
    if (!offerPassword) setTimeout(() => { window.location.href = "index.html"; }, REDIRECT_AFTER_MS);
  }

  /* ---------- Step 1: find the player ---------- */

  let pendingPlayer = null;

  async function findPlayer(uid) {
    const { status, data } = await api("/api/lookup?uid=" + encodeURIComponent(uid));

    if (data && data.ok === true) {
      return {
        uid: data.uid != null ? String(data.uid) : uid,
        username: typeof data.username === "string" ? data.username.trim() : "",
        avatar: typeof data.avatar === "string" ? data.avatar.trim() : ""
      };
    }
    if (status === 400) throw new LoginError("invalid");
    if (status === 404 || (data && data.ok === false)) throw new LoginError("not_found");
    throw new LoginError("network");
  }

  els.idForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const value = els.idInput.value.trim();
    clearStatus();
    els.idInput.removeAttribute("aria-invalid");

    if (!value || !ID_PATTERN.test(value)) {
      els.idInput.setAttribute("aria-invalid", "true");
      setStatus("error", value ? MESSAGES.invalid : MESSAGES.empty);
      els.idInput.focus();
      return;
    }

    setBusy(els.idSubmit, true);
    try {
      pendingPlayer = await findPlayer(value);
      renderProfile("confirm", pendingPlayer);
      resetPasswordLogin();
      showStep("confirm");
    } catch (err) {
      setStatus("error", MESSAGES[err.code] || MESSAGES.unknown);
    } finally {
      setBusy(els.idSubmit, false);
    }
  });

  els.idInput.addEventListener("input", () => els.idInput.removeAttribute("aria-invalid"));

  /* ---------- Step 2a: password login ---------- */

  function resetPasswordLogin() {
    els.pwLoginForm.hidden = true;
    els.pwLoginInput.value = "";
  }

  els.confirmPassword.addEventListener("click", () => {
    clearStatus();
    els.pwLoginForm.hidden = !els.pwLoginForm.hidden;
    if (!els.pwLoginForm.hidden) els.pwLoginInput.focus();
  });

  els.pwLoginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!pendingPlayer) return;
    clearStatus();

    const password = els.pwLoginInput.value;
    if (!password) {
      setStatus("error", "Type your password.");
      els.pwLoginInput.focus();
      return;
    }

    setBusy(els.pwLoginSubmit, true);
    try {
      const { data } = await api("/api/login/password", {
        method: "POST",
        body: JSON.stringify({ uid: pendingPlayer.uid, password })
      });
      els.pwLoginInput.value = "";

      if (data && data.ok === true && data.user) {
        account = { user: data.user, method: "password", hasPassword: true };
        showDone(data.user, false);
        return;
      }
      setStatus("error", (data && data.error) || MESSAGES.unknown);
    } catch (err) {
      setStatus("error", MESSAGES[err.code] || MESSAGES.unknown);
    } finally {
      setBusy(els.pwLoginSubmit, false);
    }
  });

  /* ---------- Step 2b: get a VR code ---------- */

  let challenge = null; // { code, expiresAt, total }
  let timerId = 0;

  els.confirmNo.addEventListener("click", () => {
    pendingPlayer = null;
    resetPasswordLogin();
    clearStatus();
    showStep("id");
  });

  els.confirmYes.addEventListener("click", async () => {
    if (!pendingPlayer) return;
    clearStatus();
    setBusy(els.confirmYes, true);

    try {
      const { status, data } = await api("/api/login/start", {
        method: "POST",
        body: JSON.stringify({ uid: pendingPlayer.uid })
      });

      if (data && data.ok === true && data.code) {
        const total = (Number(data.expiresIn) || 600) * 1000;
        challenge = { code: data.code, total, expiresAt: Date.now() + total };
        els.codeValue.textContent = data.code;
        els.checkBtn.disabled = false;
        els.copyCode.textContent = "Copy";
        els.copyCode.classList.remove("is-copied");
        startTimer();
        showStep("code");
        return;
      }
      if (status === 429) throw new LoginError("rate_limited");
      if (status === 422) throw new LoginError("no_username");
      if (status === 404) throw new LoginError("not_found");
      if (status === 400) throw new LoginError("invalid");
      throw new LoginError("unavailable");
    } catch (err) {
      setStatus("error", MESSAGES[err.code] || MESSAGES.unknown);
    } finally {
      setBusy(els.confirmYes, false);
    }
  });

  /* ---------- Code countdown ---------- */

  function formatTime(ms) {
    const total = Math.ceil(ms / 1000);
    return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
  }

  function tick() {
    if (!challenge) return;
    const left = Math.max(0, challenge.expiresAt - Date.now());
    els.timer.textContent = formatTime(left);
    els.meter.style.transform = "scaleX(" + (left / challenge.total).toFixed(4) + ")";
    if (left <= 0) {
      stopTimer();
      expireChallenge("That code expired. Press Start over to get a new one.");
    }
  }

  function startTimer() {
    stopTimer();
    tick();
    timerId = setInterval(tick, 1000);
  }

  function stopTimer() {
    clearInterval(timerId);
    timerId = 0;
  }

  function expireChallenge(message) {
    stopTimer();
    challenge = null;
    els.checkBtn.disabled = true;
    setStatus("error", message);
  }

  /* ---------- Copy ---------- */

  els.copyCode.addEventListener("click", async () => {
    const text = els.codeValue.textContent;
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const range = document.createRange();
      range.selectNodeContents(els.codeValue);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      try { document.execCommand("copy"); } catch (__) { /* user can copy by hand */ }
    }
    els.copyCode.textContent = "Copied";
    els.copyCode.classList.add("is-copied");
    setTimeout(() => {
      els.copyCode.textContent = "Copy";
      els.copyCode.classList.remove("is-copied");
    }, 1600);
  });

  /* ---------- Step 3: check ---------- */

  els.checkBtn.addEventListener("click", async () => {
    if (!challenge) return;
    clearStatus();
    setBusy(els.checkBtn, true);

    try {
      const { status, data } = await api("/api/login/verify", { method: "POST" });

      if (data && data.ok === true && data.user) {
        account = { user: data.user, method: "vr", hasPassword: data.hasPassword === true };
        showDone(data.user, true);
        return;
      }

      const reason = data && data.reason;
      if (reason === "mismatch") {
        const expected = document.createElement("strong");
        expected.textContent = challenge.code;
        const seen = document.createElement("strong");
        seen.textContent = data.seen || "";
        setStatus("error", [
          document.createTextNode("Not yet. We still see "),
          seen,
          document.createTextNode(" as your username. Set it to "),
          expected,
          document.createTextNode(", then check again.")
        ]);
      } else if (reason === "expired" || reason === "no_challenge" || reason === "too_many") {
        expireChallenge((data && data.error) || "That code is no longer valid. Press Start over to get a new one.");
      } else if (reason === "slow_down") {
        setStatus("loading", "Give it a couple of seconds, then check again.");
      } else if (status === 502 || reason === "unavailable") {
        setStatus("error", MESSAGES.unavailable);
      } else if (reason === "not_found") {
        setStatus("error", MESSAGES.not_found);
      } else {
        setStatus("error", MESSAGES.unknown);
      }
    } catch (err) {
      setStatus("error", MESSAGES[err.code] || MESSAGES.unknown);
    } finally {
      setBusy(els.checkBtn, false);
      if (!challenge) els.checkBtn.disabled = true;
    }
  });

  els.restart.addEventListener("click", () => {
    stopTimer();
    challenge = null;
    clearStatus();
    showStep("id");
  });

  /* ---------- Set / change password ---------- */

  function openPasswordStep(from) {
    returnTo = from;
    const needCurrent = account.hasPassword && account.method === "password";
    els.setpwCurrentWrap.hidden = !needCurrent;
    els.setpwTitle.textContent = account.hasPassword ? "Change password" : "Set a password";
    els.setpwForm.reset();
    clearStatus();
    showStep("password");
  }

  els.doneSetPw.addEventListener("click", () => openPasswordStep("done"));
  els.alreadySetPw.addEventListener("click", () => openPasswordStep("already"));

  els.setpwCancel.addEventListener("click", () => {
    els.setpwForm.reset();
    clearStatus();
    showStep(returnTo);
  });

  els.setpwForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearStatus();

    const current = els.setpwCurrent.value;
    const password = els.setpwNew.value;
    const again = els.setpwConfirm.value;
    const needCurrent = !els.setpwCurrentWrap.hidden;

    if (needCurrent && !current) {
      setStatus("error", "Enter your current password.");
      els.setpwCurrent.focus();
      return;
    }
    if (password.length < PASSWORD_MIN) {
      setStatus("error", "Use at least " + PASSWORD_MIN + " characters.");
      els.setpwNew.focus();
      return;
    }
    if (password.length > PASSWORD_MAX) {
      setStatus("error", "Use at most " + PASSWORD_MAX + " characters.");
      els.setpwNew.focus();
      return;
    }
    if (password !== again) {
      setStatus("error", "The two passwords don't match.");
      els.setpwConfirm.focus();
      return;
    }

    setBusy(els.setpwSubmit, true);
    try {
      const body = { password };
      if (needCurrent) body.current = current;
      const { data } = await api("/api/account/password", { method: "POST", body: JSON.stringify(body) });

      if (data && data.ok === true) {
        account.hasPassword = true;
        els.setpwForm.reset();
        refreshPasswordButtons();
        if (returnTo === "done") {
          els.doneHint.textContent = "You can change your in-game name back now.";
        }
        showStep(returnTo);
        setStatus("success", "Password saved. Next time, enter your ID and choose Use my password.");
        return;
      }
      setStatus("error", (data && data.error) || MESSAGES.unknown);
    } catch (err) {
      setStatus("error", MESSAGES[err.code] || MESSAGES.unknown);
    } finally {
      setBusy(els.setpwSubmit, false);
    }
  });

  /* ---------- Already logged in ---------- */

  els.logout.addEventListener("click", async () => {
    setBusy(els.logout, true);
    try {
      await api("/api/logout", { method: "POST" });
    } catch (_) {
      /* reload below shows the real state */
    }
    window.location.reload();
  });

  (async function init() {
    try {
      const { data } = await api("/api/session");
      if (data && data.ok === true && data.user) {
        account = { user: data.user, method: data.method || "vr", hasPassword: data.hasPassword === true };
        renderProfile("already", data.user);
        refreshPasswordButtons();
        showStep("already");
      }
    } catch (_) {
      /* not logged in, or the server is unreachable: show the normal form */
    }
  })();
})();