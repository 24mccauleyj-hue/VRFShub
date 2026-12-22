/* Adds "Set password" to the account menu for VRFS logins. */
(async () => {
  'use strict';

  let user;
  try {
    user = (await (await fetch('/api/session', { credentials: 'same-origin' })).json()).user;
  } catch (_) {
    return;
  }
  if (!user || !user.vrfs) return;

  function add(menu) {
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'account__logout';
    open.style.marginBottom = '.5rem';
    open.textContent = 'Set password';

    const box = document.createElement('div');
    box.hidden = true;
    box.style.marginBottom = '.5rem';

    const note = document.createElement('p');
    note.className = 'account__who';
    note.textContent = 'Next time, log in with username ' + user.uid + ' and this password.';

    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'new-password';
    input.placeholder = 'New password (8+ characters)';
    input.style.cssText = 'width:100%;margin-bottom:.5rem;padding:.6rem;border-radius:10px;border:1px solid #555;background:#111;color:#fff';

    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'account__logout';
    save.textContent = 'Save';

    open.addEventListener('click', () => {
      box.hidden = !box.hidden;
      if (!box.hidden) input.focus();
    });

    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        const response = await fetch('/api/account/password', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: input.value }),
        });
        const data = await response.json();
        note.textContent = data.ok
          ? 'Saved. Log in with username ' + user.uid + ' and your password.'
          : data.error;
        if (data.ok) input.value = '';
      } catch (_) {
        note.textContent = 'Could not reach the server.';
      }
      save.disabled = false;
    });

    box.append(note, input, save);
    menu.querySelector('.account__logout').before(open, box);
  }

  const timer = setInterval(() => {
    const menu = document.getElementById('account-menu');
    if (!menu) return;
    clearInterval(timer);
    add(menu);
  }, 200);
  setTimeout(() => clearInterval(timer), 15000);
})();