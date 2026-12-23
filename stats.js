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

  const card = document.createElement('section');
  card.className = 'owner-card';
  card.innerHTML = '<h2 class="owner-h2">Sign-ups</h2><p class="owner-muted">Loading…</p><ul class="owner-list" style="max-height:360px;overflow:auto"></ul>';
  app.append(card);
  const summary = card.querySelector('p');
  const list = card.querySelector('ul');

  async function load() {
    try {
      const data = await (await fetch('/api/stats', { credentials: 'same-origin' })).json();
      if (!data.ok) throw new Error(data.error);
      summary.textContent = data.total + ' people in total. ' + data.vrfs + ' use a VRFS account, ' + data.password + ' signed up with a username only.';
      list.replaceChildren(...data.people.map((person) => {
        const row = document.createElement('li');
        row.className = 'owner-row';
        row.style.display = 'flex';
        row.style.justifyContent = 'space-between';
        const name = document.createElement('strong');
        name.textContent = person.name;
        const kind = document.createElement('span');
        kind.className = 'owner-row__id';
        kind.textContent = person.vrfs ? 'VRFS linked · ID ' + person.id : 'Username only';
        row.append(name, kind);
        return row;
      }));
    } catch (_) {
      summary.textContent = 'Could not load the numbers. Refresh and try again.';
    }
  }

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

async function collect() {
  const people = new Map();
  let password = 0;

  for (const raw of (await redis.command('HVALS', 'vrfs:users')) || []) {
    try {
      const user = JSON.parse(raw);
      const vrfs = user.vrfs === true;
      if (!vrfs) password += 1;
      people.set(String(user.id), { name: user.username, id: String(user.id), vrfs });
    } catch (_) {
      /* skip a broken record */
    }
  }

  // VRFS logins that never set a password
  const names = (await redis.command('HGETALL', 'vrfs:names')) || [];
  const pairs = Array.isArray(names) ? names : Object.entries(names).flat();
  for (let i = 0; i < pairs.length; i += 2) {
    const id = String(pairs[i + 1]);
    if (!people.has(id)) people.set(id, { name: pairs[i], id, vrfs: true });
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