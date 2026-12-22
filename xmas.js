/* VRFS Hub: Christmas theme + countdown.
   Switches itself off at END, so every page goes back to the normal style. */
(() => {
  "use strict";

  const END = Date.parse("2026-12-27T00:00:00Z"); // midnight UK time, start of 27 Dec
  if (Date.now() >= END) return;

  const lights = "data:image/svg+xml," + encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='160' height='30'>" +
    "<path d='M0 3Q40 19 80 3T160 3' fill='none' stroke='#2f4a3c' stroke-width='1.5'/>" +
    [[20, 9], [40, 11], [60, 9], [100, 9], [120, 11], [140, 9]].map(([x, y]) =>
      `<circle cx='${x}' cy='${y + 5}' r='7' fill='#ffd58a' opacity='.14'/>` +
      `<rect x='${x - 1.5}' y='${y - 1}' width='3' height='4' fill='#3d5a4a'/>` +
      `<ellipse cx='${x}' cy='${y + 6}' rx='2.4' ry='3.6' fill='#ffe2a8'/>`
    ).join("") + "</svg>");

  const css = `
html.xmas { --x-night:#07120e; --x-red:#9e1b2f; --x-red-hi:#b8233a; --x-gold:#d9b97a; --x-cream:#f6f1e6; }

html.xmas body, html.xmas body.hub-body {
  background: radial-gradient(70% 45% at 50% 0%, #17382b, transparent 70%), var(--x-night);
}
html.xmas .beam { background: linear-gradient(to bottom, rgba(255,214,150,.11), transparent 70%); }

.xmas-lights { position:absolute; top:0; left:0; right:0; height:30px; z-index:2; pointer-events:none; background:url("${lights}") repeat-x; }
.xmas-snow { position:fixed; inset:0; width:100%; height:100%; z-index:60; pointer-events:none; }

/* Main buttons */
html.xmas .hub-button,
html.xmas .login-btn:not(.login-btn--ghost),
html.xmas .search__btn,
html.xmas .chat__send,
html.xmas .locker-form button[type="submit"],
html.xmas a.account-login:not(.account-discord) {
  border: 1px solid rgba(217,185,122,.65);
  background: linear-gradient(180deg, var(--x-red-hi), var(--x-red));
  color: var(--x-cream);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.18), 0 12px 28px -14px #000;
}

/* Selected tabs */
html.xmas .hub-nav .hub-nav__active,
html.xmas .feature-nav__link--active,
html.xmas .login-tab[aria-selected="true"],
html.xmas .account__logout { background: var(--x-cream); color: #10231b; }

/* Second buttons */
html.xmas .hub-text-link,
html.xmas .login-btn--ghost,
html.xmas .account-discord,
html.xmas .locker-form .locker-scan-button {
  border: 1px solid rgba(217,185,122,.45);
  background: rgba(217,185,122,.07);
  color: var(--x-cream);
  box-shadow: none;
}

html.xmas .login-btn:not(.login-btn--ghost) .login-btn__spinner,
html.xmas .search__btn-spinner,
html.xmas .locker-form button[type="submit"] .button-spinner { border-color: rgba(255,255,255,.3); border-top-color: #fff; }

/* Panels get a thin gold edge */
html.xmas :is(.hub-hero, .hub-poster, .tool-card, .hub-next, .panel, .checker-panel, .catalog-panel, .login-panel, .owner-card) {
  border: 1px solid rgba(217,185,122,.24);
}
html.xmas .tool-card:hover { border-color: rgba(217,185,122,.7); }
html.xmas .tool-card:hover .tool-card__link { background: var(--x-red); color: var(--x-cream); }
html.xmas .tool-icon { color: var(--x-gold); }

/* Headline accent */
html.xmas .hub-hero .hub-hero__copy h1 em,
html.xmas .login-title em,
html.xmas .locker-hero h1 span { color: var(--x-gold); }
html.xmas .logo span { background-image: linear-gradient(100deg, var(--x-cream), var(--x-gold)); }

/* Christmas logo beside the VRFS logo */
.xmas-x { font:600 1.1rem/1 "Inter",sans-serif; letter-spacing:0; color:#d9b97a; border:0 !important; padding:0 !important; }
html.xmas img.xmas-logo { display:block; width:68px; height:68px; border-radius:0; box-shadow:none; object-fit:contain; }
@media (max-width:480px) { html.xmas img.xmas-logo { width:50px; height:50px; } }

html.xmas .hub-hero .poster-center img { border-radius:0; box-shadow:none; aspect-ratio:1; object-fit:contain; }

/* No frosted box behind the big logo */
html.xmas .hub-hero .hub-poster { background:none; border:0; box-shadow:none; -webkit-backdrop-filter:none; backdrop-filter:none; }
html.xmas .hub-hero .hub-poster::before,
html.xmas .hub-hero .hub-poster::after { display:none; }

/* Music button */
html.xmas body { padding-bottom:56px; } /* room to scroll past the button */
.xmas-music { position:fixed; left:12px; bottom:12px; z-index:1000; padding:8px 14px; border:1px solid rgba(217,185,122,.55); border-radius:999px; background:#11271d; color:#f6f1e6; font:600 12px/1 "Inter",system-ui,sans-serif; cursor:pointer; }
.xmas-music[aria-pressed="true"] { background:#9e1b2f; }

/* Countdown */
.xmas-timer {
  display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:1.2rem;
  margin:0 0 1rem; padding:1.4rem clamp(1.2rem,4vw,2rem);
  border:1px solid rgba(217,185,122,.35); border-radius:20px;
  background:linear-gradient(110deg, rgba(158,27,47,.42), rgba(16,45,33,.72) 60%);
  color:#f6f1e6;
}
.xmas-timer h2 { margin:0; font:800 clamp(1.7rem,4vw,2.4rem)/1 "Barlow Condensed",sans-serif; text-transform:uppercase; }
.xmas-timer p { margin:.35rem 0 0; font-size:.82rem; color:rgba(246,241,230,.7); }
.xmas-clock { display:grid; grid-template-columns:repeat(4, minmax(3.8rem, 5.5rem)); }
.xmas-clock div { text-align:center; border-left:1px solid rgba(217,185,122,.3); }
.xmas-clock div:first-child { border-left:0; }
.xmas-clock b { display:block; font:800 clamp(2.2rem,6vw,3.4rem)/1 "Barlow Condensed",sans-serif; font-variant-numeric:tabular-nums; }
.xmas-clock span { font-size:.6rem; letter-spacing:.14em; text-transform:uppercase; color:#d9b97a; }
@media (max-width:600px) { .xmas-clock { width:100%; grid-template-columns:repeat(4,1fr); } }
`;

  const root = document.documentElement;
  const added = [];
  function add(parent, node, before = null) {
    parent.insertBefore(node, before);
    added.push(node);
    return node;
  }

  root.classList.add("xmas");
  add(document.head, document.createElement("style")).textContent = css;

  const garland = document.createElement("div");
  garland.className = "xmas-lights";
  garland.setAttribute("aria-hidden", "true");
  add(document.body, garland);

  /* "VRFS x Christmas logo" in the top-left of every page (not the footer) */
  document.querySelectorAll(".hub-header .hub-brand, .locker-brand, .lookup-brand, .dash-brand").forEach((brand) => {
    const vrfs = brand.querySelector('img[src$="vrfs-logo.png"]');
    if (!vrfs) return;
    const after = (vrfs.closest(".logo-egg") || vrfs).nextSibling;
    const cross = document.createElement("span");
    cross.className = "xmas-x";
    cross.textContent = "\u00d7";
    cross.setAttribute("aria-hidden", "true");
    const logo = document.createElement("img");
    logo.className = "xmas-logo";
    logo.src = "/assets/img/xmas-logo.png";
    logo.alt = "VRFS Hub";
    add(brand, cross, after);
    add(brand, logo, after);
  });

  /* The big logo in the front-page box becomes the Christmas one, at the same width */
  const poster = document.querySelector(".poster-center img");
  const posterSrc = poster && poster.getAttribute("src");
  if (poster) poster.src = "/assets/img/xmas-logo.png";

  /* Music: old public-domain carols, played by the browser (no recording needed) */
  const CAROLS = [
    { beat: .42, notes: /* Silent Night */
      "G4:1.5 A4:.5 G4:1 E4:3 G4:1.5 A4:.5 G4:1 E4:3 D5:2 D5:1 B4:3 C5:2 C5:1 G4:3 " +
      "A4:2 A4:1 C5:1.5 B4:.5 A4:1 G4:1.5 A4:.5 G4:1 E4:3 A4:2 A4:1 C5:1.5 B4:.5 A4:1 G4:1.5 A4:.5 G4:1 E4:3 " +
      "D5:2 D5:1 F5:1.5 D5:.5 B4:1 C5:3 E5:3 C5:1.5 G4:.5 E4:1 G4:1.5 F4:.5 D4:1 C4:4" },
    { beat: .3, notes: /* Jingle Bells */
      "E4:1 E4:1 E4:2 E4:1 E4:1 E4:2 E4:1 G4:1 C4:1.5 D4:.5 E4:4 " +
      "F4:1 F4:1 F4:1.5 F4:.5 F4:1 E4:1 E4:1 E4:.5 E4:.5 E4:1 D4:1 D4:1 E4:1 D4:2 G4:2 " +
      "E4:1 E4:1 E4:2 E4:1 E4:1 E4:2 E4:1 G4:1 C4:1.5 D4:.5 E4:4 " +
      "F4:1 F4:1 F4:1.5 F4:.5 F4:1 E4:1 E4:1 E4:.5 E4:.5 G4:1 G4:1 F4:1 D4:1 C4:4" },
    { beat: .36, notes: /* We Wish You a Merry Christmas */
      "G4:1 C5:1 C5:.5 D5:.5 C5:.5 B4:.5 A4:1 A4:1 A4:1 D5:1 D5:.5 E5:.5 D5:.5 C5:.5 B4:1 G4:1 " +
      "G4:1 E5:1 E5:.5 F5:.5 E5:.5 D5:.5 C5:1 A4:1 G4:.5 G4:.5 A4:1 D5:1 B4:1 C5:3" }
  ];
  const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const pitch = (n) => 440 * Math.pow(2, (STEP[n[0]] + 12 * (Number(n[1]) + 1) - 69) / 12);

  let audio = null;
  let musicTimer = 0;
  let carol = 0;

  function bell(freq, at) {
    [[1, .07], [2, .018], [3, .006]].forEach(([multiple, volume]) => {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = freq * multiple;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(volume, at + .01);
      gain.gain.exponentialRampToValueAtTime(.0001, at + 1.4);
      tone.connect(gain).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 1.5);
    });
  }

  function playCarol() {
    const { beat, notes } = CAROLS[carol % CAROLS.length];
    let at = audio.currentTime + .1;
    notes.split(" ").forEach((item) => {
      const [note, length] = item.split(":");
      bell(pitch(note), at);
      at += Number(length) * beat;
    });
    carol += 1;
    musicTimer = setTimeout(playCarol, (at - audio.currentTime + 2) * 1000);
  }

  function stopMusic() {
    clearTimeout(musicTimer);
    if (audio) audio.close();
    audio = null;
  }

  function startMusic() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx || audio) return;
    audio = new Ctx();
    playCarol();
  }

  const musicButton = document.createElement("button");
  musicButton.type = "button";
  musicButton.className = "xmas-music";

  function showMusic() {
    musicButton.textContent = audio ? "Music on" : "Music off";
    musicButton.setAttribute("aria-pressed", String(Boolean(audio)));
  }

  const remember = (value) => { try { localStorage.setItem("xmas-music", value); } catch (_) {} };

  musicButton.addEventListener("click", () => {
    if (audio) stopMusic(); else startMusic();
    remember(audio ? "on" : "off");
    showMusic();
  });
  showMusic();
  add(document.body, musicButton, null);

  /* Browsers only allow sound after a tap, so carry on at the first one */
  function resume(event) {
    document.removeEventListener("click", resume, true);
    let wanted = false;
    try { wanted = localStorage.getItem("xmas-music") === "on"; } catch (_) {}
    if (wanted && event.target !== musicButton && Date.now() < END) { startMusic(); showMusic(); }
  }
  document.addEventListener("click", resume, true);

  /* Countdown: front page only */
  let cells = [];
  const hero = document.querySelector(".hub-hero");
  if (hero) {
    const timer = document.createElement("section");
    timer.className = "xmas-timer";
    timer.setAttribute("aria-label", "Christmas countdown");
    timer.innerHTML =
      "<div><h2>Christmas at the Hub</h2><p>The festive look ends on 27 December.</p></div>" +
      '<div class="xmas-clock">' +
      ["Days", "Hours", "Mins", "Secs"].map((l) => `<div><b>00</b><span>${l}</span></div>`).join("") +
      "</div>";
    add(hero.parentNode, timer, hero);
    cells = timer.querySelectorAll("b");
  }

  /* Light snow (skipped if the visitor has reduced motion on) */
  let frame = 0;
  let onResize = null;
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const canvas = document.createElement("canvas");
    canvas.className = "xmas-snow";
    canvas.setAttribute("aria-hidden", "true");
    add(document.body, canvas);
    const ctx = canvas.getContext("2d");
    let flakes = [];
    onResize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      flakes = Array.from({ length: Math.min(90, Math.round(canvas.width / 14)) }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: 0.6 + Math.random() * 1.7,
        speed: 14 + Math.random() * 26,
        phase: Math.random() * 6.28,
      }));
    };
    window.addEventListener("resize", onResize);
    onResize();

    let last = performance.now();
    const draw = (now) => {
      const step = Math.min((now - last) / 1000, 0.05);
      last = now;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "rgba(255,255,255,.55)";
      for (const f of flakes) {
        f.y += f.speed * step;
        f.x += Math.sin(now / 1800 + f.phase) * 8 * step;
        if (f.y > canvas.height + 3) { f.y = -3; f.x = Math.random() * canvas.width; }
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, 6.29);
        ctx.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
  }

  let clock = 0;
  function tick() {
    const left = Math.max(0, Math.ceil((END - Date.now()) / 1000));
    if (!left) {
      // Time's up: put the normal site back without a refresh
      clearInterval(clock);
      cancelAnimationFrame(frame);
      if (onResize) window.removeEventListener("resize", onResize);
      added.forEach((node) => node.remove());
      stopMusic();
      if (poster) poster.src = posterSrc;
      root.classList.remove("xmas");
      return;
    }
    const parts = [Math.floor(left / 86400), Math.floor(left / 3600) % 24, Math.floor(left / 60) % 60, left % 60];
    cells.forEach((cell, i) => { cell.textContent = String(parts[i]).padStart(2, "0"); });
  }
  clock = setInterval(tick, 1000);
  tick();
})();
