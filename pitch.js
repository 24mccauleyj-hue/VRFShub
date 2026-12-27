/* Home page: three players pass a ball between the three tools.
   Point at a tool and the ball gets passed to that player. */
(() => {
  "use strict";

  const box = document.querySelector(".pitch");
  if (!box) return;
  const canvas = box.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const links = [...box.querySelectorAll("a")];
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- Camera. The pitch is in metres: x along, y across, z up ---------- */
  let W = 0, H = 0, cam;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };

  let sway = 0, swayTo = 0;
  function aim() {
    const small = W < 800;
    const from = small ? [66 + sway * 5, -52, 40] : [56 + sway * 6, -46, 33];
    const to = small ? [72, 24, 0] : [70, 22, 0];
    const f = unit(sub(to, from));
    const r = unit(cross(f, [0, 0, 1]));
    cam = { from, f, r, u: cross(r, f), zoom: small ? W * 1.36 : Math.min(W * .98, H * 1.7), cx: W * (small ? .5 : .68), cy: H * (small ? .46 : W < 1100 ? .68 : .6) };
  }
  function see(x, y, z = 0) {
    const v = sub([x, y, z], cam.from);
    const d = Math.max(dot(v, cam.f), 1);
    return [cam.cx + cam.zoom * dot(v, cam.r) / d, cam.cy - cam.zoom * dot(v, cam.u) / d, cam.zoom / d];
  }

  /* ---------- Pitch ---------- */
  const arc = (cx, cy, r, a, b) => Array.from({ length: 49 }, (_, i) => {
    const t = a + (b - a) * i / 48;
    return [cx + Math.cos(t) * r, cy + Math.sin(t) * r];
  });
  /* A small-sided pitch: 56 by 44 metres */
  const L = 44, R = 100, N = 4, F = 48, MX = 72, MY = 26;
  const lines = [
    [[L, N], [R, N], [R, F], [L, F], [L, N]],
    [[MX, N], [MX, F]],
    arc(MX, MY, 7, 0, Math.PI * 2),
    [[R, 14], [R - 9, 14], [R - 9, 38], [R, 38]],
    [[L, 14], [L + 9, 14], [L + 9, 38], [L, 38]],
  ];

  function shape(points, colour) {
    ctx.beginPath();
    points.forEach((p, i) => { const s = see(...p); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); });
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
  }

  function drawPitch(grown) {
    for (let x = L; x < R; x += 14) shape([[x, N], [x + 7, N], [x + 7, F], [x, F]], "#cc0500");
    ctx.strokeStyle = "#fff";
    ctx.lineJoin = "round";
    lines.forEach((line, n) => {
      const part = Math.min(1, Math.max(0, grown * 1.7 - n * .1));
      if (!part) return;
      const pts = line.map((p) => see(...p));
      let left = 0;
      const gaps = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
      left = gaps.reduce((a, b) => a + b, 0) * part;
      ctx.lineWidth = W < 800 ? 2 : 3;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 0; i < gaps.length && left > 0; i++) {
        const k = Math.min(1, left / gaps[i]);
        ctx.lineTo(pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k);
        left -= gaps[i];
      }
      ctx.stroke();
    });
  }

  /* ---------- Players: headset on, ready to play ---------- */
  const team = [
    { at: [58, 13], number: "7", skin: "#8d5a3a" },
    { at: [86, 18], number: "10", skin: "#e8b48c" },
    { at: [77, 37], number: "9", skin: "#5b3a28" },
  ];
  const SIZE = 9.5; // taller than life, so they read from up here

  function poly(points, colour) {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
  }
  function limb(x1, y1, x2, y2, width, colour) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.strokeStyle = colour;
    ctx.stroke();
  }

  function drawPlayer(p, now, drop, kick, face) {
    const [sx, sy, scale] = see(...p.at);
    const u = scale * (W < 800 ? 12 : SIZE) / 20; // the figure is 20 units tall
    const fall = (1 - drop) * 260;
    const bob = calm ? 0 : Math.sin(now / 260 + p.at[0]) * .28;

    ctx.beginPath();
    ctx.ellipse(sx + u * 2.4, sy, u * 5.2 * drop, u * 1.5 * drop, 0, 0, 7);
    ctx.fillStyle = "rgba(90,0,0,.45)";
    ctx.fill();

    ctx.save();
    ctx.translate(sx, sy - fall);
    ctx.scale(u * face, u);

    const swing = Math.sin(kick * Math.PI) * 4.2;
    limb(-1.4, -6.4, -1.8, -1, 1.7, "#fff");
    limb(-2.2, -.6, -.9, -.6, 1.5, "#111");
    limb(1.4, -6.4, 1.8 + swing, -1 - swing * .35, 1.7, "#fff");
    limb(1.5 + swing, -.6 - swing * .4, 2.9 + swing, -.7 - swing * .5, 1.5, "#111");

    ctx.translate(0, bob);
    poly([[-3, -9.4], [3, -9.4], [3.4, -5.4], [.3, -5.4], [0, -6.6], [-.3, -5.4], [-3.4, -5.4]], "#111");

    const reach = 1.2 + bob * 2 + swing * .3;
    limb(-3.2, -13.8, -5.2, -11 - reach * .5, 1.7, "#fff");
    limb(3.2, -13.8, 5.4, -11.4 - reach * .5, 1.7, "#dedede");
    limb(-5.2, -11 - reach * .5, -5.5, -10 - reach, 1.7, p.skin);
    limb(5.4, -11.4 - reach * .5, 6.1, -10.6 - reach, 1.7, p.skin);

    poly([[-3.4, -15], [-1.2, -15.6], [1.2, -15.6], [3.4, -15], [3.2, -8.8], [-3.2, -8.8]], "#fff");
    poly([[1.5, -15.5], [3.4, -15], [3.2, -8.8], [1.1, -8.8]], "#dedede");

    ctx.save();
    ctx.scale(face, 1); // keep the number the right way round
    ctx.fillStyle = "#e10600";
    ctx.font = "italic 900 4.4px Archivo, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(p.number, -.1, -10.4);
    ctx.restore();

    ctx.beginPath(); ctx.arc(0, -17.9, 2.35, 0, 7); ctx.fillStyle = p.skin; ctx.fill();
    ctx.beginPath(); ctx.arc(0, -18.2, 2.45, Math.PI * .98, Math.PI * 2.02); ctx.fillStyle = "#1c1210"; ctx.fill();
    limb(-2.1, -18.1, 2, -18.1, .6, "#111");
    ctx.beginPath(); ctx.roundRect(-.3, -19.2, 3.5, 2.2, .7); ctx.fillStyle = "#111"; ctx.fill();
    ctx.beginPath(); ctx.roundRect(2.5, -18.8, .5, 1.4, .2); ctx.fillStyle = "#fff"; ctx.fill();
    ctx.restore();

    return [sx, sy, u];
  }

  /* ---------- Ball: twelve black patches on a turning sphere ---------- */
  const g = (1 + Math.sqrt(5)) / 2;
  const patches = [];
  for (const a of [-1, 1]) for (const b of [-g, g]) patches.push(unit([0, a, b]), unit([a, b, 0]), unit([b, 0, a]));

  function drawBall(x, y, z, turn) {
    const ground = see(x, y);
    const [sx, sy, scale] = see(x, y, z + 1);
    const r = scale * 1.15;
    const thin = Math.max(.35, 1 - z / 16);
    ctx.beginPath();
    ctx.ellipse(ground[0] + r * .5, ground[1], r * 1.1 * thin, r * .42 * thin, 0, 0, 7);
    ctx.fillStyle = "rgba(90,0,0,.5)";
    ctx.fill();

    ctx.save();
    ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7); ctx.fillStyle = "#fff"; ctx.fill(); ctx.clip();
    const c = Math.cos(turn), s = Math.sin(turn);
    ctx.fillStyle = "#111";
    for (const [px, py, pz] of patches) {
      const qx = px * c + pz * s, qz = pz * c - px * s;
      const ry = py * .9 - qz * .43, rz = qz * .9 + py * .43;
      if (rz < .05) continue;
      ctx.beginPath();
      ctx.ellipse(sx + qx * r, sy + ry * r, r * .33, r * .33 * Math.max(rz, .2), Math.atan2(ry, qx) + Math.PI / 2, 0, 7);
      ctx.fill();
    }
    ctx.beginPath(); ctx.arc(sx - r * .35, sy - r * .4, r * 1.35, 0, 7); ctx.rect(sx + r * 2, sy - r * 2, -r * 4, r * 4);
    ctx.fillStyle = "rgba(0,0,0,.2)"; ctx.fill("evenodd");
    ctx.restore();
  }

  /* ---------- The passing ---------- */
  const PASS = 950, HOLD = 1150, INTRO = 1500;
  let holder = 0, target = 1, wanted = -1, since = 0, passing = false;
  const spot = (i, side = 1) => [team[i].at[0] + 2.6 * side, team[i].at[1] - 1.6];
  const ease = (t) => 1 - Math.pow(1 - t, 3);

  function choose() {
    if (wanted >= 0) return wanted === holder ? -1 : wanted;
    return (holder + 1 + Math.floor(Math.random() * 2)) % 3;
  }

  let start = 0;
  const spread = () => { const small = W < 800; team[0].at = small ? [55, 9] : [58, 13]; team[1].at = small ? [89, 11] : [86, 18]; team[2].at = small ? [71, 44] : [77, 37]; };
  function draw(now) {
    start ||= now;
    const age = calm ? 1e9 : now - start;
    sway += (swayTo - sway) * .05;
    aim();
    ctx.clearRect(0, 0, W, H);
    drawPitch(calm ? 1 : Math.min(1, age / 1700));

    if (!calm && age > INTRO) {
      since ||= now;
      if (!passing && now - since > (wanted >= 0 && wanted !== holder ? 160 : HOLD)) {
        target = choose();
        if (target >= 0) { passing = true; since = now; }
      }
      if (passing && now - since >= PASS) { passing = false; holder = target; since = now; }
    }

    const t = passing ? (now - since) / PASS : 0;
    const a = spot(holder), b = passing ? spot(target) : a;
    const k = t;
    let bx = a[0] + (b[0] - a[0]) * k, by = a[1] + (b[1] - a[1]) * k, bz = Math.sin(k * Math.PI) * 9;
    if (!passing && !calm && age > INTRO) bz = Math.abs(Math.sin((now - since) / 190)) * 2.4 * Math.exp(-(now - since) / 420);
    if (age < INTRO) bz = 30 * Math.pow(1 - Math.min(1, Math.max(0, (age - 800) / 650)), 2);

    if (passing) {
      ctx.setLineDash([3, 11]);
      ctx.lineCap = "round";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#fff";
      ctx.beginPath();
      for (let i = 0; i <= 30; i++) {
        const q = Math.max(0, k - .55) + (k - Math.max(0, k - .55)) * i / 30;
        const p = see(a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q, Math.sin(q * Math.PI) * 9 + 1);
        i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    /* Furthest away first, so nearer things overlap properly */
    const ballX = see(bx, by)[0];
    const things = team.map((p, i) => ({ y: p.at[1], go() {
      const drop = calm ? 1 : ease(Math.min(1, Math.max(0, (age - 500 - i * 160) / 600)));
      if (!drop) return;
      const kick = passing && i === holder ? Math.min(1, t * 3) : 0;
      const look = passing ? (ballX >= see(...p.at)[0] || i === holder ? 1 : -1) : i === holder ? 1 : ballX >= see(...p.at)[0] ? 1 : -1;
      const [sx, sy, u] = drawPlayer(p, now, drop, kick, look);
      const link = links[i];
      const half = link.offsetWidth / 2;
      const x = Math.min(W - half - 10, Math.max(half + 10, sx));
      link.style.transform = `translate(${(x - half).toFixed(1)}px, ${(sy + u * 2.4).toFixed(1)}px)`;
      link.classList.toggle("is-on", drop > .9);
    } }));
    if (calm || age > 800) things.push({ y: by, go: () => drawBall(bx, by, bz, now / (passing ? 110 : 900)) });
    things.sort((p, q) => q.y - p.y).forEach((thing) => thing.go());
  }

  function size() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    W = box.clientWidth;
    H = box.clientHeight;
    spread();
    canvas.width = W * ratio;
    canvas.height = H * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (calm) draw(performance.now());
  }
  new ResizeObserver(size).observe(box);
  size();
  if (calm) { document.fonts?.ready.then(() => draw(performance.now())); return; }

  links.forEach((link, i) => {
    const on = () => { wanted = i; };
    const off = () => { wanted = -1; };
    link.addEventListener("pointerenter", on);
    link.addEventListener("focus", on);
    link.addEventListener("pointerleave", off);
    link.addEventListener("blur", off);
  });
  box.parentElement.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse") swayTo = event.clientX / innerWidth * 2 - 1;
  });

  /* Only runs while it can be seen */
  let frame = 0;
  const loop = (now) => { draw(now); frame = requestAnimationFrame(loop); };
  new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame);
    if (entry.isIntersecting) frame = requestAnimationFrame(loop);
  }).observe(box);
})();
