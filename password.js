/* Terms of Service. Opens from the profile menu or the footer (#terms). */
(() => {
  'use strict';

  const style = document.createElement('style');
  style.textContent = `
.tos { width:min(680px,100%); max-width:100%; height:100%; max-height:100%; margin:0 0 0 auto; padding:0; border:0; border-left:1px solid #2a2a2e; background:#0c0c0e; color:#c9c9ce; font:400 .93rem/1.7 Inter,system-ui,sans-serif; }
.tos::backdrop { background:rgba(0,0,0,.7); }
.tos header { position:sticky; top:0; display:flex; justify-content:space-between; align-items:center; padding:18px 32px; border-bottom:1px solid #2a2a2e; background:#0c0c0e; }
.tos header strong { color:#fff; font-size:.95rem; }
.tos button { border:0; background:none; color:#fff; font:600 .85rem Inter,system-ui,sans-serif; text-decoration:underline; cursor:pointer; }
.tos article { padding:28px 32px 56px; }
.tos h3 { margin:30px 0 6px; color:#fff; font-size:1rem; }
.tos p { margin:0 0 10px; }
.tos a { color:#fff; }
@media (max-width:520px) { .tos header, .tos article { padding-left:20px; padding-right:20px; } }`;
  document.head.appendChild(style);

  const box = document.createElement('dialog');
  box.className = 'tos';
  box.setAttribute('aria-label', 'Terms of Service');
  box.innerHTML = `
<header><strong>Terms of Service</strong><form method="dialog"><button>Close</button></form></header>
<article>
<p>Last updated 23 December 2026.</p>
<p>VRFS Hub is a free fan project run by Hodgy. It is not part of VRFS and is not endorsed by VRFS. If you use the site, you agree to what is written here.</p>
<h3>Who can use it</h3>
<p>You need to be at least 13. If you are under 18, check with a parent or guardian first.</p>
<h3>Accounts</h3>
<p>Keep your password private and do not reuse one from another site. Only log in with a VRFS account that belongs to you.</p>
<h3>Chat rules</h3>
<p>No bullying, hate, threats, sexual or illegal content, spam, scams, harmful links or pretending to be someone else. Do not post other people's private details. Do not try to break or scrape the site.</p>
<p>You are responsible for what you post. We may delete messages, mute or remove accounts, and remove badges.</p>
<h3>No guarantees</h3>
<p>The site is provided as it is. Lookups and locker checks depend on other services and can be wrong. The site may go down, change or close, and saved data may be lost. Other websites we link to have their own terms.</p>
<h3>Our responsibility</h3>
<p>As far as the law allows, we are not responsible for losses caused by using this free site, by other users or by outside services. This does not limit liability for death or personal injury caused by negligence, for fraud, or any right you have that cannot legally be limited.</p>
<h3>Your data</h3>
<p>We store your username, a hashed version of your password, your player or picture ID, login sessions, badges and chat messages. IP addresses are used briefly to stop spam and password guessing. We use this to run accounts and chat and to keep the site safe. We do not sell it.</p>
<p>A cookie keeps you logged in for up to 30 days, and your browser remembers your sound setting. Our hosting (Render), database (Upstash), Google Fonts and VRFS lookup services may process data, including outside the UK.</p>
<p>Data is kept until it is deleted or storage is reset. You can ask us to show, correct or delete it, or object to how it is used. You can also complain to the <a href="https://ico.org.uk" target="_blank" rel="noopener noreferrer">Information Commissioner's Office</a>.</p>
<h3>Changes and law</h3>
<p>We may update these terms. The law of England and Wales applies, and you keep the protections of the country you live in.</p>
<h3>Contact</h3>
<p><a href="mailto:24mccauleyj@gmail.com">24mccauleyj@gmail.com</a></p>
</article>`;
  document.body.appendChild(box);

  const check = () => { if (location.hash === '#terms' && !box.open) box.showModal(); };
  box.addEventListener('close', () => history.replaceState(null, '', location.pathname));
  box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
  window.addEventListener('hashchange', check);
  check();
})();

/* Account menu extras: Terms of Service, and "Set password" for VRFS logins. */
(async () => {
  'use strict';

  let user;
  try {
    user = (await (await fetch('/api/session', { credentials: 'same-origin' })).json()).user;
  } catch (_) {
    return;
  }
  if (!user) return;

  function add(menu) {
    const terms = document.createElement('a');
    terms.className = 'account__logout account__owner';
    terms.href = '#terms';
    terms.textContent = 'Terms of Service';
    menu.append(terms); // sits under Owner dash
    if (!user.vrfs) return;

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
