(() => {
  "use strict";

  const soundButton = document.querySelector("#sound-toggle");
  const soundLabel = document.querySelector("#sound-label");
  const audioConstructor = window.AudioContext || window.webkitAudioContext;
  let soundEnabled = false;
  let audioContext = null;

  try {
    soundEnabled = localStorage.getItem("vrfs-hub-sound") === "on";
  } catch (_) {
    // Sound still works for this visit if storage is unavailable.
  }

  function updateSoundButton() {
    if (!soundButton || !soundLabel) return; // some pages (like the owner dashboard) have no sound button
    soundButton.setAttribute("aria-pressed", String(soundEnabled));
    soundLabel.textContent = soundEnabled ? "SOUND ON" : "SOUND OFF";
  }

  function playTap() {
    if (!soundEnabled || !audioConstructor) return;
    try {
      audioContext ||= new audioConstructor();
      if (audioContext.state === "suspended") audioContext.resume();

      const now = audioContext.currentTime;
      const oscillator = audioContext.createOscillator();
      const volume = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(520, now);
      oscillator.frequency.exponentialRampToValueAtTime(760, now + 0.045);
      volume.gain.setValueAtTime(0.0001, now);
      volume.gain.exponentialRampToValueAtTime(0.035, now + 0.008);
      volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
      oscillator.connect(volume);
      volume.connect(audioContext.destination);
      oscillator.start(now);
      oscillator.stop(now + 0.14);
    } catch (_) {
      // Keep the site usable if the browser doesn't support Web Audio.
    }
  }

  if (soundButton) {
    soundButton.addEventListener("click", () => {
      soundEnabled = !soundEnabled;
      updateSoundButton();
      try { localStorage.setItem("vrfs-hub-sound", soundEnabled ? "on" : "off"); } catch (_) {}
      if (soundEnabled) playTap();
    });
  }

  document.querySelectorAll("a, button:not(#sound-toggle)").forEach((control) => {
    control.addEventListener("click", playTap);
  });

  updateSoundButton();

  // On phones the menu scrolls sideways, so bring the current page into view
  const menu = document.querySelector(".hub-nav");
  const here = menu && menu.querySelector("[aria-current]");
  if (here) menu.scrollLeft = here.offsetLeft - (menu.clientWidth - here.offsetWidth) / 2;

  const revealItems = [...document.querySelectorAll("[data-reveal]")];
  if ("IntersectionObserver" in window) {
    document.body.classList.add("hub-motion");
    const observer = new IntersectionObserver((entries, currentObserver) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        currentObserver.unobserve(entry.target);
      });
    }, { threshold: 0.12 });
    revealItems.forEach((item, index) => {
      item.style.transitionDelay = `${Math.min(index * 65, 260)}ms`;
      observer.observe(item);
    });
  } else {
    revealItems.forEach((item) => item.classList.add("is-visible"));
  }
})();