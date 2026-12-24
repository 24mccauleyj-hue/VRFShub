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
  // Pressing Yes on a badge claim puts the badge on their account
  if (sent && item.id === 'badge') {
    const saved = await r('HGET', 'vrfs:badges', item.uid);
    const list = saved ? JSON.parse(saved) : [];
    if (!list.includes('quest')) await r('HSET', 'vrfs:badges', item.uid, JSON.stringify([...list, 'quest']));
  }
  item.status = sent ? 'sent' : 'refused';
  await r('HSET', 'vrfs:claims', claimId, JSON.stringify(item));
}

async function claims() {
  return ((await r('HVALS', 'vrfs:claims')) || []).map((raw) => JSON.parse(raw)).sort((a, b) => b.time - a.time);
}

// Turn a username into the ID their Auras are saved under
async function findIds(name) {
  const wanted = name.toLowerCase();
  const ids = new Set();
  for (const raw of (await r('HVALS', 'vrfs:users')) || []) {
    const user = JSON.parse(raw);
    if (String(user.username).toLowerCase() === wanted) ids.add(String(user.id));
  }
  const vrfsId = await r('HGET', 'vrfs:names', wanted);
  if (vrfsId) ids.add(String(vrfsId));
  return [...ids];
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
.kk-count{margin-left:10px;padding:3px 10px;border-radius:999px;background:#d9b97a;color:#10261c;font:700 12px Inter,sans-serif;vertical-align:middle}
.kk-req{margin-top:12px;padding:16px;border:1px solid rgba(255,255,255,.14);border-left:4px solid #d9b97a;border-radius:14px;background:rgba(255,255,255,.05);font:400 14px Inter,sans-serif}
.kk-sent{border-left-color:#3ddc84}.kk-refused{border-left-color:#ff7b7b}
.kk-req-top{display:flex;justify-content:space-between;align-items:center;gap:10px}
.kk-tag{padding:3px 10px;border-radius:999px;background:rgba(255,255,255,.1);font-size:12px;font-weight:700;white-space:nowrap}
.kk-sent .kk-tag{color:#3ddc84}.kk-refused .kk-tag{color:#ff9b9b}
.kk-req dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:12px 0 0}
.kk-req dt{opacity:.6}.kk-req dd{margin:0;font-weight:600;overflow-wrap:anywhere;user-select:all}
.kk-actions{display:flex;gap:8px;margin-top:14px}
.kk-actions button{flex:1;padding:10px;border-radius:9px;font:700 13px Inter,sans-serif;cursor:pointer}
.kk-yes{border:0;background:#3ddc84;color:#082014}
.kk-no{border:1px solid #ff7b7b;background:transparent;color:#ff9b9b}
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

  // Owner only: give or take Auras by player ID
  function aurasPanel(app) {
    const card = make('section', 'dash-panel');
    const form = make('form');
    const field = (label, id) => {
      const text = make('label', '', label);
      text.htmlFor = id;
      const input = make('input');
      input.id = id;
      input.type = 'text';
      input.autocomplete = 'off';
      form.append(text, input);
      return input;
    };
    const uid = field('Username or player ID', 'aura-id');
    const amount = field('Amount of Auras', 'aura-amount');
    amount.inputMode = 'numeric';
    const note = make('p', 'dash-muted');
    note.setAttribute('role', 'status');
    for (const [label, sign] of [['Give Auras', 1], ['Remove Auras', -1]]) {
      const button = make('button', 'dash-button', label);
      button.type = 'button';
      button.style.marginRight = '8px';
      button.onclick = async () => {
        const id = uid.value.trim();
        const number = Number(amount.value.trim());
        if (!id || !Number.isInteger(number) || number < 1 || number > 100000) {
          note.textContent = 'Type a username or ID and a whole number from 1 to 100,000.';
          return;
        }
        button.disabled = true;
        const res = await post('/api/rewards/auras', { who: id, amount: sign * number });
        button.disabled = false;
        note.textContent = res.ok ? 'Done. ' + id + ' now has ' + res.balance + ' Auras.' : res.error;
        if (res.ok) amount.value = '';
      };
      form.append(button);
    }
    form.onsubmit = (event) => event.preventDefault();
    card.append(make('h2', '', 'Auras'), form, note);
    app.append(card);
  }

  async function claimsPanel(app) {
    const card = make('section', 'dash-panel');
    app.append(card);
    async function load() {
      const res = await get('/api/rewards/claims');
      if (!res.ok) return;
      const waiting = res.claims.filter((c) => c.status === 'waiting').length;
      const title = make('h2', '', 'Reward requests');
      title.append(make('span', 'kk-count', waiting + ' waiting'));
      card.replaceChildren(title);
      if (!res.claims.length) card.append(make('p', 'dash-muted', 'No requests yet.'));
      // Waiting requests go to the top
      const sorted = [...res.claims].sort((x, y) => (y.status === 'waiting') - (x.status === 'waiting'));
      for (const c of sorted) {
        const row = make('article', 'kk-req kk-' + c.status);
        const top = make('div', 'kk-req-top');
        top.append(make('strong', '', c.reward), make('span', 'kk-tag', { waiting: 'Waiting', sent: 'Sent', refused: 'Refunded' }[c.status]));
        const info = make('dl');
        for (const [label, value] of [['Player', c.username], ['ID', c.uid], ['Discord', c.discord], ['Cost', c.cost + ' Auras'], ['Asked', new Date(c.time).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })]]) {
          info.append(make('dt', '', label), make('dd', '', String(value)));
        }
        row.append(top, info);
        if (c.status === 'waiting') {
          const actions = make('div', 'kk-actions');
          for (const [label, sent] of [['Yes, sent', true], ['No, refund', false]]) {
            const button = make('button', sent ? 'kk-yes' : 'kk-no', label);
            button.type = 'button';
            button.onclick = async () => { button.disabled = true; await post('/api/rewards/decide', { claimId: c.claimId, sent }); load(); };
            actions.append(button);
          }
          row.append(actions);
        }
        card.append(row);
      }
    }
    // The dashboard is hidden until the owner password is entered
    new MutationObserver(() => { if (!app.hidden) load(); }).observe(app, { attributes: true });
    if (!app.hidden) load();
  }

  (async () => {
    const app = document.getElementById('owner-app');
    if (app) {
      aurasPanel(app);
      claimsPanel(app);
    }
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
  const $ = (id) => document.getElementById(id);
  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const art = { badge: 'BADGE', sc: '50 SC', card: '£25' };
  let chosen;

  async function load() {
    const data = await (await fetch('/api/rewards/state')).json();
    if (!data.ok) { $('note').textContent = 'Log in to see your Auras and redeem rewards.'; $('login').hidden = false; return; }
    $('balance').textContent = data.balance.toLocaleString('en-GB');
    $('note').textContent = data.vrfs ? '' : 'Log in with your VRFS account to redeem.';
    $('list').replaceChildren(...data.rewards.map((item) => {
      const card = make('article', 'card ' + item.id);
      const need = Math.max(0, item.cost - data.balance);
      const bar = make('div', 'bar');
      const fill = make('i');
      fill.style.width = Math.min(100, data.balance / item.cost * 100) + '%';
      bar.append(fill);
      const price = make('p', 'price');
      const gem = make('img');
      gem.src = '/coin.png';
      gem.alt = 'Auras';
      price.append(gem, item.cost.toLocaleString('en-GB'));
      const button = make('button', '', !item.left ? 'Sold out' : need ? need + ' more needed' : !data.vrfs ? 'VRFS login needed' : 'Claim now');
      button.disabled = !item.left || need > 0 || !data.vrfs;
      button.onclick = () => {
        chosen = item;
        $('what').textContent = item.name + ' for ' + item.cost + ' Auras';
        $('error').textContent = '';
        $('claim').showModal();
      };
      const picture = make('div', 'art', art[item.id]);
      if (item.id === 'badge') {
        const img = make('img');
        img.src = '/assets/img/badges/badgequest.png';
        img.alt = 'Quest badge';
        img.style.cssText = 'width:120px;height:120px;object-fit:contain';
        picture.replaceChildren(img);
      }
      card.append(make('span', 'stock', item.left + ' left'), picture, make('h2', '', item.name), price, bar, button);
      return card;
    }));
  }

  $('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('send').disabled = true;
    const discord = $('discord').value.trim().replace(/^@/, '');
    const res = await (await fetch('/api/rewards/claim', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: chosen.id, discord }),
    })).json();
    $('send').disabled = false;
    if (!res.ok) { $('error').textContent = res.error; return; }
    $('claim').close();
    await load();
    $('note').textContent = 'Claimed. We will send it to you on Discord.';
  });
  $('cancel').onclick = () => $('claim').close();
  load();
  setInterval(load, 30000);
}

const CSS = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:radial-gradient(60% 50% at 50% 0,#3b1274 0,transparent 70%),radial-gradient(40% 40% at 90% 90%,#2a0d55 0,transparent 70%),#0a0612;background-attachment:fixed;color:#fff;font:400 15px Inter,system-ui,sans-serif}
main{width:min(1040px,100% - 32px);margin:0 auto;padding:28px 0 64px}
a{color:#c99bff;text-decoration:none;font-weight:700}
[hidden]{display:none!important}
.hero{text-align:center;padding:24px 0 36px}
.gem{width:120px;filter:drop-shadow(0 0 40px #9b4dff);animation:float 4s ease-in-out infinite}
@keyframes float{50%{transform:translateY(-12px)}}
h1{margin:12px 0 0;font:800 clamp(3rem,10vw,5.5rem)/1 "Barlow Condensed",sans-serif;text-transform:uppercase;background:linear-gradient(90deg,#fff,#c99bff,#e055ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.wallet{display:inline-block;margin-top:18px;padding:14px 36px;border:1px solid #7b2ff7;border-radius:999px;background:rgba(123,47,247,.18);box-shadow:0 0 40px rgba(123,47,247,.35)}
.wallet b{font-size:34px;margin-right:8px}
#note{min-height:20px;color:#d8c2ff;font-weight:600}
#list{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px}
.card{position:relative;display:flex;flex-direction:column;padding:22px;border:1px solid rgba(160,90,255,.35);border-radius:20px;background:linear-gradient(180deg,rgba(123,47,247,.18),rgba(20,10,38,.9));transition:transform .25s,box-shadow .25s,border-color .25s}
.card:hover{transform:translateY(-8px);border-color:#c06bff;box-shadow:0 24px 60px rgba(123,47,247,.4)}
.art{display:grid;place-items:center;height:150px;margin:28px 0 18px;border-radius:14px;background:linear-gradient(135deg,#7b2ff7,#e055ff);font:800 3.2rem "Barlow Condensed",sans-serif;letter-spacing:.04em;text-shadow:0 4px 20px rgba(0,0,0,.4)}
.card.card .art{background:linear-gradient(135deg,#3a0ca3,#b5179e)}
.stock{position:absolute;top:16px;right:18px;padding:4px 12px;border-radius:999px;background:rgba(255,255,255,.1);font-size:12px;font-weight:700}
h2{margin:0;font-size:19px;min-height:48px}
.price{display:flex;align-items:center;gap:8px;margin:10px 0;font-size:26px;font-weight:800}
.price img{width:28px}
.bar{height:9px;border-radius:9px;background:rgba(255,255,255,.1);overflow:hidden}
.bar i{display:block;height:100%;background:linear-gradient(90deg,#7b2ff7,#e055ff)}
button{width:100%;margin-top:16px;padding:13px;border:0;border-radius:12px;background:linear-gradient(90deg,#7b2ff7,#d24bff);color:#fff;font:700 14px Inter,sans-serif;cursor:pointer}
button:disabled{background:rgba(255,255,255,.09);color:#a995c9;cursor:default}
.earn{margin-top:36px;padding:22px;border:1px dashed rgba(160,90,255,.45);border-radius:16px;text-align:center;color:#d8c2ff}
dialog{width:min(400px,calc(100% - 32px));padding:24px;border:1px solid #7b2ff7;border-radius:18px;background:#140a26;color:#fff}
dialog::backdrop{background:rgba(5,2,12,.8)}
dialog h2{min-height:0}
input{width:100%;padding:13px;border:1px solid #7b2ff7;border-radius:10px;background:#0a0612;color:#fff;font:inherit}
#cancel{background:none;margin-top:6px}
#error{color:#ff8fa3}
@media(prefers-reduced-motion:reduce){.gem{animation:none}}`;

const page = () => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rewards · VRFS Hub</title>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@800&family=Inter:wght@400;600;700;800&display=swap" rel="stylesheet"><style>${CSS}</style></head>
<body><main><a href="/">← Back to VRFS Hub</a>
<header class="hero"><img class="gem" src="/coin.png" alt=""><h1>Aura Shop</h1><div class="wallet"><b id="balance">0</b>Auras</div><p id="note"></p><a id="login" href="/login" hidden>Log in</a></header>
<div id="list"></div>
<p class="earn">Earn Auras with 3 new quests every day. Finish all three for a bonus. <a href="/">Go to quests</a></p></main>
<dialog id="claim"><form id="form"><h2>Claim reward</h2><p id="what"></p><input id="discord" placeholder="Your Discord username" required maxlength="37" autocomplete="off"><p id="error"></p><button id="send">Confirm claim</button><button type="button" id="cancel">Cancel</button></form></dialog>
<script>(${shop})();</script></body></html>`;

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
  if (key === 'GET /assets/img/badges/badgequest.png') {
    // Find the picture even if the capitals differ, or it was saved as badgequest.png.png
    for (const folder of ['assets/img/badges', 'assets/img', '.']) {
      const dir = path.join(__dirname, folder);
      if (!fs.existsSync(dir)) continue;
      const file = fs.readdirSync(dir).find((name) => /^badge[ _-]?quest(\.png)+$/i.test(name));
      if (file) return send(response, 200, 'image/png', fs.readFileSync(path.join(dir, file))), true;
    }
    console.error('badgequest.png was not found. Is it pushed to GitHub?');
    return send(response, 404, 'text/plain', 'Not found'), true;
  }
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

    if (key === 'POST /api/rewards/auras') {
      if ((await local('/api/owner/check', request)).owner !== true) return json(response, 403, { ok: false, error: 'Owners only.' }), true;
      const data = await body(request);
      const who = String(data.who || '').trim();
      const amount = Number(data.amount);
      if (!who || who.length > 64 || !Number.isInteger(amount) || !amount || Math.abs(amount) > 100000) {
        return json(response, 400, { ok: false, error: 'Check the name or ID and the amount.' }), true;
      }
      const ids = /^\d{1,20}$/.test(who) ? [who] : await findIds(who);
      if (!ids.length) return json(response, 404, { ok: false, error: 'No one on the site has that username. Try their player ID.' }), true;
      if (ids.length > 1) return json(response, 409, { ok: false, error: 'More than one person has that name. Use an ID: ' + ids.join(' or ') }), true;
      const uid = ids[0];
      let balance = Number(await r('HINCRBY', 'vrfs:coins', uid, amount));
      if (balance < 0) balance = Number(await r('HINCRBY', 'vrfs:coins', uid, -balance)); // never below zero
      return json(response, 200, { ok: true, balance }), true;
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
