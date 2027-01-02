'use strict';

/* FIRST KICK dashboards: login, the owner's page and one page for every league. */

const http = require('http');
const fs = require('fs');
const path = require('path');
const auth = require('./auth');
const fk = require('./firstkick');
const requests = require('./requests');
const sanctions = require('./sanctions');
const help = require('./help');
const kicks = require('./kicks');
const career = require('./career');

const PORT = Number(process.env.PORT) || 3000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ttf': 'font/ttf' };
const SAFE = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

/* Only these files can be opened. */
const files = new Map([['/', 'index.html'], ['/index.html', 'index.html'], ['/owner', 'index.html'], ['/owner.html', 'index.html'], ['/help', 'help.html'], ['/desk.js', 'desk.js'], ['/desk.css', 'desk.css'], ['/site.css', 'site.css'], ['/site.js', 'site.js'], ['/assets/logo.png', 'assets/logo.png']]);
for (const dir of ['help', 'badges', 'items', 'fonts', 'leagues', 'spin']) {
  const full = path.join(__dirname, 'assets', dir);
  if (fs.existsSync(full)) for (const f of fs.readdirSync(full)) if (TYPES[path.extname(f)]) files.set(`/assets/${dir}/${f}`, `assets/${dir}/${f}`);
}

function send(response, status, data, headers = {}) {
  response.writeHead(status, { ...SAFE, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  response.end(JSON.stringify(data));
}
async function read(request, most) {
  const chunks = [];
  let size = 0;
  for await (const c of request) {
    size += c.length;
    if (size > most) throw new Error('too big');
    chunks.push(c);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!body || typeof body !== 'object') throw new Error('no object');
  return body;
}
/* Another website can't send requests in your name. */
function own(request) {
  const origin = request.headers.origin;
  if (origin) { try { if (new URL(origin).host !== request.headers.host) return false; } catch { return false; } }
  return request.headers['x-requested-with'] === 'vrfs-hub'; // the game sends this too
}

async function api(request, response, route) {
  const post = request.method === 'POST';
  if (!post && request.method !== 'GET') return send(response, 405, { ok: false, error: 'Wrong method.' });
  let body = {};
  if (post) {
    // Only a league that is logged in may send something as big as a picture.
    let most = route.startsWith('/api/help') || route === '/api/firstkick/career' ? 8000 : 4000;
    if (route === '/api/league/request') { const me = await auth.whoIs(request); if (me && me.role === 'league') most = 600 * 1024; }
    if (!own(request)) return send(response, 400, { ok: false, error: 'Bad request.' });
    try { body = await read(request, most); } catch { return send(response, 400, { ok: false, error: 'That request was not valid.' }); }
  }
  const answer = (data) => send(response, data.error ? 400 : 200, data.error ? { ok: false, error: data.error } : data);
  const call = `${request.method} ${route}`;

  if (call === 'POST /api/firstkick/badges') {
    const who = fk.cleanId(body.id);
    const [mine, state, menu] = await Promise.all([fk.forGame(body), sanctions.state(body), who && who.game ? sanctions.menuOf(who.id) : '']);
    return answer(mine.error ? mine : { ...mine, badges: state.badges, banned: state.banned, frozen: state.frozen, muted: state.muted || 0, menu, style: state.style || 0, super: Boolean(state.super), help: who.game ? help.codeFor(who.id) : '' });
  }
  if (call === 'POST /api/firstkick/state') return answer(await sanctions.state(body));
  if (call === 'POST /api/firstkick/meeting') return answer(sanctions.joinMeeting(body));
  if (call === 'POST /api/firstkick/event') return answer(sanctions.joinEvent(body));
  if (call === 'POST /api/firstkick/kicks') return answer(await kicks.forGame(body));
  if (call === 'POST /api/firstkick/career') return answer(await career.forGame(body));
  if (call === 'POST /api/firstkick/menu') {
    const r = await sanctions.fromMenu(body);
    return send(response, r.error ? 403 : 200, r.error ? { ok: false, ...r } : r);
  }
  if (call === 'POST /api/firstkick/owner') {
    const r = await sanctions.fromHeadset(body, auth.visitor(request));
    return send(response, r.error ? 403 : 200, r.error ? { ok: false, ...r } : r);
  }
  if (call === 'POST /api/login') {
    const r = await auth.login(request, body.user, body.pass);
    return r.cookie ? send(response, 200, { ok: true, go: r.go || '' }, { 'Set-Cookie': r.cookie }) : send(response, r.status, { ok: false, error: r.error });
  }
  if (call === 'POST /api/logout') return send(response, 200, { ok: true }, { 'Set-Cookie': await auth.logout(request) });

  if (call === 'POST /api/help/start') return answer(help.start(request, body));
  if (call === 'POST /api/help/confirm') {
    const r = await help.confirm(body);
    return r.error ? answer(r) : send(response, 200, { ok: true }, { 'Set-Cookie': r.cookie });
  }
  if (call === 'POST /api/help/logout') return send(response, 200, { ok: true }, { 'Set-Cookie': await auth.helpLogout(request) });
  if (route.startsWith('/api/help')) {
    const who = await auth.whoHelps(request);
    if (call === 'GET /api/help') return send(response, 200, { ok: true, me: who, topics: help.TOPICS, tickets: who ? await help.list(who) : [] });
    if (!who) return send(response, 401, { ok: false, error: 'Log in first.' });
    if (call === 'POST /api/help/ticket') return answer(await help.open(who, body));
    if (call === 'POST /api/help/reply') return answer(await help.reply(who, body));
    if (call === 'POST /api/help/close') return answer(await help.close(who, body));
    return send(response, 404, { ok: false, error: 'Not found.' });
  }

  const me = await auth.whoIs(request);
  if (call === 'GET /api/me') return send(response, 200, { ok: true, me });
  const design = /^\/api\/design\/(\d{1,9})$/.exec(route);
  if (design && !post) {
    const p = me && (await requests.picture(me, design[1]));
    if (!p) return send(response, me ? 404 : 401, { ok: false, error: 'Not found.' });
    response.writeHead(200, { ...SAFE, 'Content-Type': p.type, 'Cache-Control': 'private, max-age=86400' });
    return response.end(p.bytes);
  }
  if (route.startsWith('/api/dash/')) {
    if (!me || !hasDash(me)) return send(response, me ? 403 : 401, { ok: false, error: 'Log in first.' });
    const as = { ...DASH, name: me.name };
    if (call === 'POST /api/dash/send') return answer(await fk.giveItem(as, body));
    if (call === 'POST /api/dash/rename') return answer(await fk.rename(as, body));
    return send(response, 404, { ok: false, error: 'Not found.' });
  }
  const owner = route.startsWith('/api/owner');
  if (owner ? !me || me.role !== 'owner' : !me || me.role !== 'league') return send(response, me ? 403 : 401, { ok: false, error: 'Log in first.' });

  if (call === 'GET /api/owner') {
    const [people, leagues, orders, asked, players, tickets, support] = await Promise.all([fk.people(), auth.leagues(), fk.orders(), requests.list(), sanctions.page(), help.count(), auth.hasSupport()]);
    return send(response, 200, { ok: true, people, orders, requests: asked, players, tickets, support, dash: await dashOf(me), leagues: Object.entries(leagues).map(([key, l]) => ({ key, league: l.league, manager: l.manager, user: l.user, on: Boolean(l.hash), items: fk.itemsOf(key).length })) });
  }
  if (call === 'POST /api/owner/support') { const error = await auth.saveSupport(body); return answer(error ? { error } : { ok: true }); }
  if (call === 'POST /api/owner/headset') return answer(await sanctions.allow(body));
  if (call === 'POST /api/owner/player') return answer(await sanctions.decide(body));
  if (call === 'POST /api/owner/kicks') return answer(await kicks.owner(body));
  if (call === 'POST /api/owner/menu') return answer(await sanctions.giveMenu(body));
  if (call === 'POST /api/owner/badge') return answer(await fk.setBadge(body));
  if (call === 'POST /api/owner/review') return answer(await requests.review(body));
  if (call === 'POST /api/owner/order') return answer(await fk.decide(body));
  if (call === 'POST /api/owner/take') return answer(await fk.takeBack(body.number));
  if (call === 'POST /api/owner/league') { const error = await auth.saveLeague(body); return answer(error ? { error } : { ok: true }); }
  if (call === 'POST /api/owner/league/stop') { const error = await auth.stopLeague(String(body.key)); return answer(error ? { error } : { ok: true }); }

  if (call === 'GET /api/league') return send(response, 200, { ok: true, items: await fk.shownItems(me.key), orders: await fk.orders(me.key), requests: await requests.list(me.key), types: requests.TYPES, inGame: fk.inGame(me.key), instant: fk.instant(me.key), dash: await dashOf(me) });
  if (call === 'POST /api/league/request') return answer(await requests.ask(me, body));
  if (call === 'POST /api/league/rename') return answer(await fk.rename(me, body));
  if (call === 'POST /api/league/send' && fk.inGame(me.key)) return answer({ error: 'These items are only given out in the game.' });
  if (call === 'POST /api/league/send') return answer(await (fk.instant(me.key) ? fk.giveItem : fk.sendItem)(me, body));
  return send(response, 404, { ok: false, error: 'Not found.' });
}

/* The FKL page is also a tab for the owner and for Luke. What they send goes out at once. */
const DASH = { key: 'fkl', league: 'FKL' };
const hasDash = (me) => me.role === 'owner' || (me.role === 'league' && me.key === 'luke');
async function dashOf(me) {
  if (!hasDash(me)) return undefined;
  const [items, orders] = await Promise.all([fk.shownItems(DASH.key), fk.orders(DASH.key)]);
  return { ...DASH, instant: true, items, orders };
}

/* Twice: the old server may still take an order while this one starts. */
const cancel = () => fk.cancelWaiting().then((n) => n && console.log(`Cancelled ${n} waiting orders`), (error) => console.error('Cancel error:', error.message));
cancel();
setTimeout(cancel, 5 * 60 * 1000).unref();

http.createServer(async (request, response) => {
  try {
    const route = new URL(request.url, 'http://x').pathname;
    if (route.startsWith('/api/')) return await api(request, response, route);
    const file = files.get(route);
    if (!file || request.method !== 'GET') { response.writeHead(404, { ...SAFE, 'Content-Type': 'text/plain; charset=utf-8' }); return response.end('Not found'); }
    const data = await fs.promises.readFile(path.join(__dirname, file));
    response.writeHead(200, { ...SAFE, 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': file.startsWith('assets/fonts') ? 'public, max-age=31536000' : file.startsWith('assets/spin') || file.startsWith('assets/leagues') ? 'public, max-age=86400' : 'no-cache' });
    response.end(data);
  } catch (error) {
    console.error('Request error:', error.message);
    if (!response.headersSent) send(response, 500, { ok: false, error: 'Something went wrong. Try again.' }); else response.end();
  }
}).listen(PORT, () => console.log(`FIRST KICK dashboards on port ${PORT}`));
