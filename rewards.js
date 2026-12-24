'use strict';

/* Auras: daily quests, balance, reward shop and owner claim approval. */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const redis = require('./redis');

const PORT = Number(process.env.PORT) || 3000;

// cost in Auras, stock = how many exist in total
const REWARDS = {
  badge: { name: 'Exclusive badge + Discord role', cost: 300, stock: 50 },
  sc: { name: '50 SC', cost: 500, stock: 10 },
  card: { name: '£25 Meta gift card', cost: 1000, stock: 1 },
};

// type = what gets counted, goal = how many
const QUESTS = {
  time3: { text: 'Spend 3 minutes on the website', type: 'seconds', goal: 180, link: '/' },
  time6: { text: 'Spend 6 minutes on the website', type: 'seconds', goal: 360, link: '/' },
  lookup: { text: 'Look up a player', type: 'lookups', goal: 1, link: '/lookup' },
  lookup3: { text: 'Look up 3 different players', type: 'lookups', goal: 3, link: '/lookup' },
  pfp: { text: 'Download a profile picture', type: 'pfp', goal: 1, link: '/lookup' },
  locker: { text: 'Visit the locker checker', type: 'locker', goal: 1, link: '/locker' },
  check: { text: 'Check if a player owns an item', type: 'check', goal: 1, link: '/locker' },
  chat: { text: 'Send a message in live chat', type: 'chat', goal: 1, link: '/chat' },
};
const BONUS = 50; // for finishing all three

const r = (...args) => redis.command(...args);
const today = () => new Date().toISOString().slice(0, 10);
const dayKey = (uid) => `vrfs:quests:${today()}:${uid}`;

// 3 different quests per person per day, each worth 20, 30, 40, 50, 60 or 70
function questsFor(uid) {
  const roll = (text) => crypto.createHash('sha256').update(`${today()}|${uid}|${text}`).digest().readUInt32BE(0);
  const picked = [];
  for (const id of Object.keys(QUESTS).sort((a, b) => roll(a) - roll(b))) {
    if (picked.some((q) => q.type === QUESTS[id].type)) continue;
    picked.push({ id, ...QUESTS[id], reward: 20 + 10 * (roll(`pay${id}`) % 6) });
    if (picked.length === 3) break;
  }
  return picked;
}

async function local(route, request) {
  const response = await fetch(`http://127.0.0.1:${PORT}${route}`, { headers: { cookie: request.headers.cookie || '' } });
  return response.json();
}
const getUser = async (request) => (await local('/api/session', request)).user || null;

// Record something a person did, then pay any quest it finishes
async function progress(uid, type, amount, item) {
  const day = dayKey(uid);
  if (item && Number(await r('HSETNX', day, `seen:${item}`, '1')) !== 1) return; // same player twice
  const total = Number(await r('HINCRBY', day, type, amount));
  await r('EXPIRE', day, 172800);
  const quests = questsFor(uid);
  for (const q of quests) {
    if (q.type !== type || total < q.goal) continue;
    if (Number(await r('HSETNX', day, `paid:${q.id}`, '1')) === 1) await r('HINCRBY', 'vrfs:coins', uid, q.reward);
  }
  for (const q of quests) if (!(await r('HGET', day, `paid:${q.id}`))) return;
  if (Number(await r('HSETNX', day, 'bonus', '1')) === 1) await r('HINCRBY', 'vrfs:coins', uid, BONUS);
}

async function state(user) {
  const day = dayKey(user.uid);
  const quests = [];
  for (const q of questsFor(user.uid)) {
    const have = Math.min(q.goal, Number(await r('HGET', day, q.type)) || 0);
    quests.push({ ...q, have, done: Boolean(await r('HGET', day, `paid:${q.id}`)) });
  }
  const rewards = [];
  for (const [id, item] of Object.entries(REWARDS)) {
    const sold = Number(await r('HGET', 'vrfs:sold', id)) || 0;
    rewards.push({ id, name: item.name, cost: item.cost, left: Math.max(0, item.stock - sold) });
  }
  return {
    ok: true,
    balance: Number(await r('HGET', 'vrfs:coins', user.uid)) || 0,
    vrfs: user.vrfs === true,
    quests,
    bonus: BONUS,
    rewards,
  };
}

async function claim(user, id, discord) {
  const item = REWARDS[id];
  if (!item) return 'Unknown reward.';
  if (!user.vrfs) return 'Log in with your VRFS account to redeem.';
  if (!/^[A-Za-z0-9_.#]{2,37}$/.test(discord)) return 'Type your Discord username.';
  if (id === 'badge' && Number(await r('HSETNX', 'vrfs:badgeclaims', user.uid, '1')) !== 1) return 'You already claimed this one.';

  const undoBadge = () => (id === 'badge' ? r('HDEL', 'vrfs:badgeclaims', user.uid) : null);
  if (Number(await r('HINCRBY', 'vrfs:sold', id, 1)) > item.stock) {
    await r('HINCRBY', 'vrfs:sold', id, -1);
    await undoBadge();
    return 'Sold out.';
  }
  if (Number(await r('HINCRBY', 'vrfs:coins', user.uid, -item.cost)) < 0) {
    await r('HINCRBY', 'vrfs:coins', user.uid, item.cost);
    await r('HINCRBY', 'vrfs:sold', id, -1);
    await undoBadge();
    return 'Not enough Auras.';
  }
  const claimId = crypto.randomBytes(8).toString('hex');
  await r('HSET', 'vrfs:claims', claimId, JSON.stringify({
    claimId, id, reward: item.name, cost: item.cost, uid: user.uid, username: user.username, discord, time: Date.now(), status: 'waiting',
  }));
  return null;
}

async function decide(claimId, sent) {
  const raw = await r('HGET', 'vrfs:claims', claimId);
  if (!raw) return;
  const item = JSON.parse(raw);
  if (Number(await r('HSETNX', 'vrfs:decided', claimId, '1')) !== 1) return;
  if (!sent) {
    // Refund and put it back in stock
    await r('HINCRBY', 'vrfs:coins', item.uid, item.cost);
    await r('HINCRBY', 'vrfs:sold', item.id, -1);
    if (item.id === 'badge') await r('HDEL', 'vrfs:badgeclaims', item.uid);
  }
  item.status = sent ? 'sent' : 'refused';
  await r('HSET', 'vrfs:claims', claimId, JSON.stringify(item));
}

async function claims() {
  return ((await r('HVALS', 'vrfs:claims')) || []).map((raw) => JSON.parse(raw)).sort((a, b) => b.time - a.time);
}

/* ---------- Browser code (added to the end of xmas.js) ---------- */

function client() {
  if (window.kicksLoaded) return;
  window.kicksLoaded = true;

  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const get = async (url) => (await fetch(url, { credentials: 'same-origin' })).json();
  const post = async (url, body) => (await fetch(url, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
  })).json();

  const style = make('style');
  style.textContent = `
.kk-pill{display:inline-flex;align-items:center;gap:8px;padding:7px 14px 7px 8px;border:1px solid #7b2ff7;border-radius:999px;background:#1b0b33;color:#fff;font:700 14px Inter,sans-serif;cursor:pointer}
.kk-pill img{width:24px;height:24px}
.kk-float{position:fixed;top:10px;right:10px;z-index:90}
.kk-box{width:min(440px,calc(100% - 24px));padding:24px;border:1px solid #7b2ff7;border-radius:16px;background:linear-gradient(180deg,#1b0b33,#0d0a17);color:#fff;font:400 14px Inter,sans-serif;box-shadow:0 30px 80px rgba(123,47,247,.35)}
.kk-box::backdrop{background:rgba(5,2,12,.8)}
.kk-head{display:flex;align-items:center;gap:12px;margin-bottom:18px}
.kk-head img{width:44px;height:44px}
.kk-head h2{margin:0;font-size:22px}
.kk-box small{color:#b9a8d6}
.kk-total{margin-left:auto;font-size:24px;color:#c99bff}
.kk-quest{display:block;margin-bottom:10px;padding:14px;border:1px solid rgba(160,90,255,.3);border-radius:12px;background:rgba(160,90,255,.08);color:#fff;text-decoration:none;transition:transform .2s,border-color .2s}
.kk-quest:hover{transform:translateY(-2px);border-color:#b46bff}
.kk-done{border-color:#3ddc84;background:rgba(61,220,132,.08)}
.kk-line{display:flex;justify-content:space-between;gap:10px;font-weight:600}
.kk-line b{color:#c99bff;white-space:nowrap}
.kk-done .kk-line b{color:#3ddc84}
.kk-bar{height:8px;margin:10px 0 6px;border-radius:9px;background:rgba(255,255,255,.1);overflow:hidden}
.kk-bar i{display:block;height:100%;background:linear-gradient(90deg,#7b2ff7,#e055ff);transition:width .5s}
.kk-done .kk-bar i{background:#3ddc84}
.kk-bonus{text-align:center;color:#c99bff;font-weight:600}
.kk-plain{background:none!important;color:#fff!important}
.kk-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid rgba(217,185,122,.25)}
.kk-btn{display:inline-block;padding:8px 14px;margin:12px 8px 0 0;border:1px solid #d9b97a;border-radius:6px;background:#d9b97a;color:#10261c;font:700 13px Inter,sans-serif;cursor:pointer;text-decoration:none}`;
  document.head.append(style);

  const pill = make('button', 'kk-pill kk-float');
  const coin = make('img');
  coin.src = '/coin.png';
  coin.alt = 'Auras';
  const amount = make('span');
  pill.append(coin, amount);
  const box = make('dialog', 'kk-box');
  let data;

  function draw() {
    amount.textContent = data.balance.toLocaleString('en-GB');
    const left = 86400000 - (Date.now() % 86400000);
    const done = data.quests.filter((q) => q.done).length;

    const head = make('div', 'kk-head');
    const gem = make('img');
    gem.src = '/coin.png';
    gem.alt = '';
    const title = make('div');
    title.append(make('h2', '', 'Daily quests'), make('small', '', 'New in ' + Math.floor(left / 3600000) + 'h ' + Math.floor(left / 60000 % 60) + 'm'));
    head.append(gem, title, make('b', 'kk-total', data.balance.toLocaleString('en-GB')));
    box.replaceChildren(head);

    for (const q of data.quests) {
      const card = make('a', 'kk-quest' + (q.done ? ' kk-done' : ''));
      card.href = q.link;
      const top = make('div', 'kk-line');
      top.append(make('span', '', q.text), make('b', '', q.done ? 'Complete' : '+' + q.reward));
      const bar = make('div', 'kk-bar');
      const fill = make('i');
      fill.style.width = (q.done ? 100 : q.have / q.goal * 100) + '%';
      bar.append(fill);
      const count = q.type === 'seconds'
        ? Math.floor(q.have / 60) + ' of ' + q.goal / 60 + ' minutes'
        : q.have + ' of ' + q.goal;
      card.append(top, bar, make('small', '', q.done ? 'Auras added' : count));
      box.append(card);
    }

    box.append(make('p', 'kk-bonus', done === 3 ? 'All done. +' + data.bonus + ' bonus added.' : done + ' of 3 done. Finish all three for +' + data.bonus + ' bonus.'));
    const shop = make('a', 'kk-btn', 'Redeem rewards');
    shop.href = '/rewards';
    const close = make('button', 'kk-btn kk-plain', 'Close');
    close.onclick = () => box.close();
    box.append(shop, close);
  }

  async function refresh() {
    const next = await get('/api/rewards/state');
    if (!next.ok) return false;
    data = next;
    draw();
    return true;
  }

  async function claimsPanel(app) {
    const card = make('section', 'owner-card');
    app.append(card);
    async function load() {
      const res = await get('/api/rewards/claims');
      if (!res.ok) return;
      card.replaceChildren(make('h2', 'owner-h2', 'Reward claims'));
      if (!res.claims.length) card.append(make('p', 'owner-muted', 'No claims yet.'));
      for (const c of res.claims) {
        const row = make('div', 'kk-row');
        row.append(make('span', '', c.reward + ' | site: ' + c.username + ' (ID ' + c.uid + ') | Discord: ' + c.discord + ' | ' + new Date(c.time).toLocaleString('en-GB')));
        if (c.status === 'waiting') {
          const actions = make('span');
          for (const [label, sent] of [['Yes, sent', true], ['No, refund', false]]) {
            const button = make('button', 'kk-btn', label);
            button.onclick = async () => { await post('/api/rewards/decide', { claimId: c.claimId, sent }); load(); };
            actions.append(button);
          }
          row.append(actions);
        } else row.append(make('b', '', c.status === 'sent' ? 'Sent' : 'Refunded'));
        card.append(row);
      }
    }
    // The dashboard is hidden until the owner password is entered
    new MutationObserver(() => { if (!app.hidden) load(); }).observe(app, { attributes: true });
    if (!app.hidden) load();
  }

  (async () => {
    const app = document.getElementById('owner-app');
    if (app) claimsPanel(app);
    if (!(await refresh())) return;
    document.body.append(box);
    const header = document.querySelector('.hub-header__end');
    if (header) { pill.classList.remove('kk-float'); header.prepend(pill); }
    else document.body.append(pill);
    pill.onclick = async () => { await refresh(); box.showModal(); };

    const day = new Date().toISOString().slice(0, 10);
    try {
      if (location.pathname !== '/rewards' && localStorage.getItem('kk-seen') !== day) {
        localStorage.setItem('kk-seen', day);
        box.showModal();
      }
    } catch (_) { /* storage blocked */ }

    setInterval(async () => {
      if (document.hidden) return;
      await post('/api/rewards/ping');
      refresh();
    }, 30000);
  })();
}

/* ---------- Shop page ---------- */

function shop() {
  const list = document.getElementById('list');
  const note = document.getElementById('note');
  async function load() {
    const data = await (await fetch('/api/rewards/state')).json();
    if (!data.ok) { note.textContent = 'Log in to see your Auras and redeem rewards.'; return; }
    document.getElementById('balance').textContent = data.balance + ' Auras';
    note.textContent = data.vrfs ? '' : 'You need to be logged in with VRFS to redeem.';
    list.replaceChildren(...data.rewards.map((item) => {
      const card = document.createElement('section');
      const title = document.createElement('h2');
      title.textContent = item.name;
      const info = document.createElement('p');
      info.textContent = item.cost + ' Auras · ' + item.left + ' left';
      const button = document.createElement('button');
      button.textContent = item.left ? 'Claim' : 'Sold out';
      button.disabled = !item.left || data.balance < item.cost || !data.vrfs;
      button.onclick = async () => {
        const discord = prompt('Your Discord username (so we can send it):');
        if (!discord) return;
        button.disabled = true;
        const res = await (await fetch('/api/rewards/claim', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: item.id, discord: discord.trim().replace(/^@/, '') }),
        })).json();
        alert(res.ok ? 'Claimed. We will send it on Discord.' : res.error);
        load();
      };
      card.append(title, info, button);
      return card;
    }));
  }
  load();
}

const page = () => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rewards · VRFS Hub</title>
<style>body{margin:0;background:#0a1a13;color:#f4e6c4;font:400 15px Inter,system-ui,sans-serif}main{width:min(900px,100% - 32px);margin:0 auto;padding:40px 0}a{color:#d9b97a}h1{font-size:48px;margin:20px 0 4px}#balance{font-size:22px;color:#d9b97a}#list{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin-top:24px}section{padding:22px;border:1px solid rgba(217,185,122,.35);border-radius:12px;background:#10261c}h2{font-size:19px;margin:0}button{padding:10px 20px;border:0;border-radius:6px;background:#d9b97a;color:#10261c;font-weight:700;cursor:pointer}button:disabled{opacity:.45;cursor:default}</style>
<script src="/xmas.js" defer></script></head><body><main><a href="/">← Back to VRFS Hub</a><h1>Rewards</h1><div id="balance"></div><p id="note"></p><div id="list"></div></main><script>(${shop})();</script></body></html>`;

/* ---------- Routes ---------- */

function send(response, status, type, body) {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  response.end(body);
}
const json = (response, status, data) => send(response, status, 'application/json; charset=utf-8', JSON.stringify(data));

async function body(request) {
  let text = '';
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 2000) break;
  }
  try { return JSON.parse(text) || {}; } catch (_) { return {}; }
}

// Things the server can see people doing
const WATCH = {
  'GET /api/lookup': 'lookups',
  'GET /api/avatar': 'pfp',
  'GET /locker': 'locker',
  'GET /locker.html': 'locker',
  'POST /api/check': 'check',
  'POST /api/chat/send': 'chat',
};

module.exports = async function handleRewards(request, response, url) {
  const route = url.pathname;
  const key = `${request.method} ${route}`;

  if (WATCH[key] && request.headers.cookie) {
    // Count it, then let server.js carry on as normal
    const player = WATCH[key] === 'lookups' ? url.searchParams.get('uid') : null;
    getUser(request).then((user) => user && progress(user.uid, WATCH[key], 1, player)).catch((e) => console.error('Quest:', e.message));
    return false;
  }

  if (key === 'GET /xmas.js') {
    let code = '';
    try { code = fs.readFileSync(path.join(__dirname, 'xmas.js'), 'utf8'); } catch (_) { /* no xmas file */ }
    send(response, 200, 'text/javascript; charset=utf-8', `${code}\n;(${client})();\n`);
    return true;
  }
  if (key === 'GET /rewards') return send(response, 200, 'text/html; charset=utf-8', page()), true;
  if (key === 'GET /coin.png') return send(response, 200, 'image/png', fs.readFileSync(path.join(__dirname, 'coins.png'))), true;
  if (!route.startsWith('/api/rewards/')) return false;

  try {
    if (request.method === 'POST') {
      const origin = request.headers.origin;
      if ((origin && new URL(origin).host !== request.headers.host) || !String(request.headers['content-type']).startsWith('application/json')) {
        return json(response, 403, { ok: false, error: 'Bad request.' }), true;
      }
    }

    if (route === '/api/rewards/claims' || route === '/api/rewards/decide') {
      if ((await local('/api/owner/check', request)).owner !== true) return json(response, 403, { ok: false, error: 'Owners only.' }), true;
      if (key === 'POST /api/rewards/decide') {
        const data = await body(request);
        await decide(String(data.claimId), data.sent === true);
      }
      return json(response, 200, { ok: true, claims: await claims() }), true;
    }

    const user = await getUser(request);
    if (!user) return json(response, 401, { ok: false, error: 'Log in first.' }), true;

    if (key === 'POST /api/rewards/ping') {
      // Count 30 seconds at most once every 25 seconds
      if (await r('SET', `vrfs:ping:${user.uid}`, '1', 'EX', 25, 'NX')) {
        await progress(user.uid, 'seconds', 30);
      }
    } else if (key === 'POST /api/rewards/claim') {
      const data = await body(request);
      const error = await claim(user, String(data.id), String(data.discord || ''));
      return json(response, error ? 400 : 200, error ? { ok: false, error } : { ok: true }), true;
    }
    json(response, 200, await state(user));
  } catch (error) {
    console.error('Rewards error:', error.message);
    json(response, 500, { ok: false, error: 'Something went wrong.' });
  }
  return true;
};
