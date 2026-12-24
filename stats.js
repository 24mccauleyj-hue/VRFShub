'use strict';

/* Sign-up numbers for the owner dashboard only.
   GET /api/stats   needs the owner password
   GET /owner.js    your owner.js with the sign-up box added to the end */

const fs = require('node:fs');
const path = require('node:path');
const redis = require('./redis');

const PORT = Number(process.env.PORT) || 3000;

/* Runs in the browser */
function panel() {
  const app = document.getElementById('owner-app');
  if (!app) return;

  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  const style = make('style');
  style.textContent = `
.su{grid-column:1 / -1}
.su-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}
.su-stat{padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);text-align:center}
.su-stat b{display:block;font-size:26px;line-height:1.2}
.su-stat span{color:var(--dim);font-size:12px}
.su-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px;max-height:380px;margin:12px 0 0;padding:0;overflow:auto;list-style:none}
.su-person{display:flex;align-items:center;gap:10px;padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--bg)}
.su-pic{position:relative;flex:none;display:grid;place-items:center;width:40px;height:40px;overflow:hidden;border-radius:50%;background:#2b2d31;font-weight:700}
.su-pic img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.su-text{display:grid;min-width:0}
.su-text strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.su-text small{color:var(--dim);font-size:12px}
.su-vrfs small{color:#5fcf80}`;
  document.head.append(style);

  const card = make('section', 'dash-panel su');
  const stats = make('div', 'su-stats');
  const search = make('input');
  search.type = 'search';
  search.placeholder = 'Search name or ID';
  search.setAttribute('aria-label', 'Search sign-ups');
  const note = make('p', 'dash-muted', 'Loading…');
  const list = make('ul', 'su-list');
  card.append(make('h2', '', 'Sign-ups'), stats, search, note, list);
  app.append(card);

  let people = [];

  function draw() {
    const term = search.value.trim().toLowerCase();
    const shown = people.filter((p) => p.name.toLowerCase().includes(term) || (p.vrfs && p.id.includes(term)));
    note.textContent = shown.length ? '' : 'No one found.';
    list.replaceChildren(...shown.map((person) => {
      const row = make('li', 'su-person' + (person.vrfs ? ' su-vrfs' : ''));
      const pic = make('span', 'su-pic', person.name.charAt(0).toUpperCase());
      if (person.avatar) {
        const img = make('img');
        img.alt = '';
        img.loading = 'lazy';
        img.onerror = () => img.remove();
        img.src = person.avatar;
        pic.append(img);
      }
      const text = make('span', 'su-text');
      text.append(make('strong', '', person.name), make('small', '', person.vrfs ? 'VRFS linked · ID ' + person.id : 'Username only'));
      row.append(pic, text);
      return row;
    }));
  }

  async function load() {
    try {
      const data = await (await fetch('/api/stats', { credentials: 'same-origin' })).json();
      if (!data.ok) throw new Error(data.error);
      people = data.people;
      stats.replaceChildren(...[['Total', data.total], ['VRFS linked', data.vrfs], ['Username only', data.password]].map(([label, number]) => {
        const box = make('div', 'su-stat');
        box.append(make('b', '', String(number)), make('span', '', label));
        return box;
      }));
      draw();
    } catch (_) {
      note.textContent = 'Could not load the numbers. Refresh and try again.';
    }
  }

  search.addEventListener('input', draw);

  let loaded = false;
  const check = () => {
    if (app.hidden || loaded) return;
    loaded = true;
    load();
  };
  new MutationObserver(check).observe(app, { attributes: true });
  check();
}

async function isOwner(request) {
  const response = await fetch(`http://127.0.0.1:${PORT}/api/owner/check`, {
    headers: { cookie: request.headers.cookie || '' },
  });
  return (await response.json()).owner === true;
}

const picture = (id) => `https://userpic.vrfs.org/avatar/avatar-pics/${id}.png`;

async function collect() {
  const people = new Map();
  let password = 0;

  for (const raw of (await redis.command('HVALS', 'vrfs:users')) || []) {
    try {
      const user = JSON.parse(raw);
      const vrfs = user.vrfs === true;
      if (!vrfs) password += 1;
      people.set(String(user.id), { name: user.username, id: String(user.id), vrfs, avatar: picture(user.pfpId) });
    } catch (_) {
      /* skip a broken record */
    }
  }

  // VRFS logins that never set a password
  const names = (await redis.command('HGETALL', 'vrfs:names')) || [];
  const pairs = Array.isArray(names) ? names : Object.entries(names).flat();
  for (let i = 0; i < pairs.length; i += 2) {
    const id = String(pairs[i + 1]);
    if (!people.has(id)) people.set(id, { name: pairs[i], id, vrfs: true, avatar: picture(id) });
  }

  const list = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, total: list.length, password, vrfs: list.length - password, people: list };
}

module.exports = async function handleStats(request, response, url) {
  if (request.method !== 'GET') return false;

  if (url.pathname === '/owner.js') {
    const code = fs.readFileSync(path.join(__dirname, 'owner.js'), 'utf8');
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    response.end(`${code}\n;(${panel})();\n`);
    return true;
  }

  if (url.pathname !== '/api/stats') return false;

  let status = 200;
  let data;
  try {
    if (await isOwner(request)) data = await collect();
    else [status, data] = [403, { ok: false, error: 'Owners only.' }];
  } catch (error) {
    console.error('Stats error:', error.message);
    [status, data] = [500, { ok: false, error: 'Could not load.' }];
  }
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
  return true;
};
