<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#090909">
  <meta name="description" content="VRFS Hub brings player lookup, locker tools and live chat together for the VRFS community.">
  <title>VRFS Hub — The players’ room</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800&family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="style.css">
  <link rel="stylesheet" href="hub.css">
  <style>
/* Easter egg: @aless_ string hanging from the VRFS logo */
.hub-brand .logo-egg {
  position: relative;
  display: inline-block;
  line-height: 0;
}
.hub-brand .logo-egg img { display: block; }

/* hidden by default */
.hub-brand .logo-egg .egg-string {
  position: absolute;
  top: 100%;
  left: 50%;
  width: 2px;
  height: 0;
  margin: 0 0 0 -1px;
  padding: 0;
  display: block;
  visibility: hidden;
  background: linear-gradient(to bottom, rgba(255,255,255,.2), rgba(255,255,255,.75));
  pointer-events: none;
  z-index: 50;
  /* leaving: shoots back up fast, then hides */
  transition: height .16s cubic-bezier(.5, 0, 1, .5), visibility 0s .16s;
}

.hub-brand .logo-egg .egg-tag {
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  display: block;
  padding: .28rem .6rem;
  text-align: center;
  border: 1px solid rgba(255,255,255,.28);
  border-radius: 8px;
  background: rgba(20,20,23,.95);
  color: #fff;
  font: 600 .8rem/1 "Inter", system-ui, sans-serif;
  letter-spacing: .02em;
  text-transform: none;
  white-space: nowrap;
  opacity: 0;
  visibility: hidden;
  transition: opacity .1s, visibility 0s .1s;
}

.hub-brand .logo-egg .egg-tag .egg-sep {
  display: inline-block;
  width: 1px;
  height: .9em;
  margin: 0 .55rem;
  vertical-align: -.1em;
  background: rgba(255,255,255,.4);
}
.hub-brand .logo-egg .egg-tag b { font-weight: 700; color: #e4e4e7; }
.hub-brand .logo-egg .egg-tag .egg-sub {
  display: block;
  margin-top: .35rem;
  padding-top: .35rem;
  border-top: 1px solid rgba(255,255,255,.25);
  font-size: .7rem;
  font-weight: 600;
  color: #c8c8ce;
}

/* only on hover: string drops with a little bounce */
.hub-brand .logo-egg:hover .egg-string {
  height: 8px;
  visibility: visible;
  transition: height .6s cubic-bezier(.34, 1.56, .64, 1), visibility 0s;
}
.hub-brand .logo-egg:hover .egg-tag {
  opacity: 1;
  visibility: visible;
  transition: opacity .2s .15s, visibility 0s .15s;
}

@media (prefers-reduced-motion: reduce) {
  .hub-brand .logo-egg .egg-string,
  .hub-brand .logo-egg .egg-tag { transition-duration: .001ms !important; }
}
  </style>
  <script src="hub.js" defer></script>
  <script src="account.js" defer></script>
</head>
<body class="hub-body">
  <div class="hub-topline"><div class="hub-shell"><span>VRFS COMMUNITY TOOLS</span><span>EST. FOR MATCHDAY <i aria-hidden="true">●</i></span></div></div>

  <header class="hub-header hub-shell">
    <a class="hub-brand" href="index.html" aria-label="VRFS Hub home">
      <span class="logo-egg">
        <img src="assets/img/vrfs-logo.png" alt="VRFS">
        <span class="egg-string" aria-hidden="true">
          <span class="egg-tag">@aless_<i class="egg-sep"></i><b>W guy</b><span class="egg-sub">jay w guy</span></span>
        </span>
      </span>
      <span class="hub-brand__hub">HUB</span>
    </a>
    <nav class="hub-nav" aria-label="Main navigation">
      <a class="hub-nav__active" href="#tools">Tools</a>
      <a href="lookup.html">Player lookup</a>
      <a href="locker.html">Locker checker</a>
      <a href="/chat">Live chat</a>
    </nav>
    <button id="sound-toggle" class="sound-toggle" type="button" aria-pressed="false">
      <svg class="sound-icon sound-icon--off" viewBox="0 0 24 24" aria-hidden="true" fill="none"><path d="M4 10v4h4l5 4V6l-5 4H4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m17 9 5 6m0-6-5 6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
      <svg class="sound-icon sound-icon--on" viewBox="0 0 24 24" aria-hidden="true" fill="none"><path d="M4 10v4h4l5 4V6l-5 4H4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M16 9a5 5 0 0 1 0 6m2.5-8.5a8.5 8.5 0 0 1 0 11" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
      <span id="sound-label">SOUND OFF</span>
    </button>
  </header>

  <main class="hub-shell hub-main">
    <section class="hub-hero" aria-labelledby="hero-title">
      <div class="hub-hero__copy" data-reveal>
        <p class="hub-kicker"><span class="kicker-bar"></span> THE VRFS PLAYERS’ ROOM</p>
        <h1 id="hero-title">Your game.<br><em>Your hub.</em></h1>
        <p class="hub-lede">Player lookups, locker checks and live chat, all pitch-side. Pick a tool and get straight to it.</p>
        <div class="hub-actions">
          <a class="hub-button" href="lookup.html">Find a player <span aria-hidden="true">↗</span></a>
          <a class="hub-text-link" href="locker.html">Check a locker <span aria-hidden="true">→</span></a>
          <a class="hub-text-link" href="/chat">Live chat <span aria-hidden="true">→</span></a>
        </div>
        <div class="hub-proof"><span class="proof-mark">✓</span> Community-made <i></i> Free tools</div>
      </div>

      <div class="hub-poster" data-reveal aria-label="VRFS Hub logo and player tools">
        <div class="poster-lines" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
        <div class="poster-ring" aria-hidden="true"></div>
        <div class="poster-top"><span>VRFS / HUB</span><span>FIELD GUIDE 001</span></div>
        <div class="poster-center">
          <img src="assets/img/vrfs-logo.png" alt="VRFS">
          <p>PLAY THE<br><strong>COMMUNITY.</strong></p>
        </div>
        <div class="poster-bottom"><span>PLAYER LOOKUP</span><b>•</b><span>LOCKER CHECKER</span><b>•</b><span>LIVE CHAT</span></div>
      </div>
    </section>

    <section class="hub-stats" aria-label="VRFS Hub facts" data-reveal>
      <div><strong>03</strong><span>tools ready</span></div>
      <div><strong>2,416</strong><span>locker items</span></div>
      <p>All the essentials, in one place.</p>
    </section>

    <section id="tools" class="hub-tools" aria-labelledby="tools-title">
      <div class="section-heading" data-reveal>
        <div><p class="hub-kicker"><span class="kicker-bar"></span> PICK YOUR TOOL</p><h2 id="tools-title">Make your move.</h2></div>
        <p>Fast checks. Straight answers.</p>
      </div>

      <div class="tool-grid">
        <a class="tool-card" href="lookup.html" data-reveal>
          <div class="tool-card__top"><span>01 / PLAYER SEARCH</span><span class="tool-arrow" aria-hidden="true">↗</span></div>
          <div class="tool-icon" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><circle cx="20" cy="20" r="11"/><path d="m28 28 11 11"/><path d="M15 20h10m-5-5v10"/></svg></div>
          <h3>Player lookup</h3>
          <p>Search by numeric VRFS ID and bring up a player’s username and profile picture.</p>
          <span class="tool-card__link">Open player lookup <b aria-hidden="true">→</b></span>
        </a>

        <a class="tool-card" href="locker.html" data-reveal>
          <div class="tool-card__top"><span>02 / LOCKER SEARCH</span><span class="tool-arrow" aria-hidden="true">↗</span></div>
          <div class="tool-icon" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><path d="M8 17.5 24 9l16 8.5v19L24 45 8 36.5v-19Z"/><path d="m8.5 18 15.5 8 15.5-8M24 26v18m-8-31 16 9"/></svg></div>
          <h3>Locker checker</h3>
          <p>Browse all 2,416 items and see what the VRFS service reports for a player.</p>
          <span class="tool-card__link">Browse the locker <b aria-hidden="true">→</b></span>
          <span class="tool-card__note">Custom items, especially balls, can show false positives.</span>
        </a>

        <a class="tool-card" href="/chat" data-reveal>
          <div class="tool-card__top"><span>03 / LIVE CHAT</span><span class="tool-arrow" aria-hidden="true">↗</span></div>
          <div class="tool-icon" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><path d="M7 9h34v24H20l-10 8v-8H7Z"/></svg></div>
          <h3>Live chat</h3>
          <p>Talk to other VRFS players in real time. Log in to send messages.</p>
          <span class="tool-card__link">Open live chat <b aria-hidden="true">→</b></span>
        </a>
      </div>
    </section>

    <section class="hub-next" data-reveal>
      <span class="hub-next__index">NEXT UP / 004</span>
      <p><strong>More tools are on the way.</strong> This hub will grow with the VRFS community.</p>
      <span class="hub-next__mark" aria-hidden="true">+</span>
    </section>
  </main>

  <footer class="hub-footer">
    <div class="hub-shell hub-footer__inner">
      <a class="hub-brand hub-brand--small" href="index.html"><img src="assets/img/vrfs-logo.png" alt="VRFS"><span class="hub-brand__hub">HUB</span></a>
      <p>Made - Hodgy - The website is VC (part)</p>
      <span class="hub-footer__note">Fan-made community project · Not affiliated with VRFS</span>
    </div>
  </footer>
</body>
</html>
