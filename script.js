/* ==========================================================================
   VRFS Zone — player lookup

   Layout of this file (so new features are easy to add):
     1. CONFIG       – API details and limits
     2. API          – talking to the server (returns clean data or throws)
     3. UI           – small helpers that show/hide things on the page
     4. CONTROLLER   – wires the form to the API and the UI
   ========================================================================== */

(() => {
  "use strict";

  /* ---------- 1. CONFIG ---------- */

  const CONFIG = {
    apiBase: "/api/lookup",
    timeoutMs: 12000,
    idPattern: /^\d{1,20}$/ // player IDs only: digits, no usernames
  };

  /* ---------- 2. API ---------- */

  /** Error with a code the UI can turn into a friendly message. */
  class LookupError extends Error {
    constructor(code) {
      super(code);
      this.code = code; // "invalid" | "not_found" | "network" | "timeout" | "bad_response"
    }
  }

  /**
   * Look up a player by ID.
   * Resolves to { uid, username, avatar } or throws a LookupError.
   * Add new API calls next to this one (e.g. fetchLocker) and reuse buildUrl().
   */
  async function lookupPlayer(uid) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONFIG.timeoutMs);

    let response;
    try {
      response = await fetch(buildUrl("lookup", { uid }), {
        signal: controller.signal,
        headers: { Accept: "application/json" }
      });
    } catch (err) {
      throw new LookupError(err && err.name === "AbortError" ? "timeout" : "network");
    } finally {
      clearTimeout(timer);
    }

    // The server may still send a JSON body with an error status, so read it first.
    let data = null;
    try {
      data = await response.json();
    } catch (_) {
      /* not JSON */
    }

    if (data && data.ok === true) {
      const username = typeof data.username === "string" ? data.username.trim() : "";
      return {
        uid: data.uid != null ? String(data.uid) : uid,
        username: username || "Username unavailable",
        usernameAvailable: Boolean(username),
        avatar: typeof data.avatar === "string" ? data.avatar.trim() : ""
      };
    }

    if (data && data.ok === false) {
      throw new LookupError(response.status === 400 ? "invalid" : "not_found");
    }

    if (response.status === 400) throw new LookupError("invalid");
    if (response.status === 404) throw new LookupError("not_found");
    throw new LookupError(response.ok ? "bad_response" : "network");
  }

  function buildUrl(action, params) {
    const url = new URL(CONFIG.apiBase, window.location.origin);
    url.searchParams.set("action", action);
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
    return url.toString();
  }

  /* ---------- 3. UI ---------- */

  const els = {
    form: document.getElementById("lookup-form"),
    input: document.getElementById("player-id"),
    button: document.getElementById("search-btn"),
    status: document.getElementById("status"),
    card: document.getElementById("player-card"),
    avatar: document.getElementById("player-avatar"),
    avatarFallback: document.getElementById("avatar-fallback"),
    avatarActions: document.getElementById("avatar-actions"),
    viewAvatar: document.getElementById("view-avatar"),
    downloadAvatar: document.getElementById("download-avatar"),
    avatarDialog: document.getElementById("avatar-dialog"),
    avatarPreview: document.getElementById("avatar-preview"),
    closeAvatar: document.getElementById("close-avatar"),
    avatarNote: document.getElementById("avatar-note"),
    username: document.getElementById("player-username"),
    uid: document.getElementById("player-uid")
  };

  const MESSAGES = {
    empty: "Type a player ID to get started.",
    invalid: "That doesn't look like a player ID. Player IDs are numbers only, so usernames won't work.",
    not_found: "No player found with that ID. Double-check the number and try again.",
    network: "We couldn't reach the server. Check your connection and try again in a moment.",
    timeout: "That took too long. Please try again.",
    bad_response: "The server sent something unexpected. Please try again in a moment.",
    unknown: "Something went wrong. Please try again."
  };

  function showStatus(kind, text) {
    els.status.hidden = false;
    els.status.className = "status status--" + kind;
    els.status.textContent = text;
  }

  function clearStatus() {
    els.status.hidden = true;
    els.status.textContent = "";
  }

  function setLoading(isLoading) {
    els.button.disabled = isLoading;
    els.button.classList.toggle("is-loading", isLoading);
    els.button.setAttribute("aria-busy", String(isLoading));
    if (isLoading) showStatus("loading", "Checking the squad sheet…");
  }

  function setInvalid(isInvalid) {
    if (isInvalid) els.input.setAttribute("aria-invalid", "true");
    else els.input.removeAttribute("aria-invalid");
  }

  function hideCard() {
    els.card.hidden = true;
    els.card.classList.remove("is-revealed");
  }

  /** Only allow http(s) image URLs; protocol-relative ones become https. */
  function safeImageUrl(raw) {
    if (!raw) return "";
    try {
      const url = new URL(raw, "https://vrfs.sebyplay.xyz");
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function showAvatarFallback() {
    els.avatar.hidden = true;
    els.avatarActions.hidden = true;
    els.avatarFallback.hidden = false;
    els.avatarNote.hidden = false;
  }

  function showPlayer(player) {
    els.username.textContent = player.username;
    els.uid.textContent = player.uid;
    els.avatar.alt = player.username + "'s profile picture";

    // Reset avatar state, then try to load the real image.
    els.avatar.hidden = false;
    els.avatarActions.hidden = true;
    els.avatarFallback.hidden = true;
    els.avatarNote.hidden = true;

    const src = safeImageUrl(player.avatar);
    els.avatar.onerror = showAvatarFallback;
    els.avatar.onload = () => { els.avatarActions.hidden = false; };
    if (src) {
      els.avatar.src = src;
      const downloadUrl = new URL("/api/avatar", window.location.origin);
      downloadUrl.searchParams.set("uid", player.uid);
      els.downloadAvatar.href = downloadUrl.toString();
    } else {
      els.avatar.removeAttribute("src");
      showAvatarFallback();
    }

    // Restart the reveal animation each time.
    els.card.hidden = false;
    els.card.classList.remove("is-revealed");
    void els.card.offsetWidth;
    els.card.classList.add("is-revealed");

    showStatus(
      "success",
      player.usernameAvailable === false
        ? "Player found, but VRFS didn't return a username."
        : "Player found: " + player.username
    );
  }

  els.viewAvatar.addEventListener("click", () => {
    if (els.avatar.hidden || !els.avatar.currentSrc) return;
    els.avatarPreview.src = els.avatar.currentSrc;
    els.avatarPreview.alt = els.avatar.alt;
    els.avatarDialog.showModal();
  });

  els.closeAvatar.addEventListener("click", () => els.avatarDialog.close());
  els.avatarDialog.addEventListener("click", (event) => {
    if (event.target === els.avatarDialog) els.avatarDialog.close();
  });

  /* ---------- 4. CONTROLLER ---------- */

  let requestId = 0; // ignore results from older searches

  async function handleSubmit(event) {
    event.preventDefault();

    const value = els.input.value.trim();
    hideCard();
    setInvalid(false);

    if (!value) {
      setInvalid(true);
      showStatus("error", MESSAGES.empty);
      els.input.focus();
      return;
    }
    if (!CONFIG.idPattern.test(value)) {
      setInvalid(true);
      showStatus("error", MESSAGES.invalid);
      els.input.focus();
      return;
    }

    const myRequest = ++requestId;
    setLoading(true);

    try {
      const player = await lookupPlayer(value);
      if (myRequest !== requestId) return;
      setLoading(false);
      showPlayer(player);
    } catch (err) {
      if (myRequest !== requestId) return;
      setLoading(false);
      const code = err instanceof LookupError ? err.code : "unknown";
      showStatus("error", MESSAGES[code] || MESSAGES.unknown);
    }
  }

  // The form handles both the button click and the Enter key.
  els.form.addEventListener("submit", handleSubmit);

  // Clear the red "invalid" outline as soon as they start retyping.
  els.input.addEventListener("input", () => setInvalid(false));
})();
