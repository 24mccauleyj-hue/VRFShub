(() => {
  'use strict';

  const BADGE_NAMES = { dev: 'Developer', verified: 'Verified', beta: 'Beta tester', quest: 'Quest' };

  const list = document.getElementById('messages');
  const form = document.getElementById('form');
  const input = document.getElementById('input');
  const sendButton = document.getElementById('send');
  const statusBox = document.getElementById('status');
  const onlineBox = document.getElementById('online');
  const loginNote = document.getElementById('login-note');

  let me = null;
  let isAdmin = false;
  let badgeMap = {};
  let statusTimer = 0;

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

  const nearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const scrollToBottom = () => { list.scrollTop = list.scrollHeight; };

  /* ---------- Badges next to names ---------- */

  function fillBadges(box, uid) {
    box.replaceChildren();
    for (const key of badgeMap[uid] || []) {
      if (!BADGE_NAMES[key]) continue;
      const image = document.createElement('img');
      image.className = 'msg__badge';
      image.src = `/assets/img/badges/${key === 'quest' ? 'badgequest' : key}.png`;
      image.alt = BADGE_NAMES[key];
      image.title = BADGE_NAMES[key];
      image.width = 16;
      image.height = 16;
      box.append(image);
    }
  }

  async function loadBadges() {
    try {
      const response = await fetch('/api/badges', { cache: 'no-store' });
      const data = await response.json();
      if (data && data.ok && data.badges && typeof data.badges === 'object') {
        badgeMap = data.badges;
        for (const item of list.children) {
          const box = item.querySelector('.msg__badges');
          if (box) fillBadges(box, item.dataset.uid);
        }
      }
    } catch (_) {
      /* badges are optional */
    }
  }

  /* ---------- Messages ---------- */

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
    const sent = new Date(message.time);
    time.className = 'msg__time';
    time.dateTime = sent.toISOString();
    // Old messages stay now, so show the date as well as the time
    time.textContent = sent.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    head.append(name, badges, time);

    const text = document.createElement('p');
    text.className = 'msg__text';
    text.textContent = message.text;

    body.append(head, text);

    if (isAdmin) {
      const actions = document.createElement('div');
      actions.className = 'msg__actions';
      const addButton = (label, url, payload) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'msg__action';
        button.textContent = label;
        button.addEventListener('click', () => moderate(url, payload));
        actions.append(button);
      };
      addButton('Delete', '/api/chat/delete', { id: message.id });
      if (!me || String(message.uid) !== String(me.uid)) {
        addButton('Mute 10 min', '/api/chat/mute', { uid: message.uid, minutes: 10 });
      }
      body.append(actions);
    }

    item.append(avatar, body);
    return item;
  }

  function addMessage(message) {
    const stick = nearBottom() || (me && String(message.uid) === String(me.uid));
    list.append(renderMessage(message));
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
    input.disabled = !me;
    sendButton.disabled = !me;
    input.placeholder = me ? `Message as ${me.username}…` : 'Log in to chat';
    loginNote.hidden = Boolean(me);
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

  function connect() {
    const source = new EventSource('/api/chat/stream');
    const on = (name, handler) => source.addEventListener(name, (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      handler(data);
    });

    on('hello', (data) => {
      me = data.user || null;
      isAdmin = Boolean(data.admin);
      if (data.maxLength) input.maxLength = data.maxLength;
      updateComposer();
    });

    on('history', (messages) => {
      if (!Array.isArray(messages)) return;
      list.replaceChildren(...messages.map(renderMessage));
      scrollToBottom();
    });

    on('message', addMessage);

    on('delete', (data) => {
      for (const item of list.children) {
        if (item.dataset.id === data.id) {
          item.remove();
          break;
        }
      }
    });

    on('online', (data) => { onlineBox.textContent = `${data.count} online`; });

    source.addEventListener('error', () => {
      onlineBox.textContent = 'Reconnecting…';
    });
  }

  updateComposer();
  loadBadges();
  setInterval(loadBadges, 60 * 1000);
  connect();
})();