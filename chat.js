(() => {
  'use strict';

  const BADGE_NAMES = { dev: 'Developer', verified: 'Verified', beta: 'Beta tester' };
  const MAX_ON_SCREEN = 150;

  const list = document.getElementById('messages');
  const form = document.getElementById('form');
  const input = document.getElementById('input');
  const sendButton = document.getElementById('send');
  const statusBox = document.getElementById('status');
  const onlineBox = document.getElementById('online');
  const loginNote = document.getElementById('login-note');

  let me = null; // the logged-in player, or null
  let isAdmin = false;
  let badgeMap = {}; // player id -> ["dev", "verified", ...]
  let statusTimer = 0;

  /* ---------- Small helpers ---------- */

  function showStatus(text) {
    statusBox.textContent = text;
    statusBox.hidden = false;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { statusBox.hidden = true; }, 5000);
  }

  async function postJson(url, body) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  }

  function nearBottom() {
    return list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  }

  function scrollToBottom() {
    list.scrollTop = list.scrollHeight;
  }

  /* ---------- Badges next to names ---------- */

  function fillBadges(box, uid) {
    box.replaceChildren();
    for (const key of badgeMap[uid] || []) {
      if (!BADGE_NAMES[key]) continue;
      const image = document.createElement('img');
      image.className = 'msg__badge';
      image.src = `/assets/img/badges/${key}.png`;
      image.alt = BADGE_NAMES[key];
      image.title = BADGE_NAMES[key];
      image.width = 16;
      image.height = 16;
      box.append(image);
    }
  }

  function refreshAllBadges() {
    for (const item of list.children) {
      const box = item.querySelector('.msg__badges');
      if (box) fillBadges(box, item.dataset.uid);
    }
  }

  async function loadBadges() {
    try {
      const response = await fetch('/api/badges', { cache: 'no-store' });
      const data = await response.json();
      if (data && data.ok && data.badges && typeof data.badges === 'object') {
        badgeMap = data.badges;
        refreshAllBadges();
      }
    } catch (_) {
      /* badges are optional, so ignore errors */
    }
  }

  /* ---------- Showing messages ---------- */

  function renderMessage(message) {
    const item = document.createElement('li');
    item.className = 'msg' + (me && String(me.uid) === String(message.uid) ? ' msg--mine' : '');
    item.dataset.id = message.id;
    item.dataset.uid = message.uid;

    const avatar = document.createElement('div');
    avatar.className = 'msg__avatar';
    avatar.textContent = (message.username || '?').trim().charAt(0).toUpperCase() || '?';
    if (typeof message.avatar === 'string' && /^https:\/\//i.test(message.avatar)) {
      const picture = document.createElement('img');
      picture.alt = '';
      picture.loading = 'lazy';
      picture.referrerPolicy = 'no-referrer';
      picture.src = message.avatar;
      picture.addEventListener('error', () => picture.remove());
      avatar.append(picture);
    }

    const body = document.createElement('div');
    body.className = 'msg__body';

    const head = document.createElement('div');
    head.className = 'msg__head';
    const name = document.createElement('span');
    name.className = 'msg__name';
    name.textContent = message.username;
    const badges = document.createElement('span');
    badges.className = 'msg__badges';
    fillBadges(badges, String(message.uid));
    const time = document.createElement('time');
    time.className = 'msg__time';
    time.dateTime = new Date(message.time).toISOString();
    time.textContent = new Date(message.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    head.append(name, badges, time);

    const text = document.createElement('p');
    text.className = 'msg__text';
    text.textContent = message.text; // textContent, so nobody can inject HTML

    body.append(head, text);

    if (isAdmin) {
      const actions = document.createElement('div');
      actions.className = 'msg__actions';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'msg__action';
      remove.textContent = 'Delete';
      remove.addEventListener('click', () => moderate('/api/chat/delete', { id: message.id }));
      actions.append(remove);
      if (!me || String(message.uid) !== String(me.uid)) {
        const mute = document.createElement('button');
        mute.type = 'button';
        mute.className = 'msg__action';
        mute.textContent = 'Mute 10 min';
        mute.addEventListener('click', () => moderate('/api/chat/mute', { uid: message.uid, minutes: 10 }));
        actions.append(mute);
      }
      body.append(actions);
    }

    item.append(avatar, body);
    return item;
  }

  function addMessage(message) {
    const stick = nearBottom() || (me && String(message.uid) === String(me.uid));
    list.append(renderMessage(message));
    while (list.children.length > MAX_ON_SCREEN) list.firstElementChild.remove();
    if (stick) scrollToBottom();
  }

  async function moderate(url, body) {
    try {
      const { data } = await postJson(url, body);
      if (!data.ok) showStatus(data.error || 'That did not work.');
      else if (url.endsWith('/mute')) showStatus(`Muted for ${data.minutes} minutes.`);
    } catch (_) {
      showStatus('Could not reach the server.');
    }
  }

  /* ---------- The box you type in ---------- */

  function updateComposer() {
    if (me) {
      input.disabled = false;
      sendButton.disabled = false;
      input.placeholder = `Message as ${me.username}…`;
      loginNote.hidden = true;
    } else {
      input.disabled = true;
      sendButton.disabled = true;
      input.placeholder = 'Log in to chat';
      loginNote.hidden = false;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || !me) return;

    sendButton.disabled = true;
    try {
      const { response, data } = await postJson('/api/chat/send', { text });
      if (response.status === 401) {
        me = null;
        updateComposer();
        showStatus('Your login has expired. Please log in again.');
      } else if (!response.ok || !data.ok) {
        showStatus(data.error || 'Your message could not be sent.');
      } else {
        input.value = '';
        statusBox.hidden = true;
      }
    } catch (_) {
      showStatus('Could not reach the server. Check your connection.');
    } finally {
      if (me) sendButton.disabled = false;
      input.focus();
    }
  });

  /* ---------- Live connection ---------- */

  function parse(event) {
    try {
      return JSON.parse(event.data);
    } catch (_) {
      return null;
    }
  }

  function connect() {
    const source = new EventSource('/api/chat/stream');

    source.addEventListener('hello', (event) => {
      const data = parse(event);
      if (!data) return;
      me = data.user || null;
      isAdmin = Boolean(data.admin);
      if (data.maxLength) input.maxLength = data.maxLength;
      updateComposer();
    });

    source.addEventListener('history', (event) => {
      const messages = parse(event);
      if (!Array.isArray(messages)) return;
      list.replaceChildren(...messages.map(renderMessage));
      scrollToBottom();
    });

    source.addEventListener('message', (event) => {
      const message = parse(event);
      if (message) addMessage(message);
    });

    source.addEventListener('delete', (event) => {
      const data = parse(event);
      if (!data) return;
      for (const item of list.children) {
        if (item.dataset.id === data.id) {
          item.remove();
          break;
        }
      }
    });

    source.addEventListener('online', (event) => {
      const data = parse(event);
      if (data) onlineBox.textContent = `${data.count} online`;
    });

    source.addEventListener('error', () => {
      onlineBox.textContent = 'Reconnecting…';
    });
  }

  updateComposer();
  loadBadges();
  setInterval(loadBadges, 60 * 1000);
  connect();
})();