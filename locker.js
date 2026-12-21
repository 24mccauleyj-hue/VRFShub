(() => {
  "use strict";

  const API_LOOKUP = "/api/lookup";
  const API_CHECK = "/api/check";
  const BATCH_SIZE = 50;
  const THUMB_BASE = "https://vrfs.sebyplay.xyz/lockerchecker/assets/thumbs/";
  const AVATAR_FALLBACK = "https://vrfs.sebyplay.xyz/lockerchecker/assets/img/default-avatar.svg";
  const els = {
    form: document.querySelector("#locker-form"),
    playerId: document.querySelector("#locker-player-id"),
    checkButton: document.querySelector("#locker-check-button"),
    status: document.querySelector("#locker-status"),
    player: document.querySelector("#locker-player"),
    avatar: document.querySelector("#locker-avatar"),
    avatarFallback: document.querySelector("#locker-avatar-fallback"),
    username: document.querySelector("#locker-username"),
    playerIdLabel: document.querySelector("#locker-player-id-label"),
    result: document.querySelector("#ownership-result"),
    resultInner: document.querySelector("#ownership-result-inner"),
    itemCount: document.querySelector("#item-count"),
    itemSearch: document.querySelector("#item-search"),
    section: document.querySelector("#section-filter"),
    hideFree: document.querySelector("#hide-free"),
    itemGrid: document.querySelector("#item-grid"),
    empty: document.querySelector("#catalog-empty"),
    visibleCount: document.querySelector("#visible-count"),
    selected: document.querySelector("#selected-item"),
    selectedThumb: document.querySelector("#selected-thumb"),
    selectedPlaceholder: document.querySelector("#selected-placeholder"),
    selectedName: document.querySelector("#selected-name"),
    selectedMeta: document.querySelector("#selected-meta"),
    clearSelection: document.querySelector("#clear-selection"),
    scanButton: document.querySelector("#locker-scan-button"),
    lockerSection: document.querySelector("#locker-section"),
    lockerKicker: document.querySelector("#locker-kicker"),
    lockerSummary: document.querySelector("#locker-summary"),
    lockerProgress: document.querySelector("#locker-progress"),
    lockerProgressFill: document.querySelector("#locker-progress-fill"),
    lockerProgressText: document.querySelector("#locker-progress-text"),
    lockerCancel: document.querySelector("#locker-cancel"),
    lockerTabs: document.querySelectorAll(".locker-tab"),
    lockerGrid: document.querySelector("#locker-grid"),
    lockerEmpty: document.querySelector("#locker-empty"),
    countOwned: document.querySelector("#locker-count-owned"),
    countMissing: document.querySelector("#locker-count-missing"),
    countAll: document.querySelector("#locker-count-all"),
  };

  let items = [];
  let selectedSku = null;
  let requestController = null;
  let cooldown = 0;
  let cooldownTimer = null;
  let scanning = false;
  let scanController = null;
  let lockerResults = new Map();
  let lockerFilter = "owned";

  function showStatus(message, type = "") {
    els.status.textContent = message;
    els.status.className = `locker-status${type ? ` locker-status--${type}` : ""}`;
    els.status.hidden = !message;
  }

  function thumbnailUrl(thumb) {
    return THUMB_BASE + encodeURIComponent(String(thumb || ""));
  }

  function priceLabel(item) {
    if (item.isFree) return "FREE";
    if (item.price && /\d/.test(item.price)) return String(item.price).trim();
    if (item.coins) return `${item.coins} coins`;
    return "PREMIUM";
  }

  async function requestJson(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { Accept: "application/json", ...(options.headers || {}) } });
    const data = await response.json().catch(() => null);
    return { response, data };
  }

  function makeItemCard(item, state) {
    const isLocker = state !== undefined;
    const stateClass = state === true ? "owned" : state === false ? "missing" : "unknown";
    const card = document.createElement(isLocker ? "article" : "button");
    card.className = "item-card";
    card.dataset.sku = item.sku;
    if (isLocker) {
      card.classList.add("item-card--static", `item-card--${stateClass}`);
    } else {
      card.type = "button";
      card.setAttribute("aria-pressed", "false");
      card.setAttribute("aria-label", `Select ${item.name || item.sku}, ${item.section || "item"}, ${priceLabel(item)}`);
    }

    const imageWrap = document.createElement("span");
    imageWrap.className = "item-card__image-wrap";
    const badge = document.createElement("span");
    badge.className = `item-card__badge${item.isFree ? " item-card__badge--free" : ""}`;
    badge.textContent = priceLabel(item);
    const image = document.createElement("img");
    image.className = "item-card__image";
    image.alt = "";
    image.loading = "lazy";
    image.src = thumbnailUrl(item.thumb);
    image.onerror = () => {
      image.onerror = null;
      image.src = AVATAR_FALLBACK;
      image.classList.add("item-card__image--fallback");
    };
    imageWrap.append(image, badge);

    if (isLocker) {
      const maybe = state === true && (item.section === "Balls" || String(item.sku).startsWith("cus_"));
      const chip = document.createElement("span");
      chip.className = `item-card__owned item-card__owned--${maybe ? "maybe" : stateClass}`;
      chip.textContent = state === true ? (maybe ? "Owned?" : "Owned") : state === false ? "Not owned" : "Unknown";
      if (maybe) chip.title = "VRFS may incorrectly report custom items, especially balls, as owned.";
      imageWrap.append(chip);
    }

    const name = document.createElement("span");
    name.className = "item-card__name";
    name.textContent = item.name || item.sku;
    const meta = document.createElement("span");
    meta.className = "item-card__meta";
    const sku = document.createElement("span");
    sku.className = "item-card__sku";
    sku.textContent = item.sku;
    const section = document.createElement("span");
    section.textContent = item.section || "";
    meta.append(sku, section);
    card.append(imageWrap, name, meta);
    return card;
  }

  function populateSections() {
    const sections = [...new Set(items.map((item) => item.section).filter(Boolean))].sort();
    for (const section of sections) {
      const option = document.createElement("option");
      option.value = section;
      option.textContent = section;
      els.section.append(option);
    }
  }

  function matchesFilter(item) {
    if (els.section.value && item.section !== els.section.value) return false;
    if (els.hideFree.checked && item.isFree) return false;
    const query = els.itemSearch.value.trim().toLowerCase();
    return !query || String(item.name || "").toLowerCase().includes(query) || String(item.sku || "").toLowerCase().includes(query);
  }

  function renderItems() {
    const filtered = items.filter(matchesFilter);
    const fragment = document.createDocumentFragment();
    for (const item of filtered) fragment.append(makeItemCard(item));
    els.itemGrid.replaceChildren(fragment);
    els.visibleCount.textContent = `${filtered.length.toLocaleString()} shown`;
    els.empty.hidden = filtered.length !== 0;
    if (selectedSku) updateSelectedCard();
  }

  function updateSelectedCard() {
    els.itemGrid.querySelectorAll(".item-card").forEach((card) => {
      const selected = card.dataset.sku === selectedSku;
      card.classList.toggle("item-card--selected", selected);
      card.setAttribute("aria-pressed", String(selected));
    });
  }

  function selectItem(sku) {
    const item = items.find((entry) => entry.sku === sku);
    if (!item) return;
    selectedSku = sku;
    els.selectedName.textContent = item.name || item.sku;
    els.selectedMeta.textContent = `${item.sku} · ${item.section || "Item"} · ${priceLabel(item)}`;
    els.selectedPlaceholder.hidden = Boolean(item.thumb);
    els.selectedThumb.hidden = !item.thumb;
    if (item.thumb) {
      els.selectedThumb.onerror = () => {
        els.selectedThumb.hidden = true;
        els.selectedPlaceholder.hidden = false;
      };
      els.selectedThumb.src = thumbnailUrl(item.thumb);
    }
    els.selected.hidden = false;
    els.result.hidden = true;
    updateSelectedCard();
    showStatus(`Selected ${item.name || item.sku}. Enter a player ID and check ownership.`);
  }

  function clearSelection() {
    selectedSku = null;
    els.selected.hidden = true;
    els.result.hidden = true;
    updateSelectedCard();
    showStatus("");
  }

  function setLoading(loading) {
    els.checkButton.disabled = loading || cooldown > 0;
    els.checkButton.classList.toggle("is-loading", loading);
    els.checkButton.setAttribute("aria-busy", String(loading));
  }

  function startCooldown(seconds) {
    cooldown = Math.max(1, Math.min(Number(seconds) || 10, 120));
    if (cooldownTimer) clearInterval(cooldownTimer);
    const tick = () => {
      if (cooldown <= 0) {
        clearInterval(cooldownTimer);
        cooldownTimer = null;
        els.checkButton.disabled = false;
        showStatus("You can try the check again now.");
        return;
      }
      showStatus(`The lookup service asked us to wait ${cooldown}s before another check.`, "error");
      cooldown -= 1;
    };
    els.checkButton.disabled = true;
    tick();
    cooldownTimer = setInterval(tick, 1000);
  }

  function showPlayer(profile, uid) {
    els.player.hidden = false;
    els.playerIdLabel.textContent = uid;
    els.avatar.hidden = true;
    els.avatarFallback.hidden = false;
    els.avatar.removeAttribute("src");
    if (!profile || !profile.username) {
      els.username.textContent = "Profile unavailable";
      return false;
    }

    els.username.textContent = profile.username;
    const avatarUrl = safeImageUrl(profile.avatar);
    if (avatarUrl) {
      els.avatar.alt = `${profile.username}'s profile picture`;
      els.avatar.onerror = () => {
        els.avatar.hidden = true;
        els.avatarFallback.hidden = false;
      };
      els.avatar.src = avatarUrl;
      els.avatar.hidden = false;
      els.avatarFallback.hidden = true;
    }
    return true;
  }

  function safeImageUrl(value) {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function showOwnership(item, verdict) {
    const owned = verdict === "owned";
    const notOwned = verdict === "not-owned";
    const state = owned ? "Owned" : notOwned ? "Not owned" : "Unconfirmed";
    const icon = owned ? "✓" : notOwned ? "×" : "?";
    const mayBeFalsePositive = item.section === "Balls" || String(item.sku).startsWith("cus_");

    const card = document.createElement("div");
    card.className = `ownership-card ownership-card--${verdict}`;
    const symbol = document.createElement("span");
    symbol.className = "ownership-card__icon";
    symbol.setAttribute("aria-hidden", "true");
    symbol.textContent = icon;
    const copy = document.createElement("div");
    copy.className = "ownership-card__text";
    const title = document.createElement("strong");
    title.textContent = state;
    const details = document.createElement("span");
    details.textContent = item.name || item.sku;
    copy.append(title, details);
    if (owned && mayBeFalsePositive) {
      const warning = document.createElement("span");
      warning.className = "ownership-card__warning";
      warning.textContent = "VRFS may incorrectly report custom items, especially balls, as owned.";
      copy.append(warning);
    }
    card.append(symbol, copy);
    els.resultInner.replaceChildren(card);
    els.result.hidden = false;
  }

  async function handleCheck(event) {
    event.preventDefault();
    if (scanning) {
      showStatus("A locker scan is running. Cancel it first to check a single item.", "error");
      return;
    }
    if (cooldown > 0) return;
    const uid = els.playerId.value.replace(/\D+/g, "");
    const item = items.find((entry) => entry.sku === selectedSku);
    if (!uid) {
      showStatus("Enter the player’s numeric ID first.", "error");
      els.playerId.focus();
      return;
    }
    if (!item) {
      showStatus("Choose an item from the catalogue first.", "error");
      els.itemSearch.focus();
      return;
    }

    if (requestController) requestController.abort();
    requestController = new AbortController();
    setLoading(true);
    els.result.hidden = true;
    showStatus("Checking the player and item…", "loading");

    let profileAvailable = false;
    try {
      try {
        const { response, data } = await requestJson(`${API_LOOKUP}?uid=${encodeURIComponent(uid)}`, { signal: requestController.signal });
        if (response.ok && data && data.ok === true) profileAvailable = showPlayer(data, uid);
        else showPlayer(null, uid);
      } catch (_) {
        showPlayer(null, uid);
      }

      const { response, data } = await requestJson(API_CHECK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid, skus: [item.sku] }),
        signal: requestController.signal,
      });

      if (response.status === 429) {
        startCooldown(data?.retry_after || 10);
        return;
      }
      if (!response.ok) throw new Error(data?.error || `The ownership service returned ${response.status}.`);

      let verdict = "unknown";
      const results = data?.results || {};
      if (!(data?.health === "degraded" && !(item.sku in results))) {
        if (results[item.sku] === true) verdict = "owned";
        else if (results[item.sku] === false) verdict = "not-owned";
      }
      showOwnership(item, verdict);
      showStatus(profileAvailable ? `Check complete for ${els.username.textContent}.` : "Ownership checked. Player profile details weren’t available.", profileAvailable ? "success" : "");
    } catch (error) {
      if (error.name !== "AbortError") showStatus(error.message || "Couldn’t complete the ownership check.", "error");
    } finally {
      setLoading(false);
    }
  }

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function waitForRetry(seconds, signal) {
    let remaining = Math.max(1, Math.min(Number(seconds) || 10, 120));
    while (remaining > 0) {
      showStatus(`The lookup service is busy. Continuing in ${remaining}s…`, "loading");
      await sleep(1000, signal);
      remaining -= 1;
    }
  }

  async function checkBatch(uid, skus, signal) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { response, data } = await requestJson(API_CHECK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid, skus }),
        signal,
      });
      if (response.status === 429) {
        await waitForRetry(data?.retry_after || 10, signal);
        continue;
      }
      if (!response.ok) throw new Error(data?.error || `The ownership service returned ${response.status}.`);
      return data || {};
    }
    throw new Error("The lookup service is too busy right now. Try again in a minute.");
  }

  function setScanLoading(loading) {
    els.scanButton.disabled = loading;
    els.scanButton.classList.toggle("is-loading", loading);
    els.scanButton.setAttribute("aria-busy", String(loading));
    els.checkButton.disabled = loading || cooldown > 0;
  }

  function updateScanProgress(done, total) {
    const percent = total ? Math.round((done / total) * 100) : 0;
    els.lockerProgressFill.style.width = `${percent}%`;
    els.lockerProgressText.textContent = `Checking items… ${done.toLocaleString()} / ${total.toLocaleString()}`;
  }

  function updateLockerCounts() {
    let owned = 0;
    let missing = 0;
    let unknown = 0;
    for (const value of lockerResults.values()) {
      if (value === true) owned += 1;
      else if (value === false) missing += 1;
      else unknown += 1;
    }
    const checked = lockerResults.size;
    els.countOwned.textContent = owned.toLocaleString();
    els.countMissing.textContent = missing.toLocaleString();
    els.countAll.textContent = checked.toLocaleString();

    let text = `${owned.toLocaleString()} owned out of ${items.length.toLocaleString()} items`;
    if (checked < items.length) text = `${owned.toLocaleString()} owned so far · ${checked.toLocaleString()} of ${items.length.toLocaleString()} checked`;
    if (unknown) text += ` · ${unknown.toLocaleString()} couldn’t be confirmed`;
    els.lockerSummary.textContent = text;
  }

  function renderLocker() {
    updateLockerCounts();
    const fragment = document.createDocumentFragment();
    let shown = 0;
    for (const item of items) {
      if (!lockerResults.has(item.sku)) continue;
      const value = lockerResults.get(item.sku);
      if (lockerFilter === "owned" && value !== true) continue;
      if (lockerFilter === "missing" && value !== false) continue;
      fragment.append(makeItemCard(item, value));
      shown += 1;
    }
    els.lockerGrid.replaceChildren(fragment);
    els.lockerEmpty.textContent = lockerFilter === "owned" ? "No owned items to show." : lockerFilter === "missing" ? "No missing items to show." : "Nothing to show yet.";
    els.lockerEmpty.hidden = scanning || shown !== 0;
  }

  function setLockerFilter(filter) {
    lockerFilter = filter;
    els.lockerTabs.forEach((tab) => {
      const active = tab.dataset.filter === filter;
      tab.classList.toggle("locker-tab--active", active);
      tab.setAttribute("aria-pressed", String(active));
    });
    renderLocker();
  }

  async function scanLocker() {
    if (scanning || cooldown > 0) return;
    const uid = els.playerId.value.replace(/\D+/g, "");
    if (!uid) {
      showStatus("Enter the player’s numeric ID first.", "error");
      els.playerId.focus();
      return;
    }
    if (!items.length) {
      showStatus("The item catalogue hasn’t loaded yet. Try again in a moment.", "error");
      return;
    }

    if (requestController) requestController.abort();
    scanController = new AbortController();
    const { signal } = scanController;
    scanning = true;
    setScanLoading(true);
    els.result.hidden = true;
    lockerResults = new Map();
    els.lockerSection.hidden = false;
    els.lockerProgress.hidden = false;
    els.lockerKicker.textContent = "THEIR COLLECTION";
    updateScanProgress(0, items.length);
    setLockerFilter("owned");
    els.lockerSection.scrollIntoView({ block: "start" });
    showStatus("Loading the player…", "loading");

    let profileAvailable = false;
    try {
      try {
        const { response, data } = await requestJson(`${API_LOOKUP}?uid=${encodeURIComponent(uid)}`, { signal });
        if (response.ok && data && data.ok === true) profileAvailable = showPlayer(data, uid);
        else showPlayer(null, uid);
      } catch (error) {
        if (error.name === "AbortError") throw error;
        showPlayer(null, uid);
      }
      els.lockerKicker.textContent = profileAvailable ? `${els.username.textContent.toUpperCase()}’S COLLECTION` : `PLAYER ${uid}`;

      let done = 0;
      let batchIndex = 0;
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const chunk = items.slice(i, i + BATCH_SIZE);
        showStatus("Scanning the locker…", "loading");
        const data = await checkBatch(uid, chunk.map((entry) => entry.sku), signal);
        const results = data.results || {};
        const degraded = data.health === "degraded";
        for (const item of chunk) {
          let value = null;
          if (!(degraded && !(item.sku in results))) {
            if (results[item.sku] === true) value = true;
            else if (results[item.sku] === false) value = false;
          }
          lockerResults.set(item.sku, value);
        }
        done += chunk.length;
        updateScanProgress(done, items.length);
        if (batchIndex % 5 === 4) renderLocker();
        else updateLockerCounts();
        batchIndex += 1;
      }
      showStatus(profileAvailable ? `Locker scan complete for ${els.username.textContent}.` : "Locker scan complete. Player profile details weren’t available.", profileAvailable ? "success" : "");
    } catch (error) {
      if (error.name === "AbortError") showStatus("Scan cancelled. Showing what was checked so far.");
      else showStatus(error.message || "Couldn’t complete the locker scan.", "error");
    } finally {
      scanning = false;
      scanController = null;
      setScanLoading(false);
      els.lockerProgress.hidden = true;
      renderLocker();
    }
  }

  async function loadCatalog() {
    showStatus("Loading the item catalogue…", "loading");
    try {
      const response = await fetch("/data/items.json", { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("Couldn’t load data/items.json from the local server.");
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("The item catalogue isn’t a valid list.");
      items = data.filter((item) => item && item.sku);
      els.itemCount.textContent = items.length.toLocaleString();
      populateSections();
      renderItems();
      showStatus("Catalogue loaded. Choose an item, then check a player ID.", "success");
    } catch (error) {
      showStatus(error.message || "Couldn’t load the item catalogue.", "error");
    }
  }

  els.itemGrid.addEventListener("click", (event) => {
    const card = event.target.closest(".item-card");
    if (card) selectItem(card.dataset.sku);
  });
  els.itemSearch.addEventListener("input", renderItems);
  els.section.addEventListener("change", renderItems);
  els.hideFree.addEventListener("change", renderItems);
  els.clearSelection.addEventListener("click", clearSelection);
  els.form.addEventListener("submit", handleCheck);
  els.scanButton.addEventListener("click", scanLocker);
  els.lockerCancel.addEventListener("click", () => { if (scanController) scanController.abort(); });
  els.lockerTabs.forEach((tab) => tab.addEventListener("click", () => setLockerFilter(tab.dataset.filter)));

  loadCatalog();
})();
