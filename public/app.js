const app = document.querySelector('#app');
const route = location.pathname;
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);
const currency = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
const exchangeDate = value => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(value));
const exchangeTime = value => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(value));
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let activeTimer;
let session = {};

async function api(path, body) {
  const response = await fetch('/api/' + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function shell(content, poster = false) {
  const destination = session.employee ? '/mission' : session.admin ? '/admin' : '/login';
  const wordmark = '<span>INFINITICA</span> <span class="brand-cross">x</span> <span>EXORA</span>';
  const home = '<a class="brand" href="/" aria-label="INFINITICA x EXORA Secret Santa home">' + wordmark + '</a>';
  const headerBrand = '<a class="brand header-brand" href="/" aria-label="Secret Santa home, hosted by EXORA and INFINITICA"><strong>SECRET SANTA</strong><span>Hosted by EXORA × INFINITICA</span></a>';
  const links = poster ? '<a href="/#about">About</a><a href="/#how">How it works</a><a href="/#faq">FAQ</a>'
    : session.admin && session.employee ? '<a href="' + (route === '/admin' ? '/mission">My exchange' : '/admin">Admin') + '</a>' : '';
  app.innerHTML = `<header class="site-header ${poster ? 'on-poster' : ''}">${headerBrand}
  <nav aria-label="Main navigation">${links}</nav><div class="header-actions">${session.signedIn && !poster
    ? '<button class="text-action" type="button" id="logout">Sign out</button>'
    : '<a href="' + destination + '">' + (session.employee ? 'My exchange' : session.admin ? 'Admin' : 'Log in') + '</a>'}</div></header>
  ${content}<footer class="site-footer"><span class="footer-garland" aria-hidden="true"></span>${home}<span>Secret Santa 2026</span><nav aria-label="Footer"><a href="/#faq">Exchange FAQ</a> · <a href="/admin">Organizer login</a></nav></footer>`;
  document.querySelector('#logout')?.addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    try { await api('auth/logout', {}); location.assign('/'); }
    catch (error) { showNotice(error.message, true); document.querySelector('#logout').disabled = false; }
  });
}
function showNotice(message, error = false) {
  let node = document.querySelector('#notice');
  if (!node) {
    node = document.createElement('div');
    node.id = 'notice';
    node.className = 'notice';
    node.setAttribute('role', 'status');
    document.body.append(node);
  }
  node.dataset.error = String(error);
  node.textContent = message;
  clearTimeout(showNotice.timer);
  showNotice.timer = setTimeout(() => node.remove(), 4500);
}

const ruleList = rules => '<ul class="rules">' + rules.split('\n').filter(Boolean).map(rule => '<li>' + escape(rule) + '</li>').join('') + '</ul>';
const countdown = label => '<div class="countdown" aria-label="' + label + '">' + ['Days','Hours','Mins','Secs'].map(unit =>
  '<div><span class="time-value">00</span><span class="time-label">' + unit + '</span></div>').join('<span class="time-colon" aria-hidden="true">:</span>') + '</div>';
function startCountdown(date) {
  clearInterval(activeTimer);
  const nodes = document.querySelectorAll('.time-value');
  if (!nodes.length) return;
  const update = () => {
    const remaining = Math.max(0, Math.floor((new Date(date).getTime() - Date.now()) / 1000));
    [Math.floor(remaining / 86400), Math.floor(remaining / 3600) % 24, Math.floor(remaining / 60) % 60, remaining % 60]
      .forEach((value, index) => { nodes[index].textContent = String(value).padStart(2, '0'); });
  };
  update();
  activeTimer = setInterval(update, 1000);
}

function envelope() {
  return '<span class="envelope" aria-hidden="true"><span class="envelope-paper"></span><span class="envelope-fold"></span><span class="envelope-flap"></span><span class="envelope-seal"></span></span>';
}

const posterArt = {
  tag: '<svg viewBox="0 0 132 108" aria-hidden="true"><path fill="none" stroke="var(--snow)" stroke-width="4" d="M84 29 102 8q19-12 20 7 1 19-25 19"/><path fill="var(--cream)" d="M9 62 59 12l35 5 18 30-50 52Z"/><circle fill="var(--pine)" cx="83" cy="34" r="7"/><path stroke="var(--santa-red)" stroke-width="3" d="m42 64 20-20m-12 29 23-23"/></svg>',
  letter: '<svg viewBox="0 0 150 113" aria-hidden="true"><path fill="var(--santa-red-deep)" d="m14 52 60-40 60 40v51H14Z"/><path fill="var(--snow)" d="M37 8h72v69H37z"/><path stroke="var(--pine)" stroke-width="3" d="M50 25h44M50 34h36"/><path fill="var(--cream)" d="m14 50 60 34 60-34v53H14Z"/><path fill="var(--snow)" d="m14 103 60-40 60 40Z"/><circle fill="var(--santa-red)" cx="74" cy="70" r="10"/></svg>',
  gift: '<svg viewBox="0 0 150 113" aria-hidden="true"><path fill="var(--cream)" d="M28 40h94v70H28z"/><path fill="var(--snow)" d="M21 31h108v18H21z"/><path fill="var(--santa-red)" d="M67 27h16v83H67z"/><path fill="none" stroke="var(--santa-red)" stroke-width="7" d="M75 32C38 42 30 9 47 9Q60 8 75 32Zm0 0c37 10 45-23 28-23Q90 8 75 32Z"/></svg>'
};

function snowfallMarkup() {
  const flakes = Array.from({ length: 42 }, (_, index) => {
    const track = ((index * 67 + 13) % 101) / 101;
    const duration = 9 + (index * 7 % 23) / 2;
    const phase = ((index * 29 + 7) % 97) / 97;
    const size = index % 11 === 0 ? 5 : 2 + index % 3;
    const drift = (index % 2 === 0 ? 1 : -1) * (16 + index * 17 % 72);
    const opacity = (index % 5 + 3) / 10;
    return `<span style="--track:${(track * 100).toFixed(1)}%;--period:${duration}s;--start:${(-phase * duration).toFixed(2)}s;--flake:${size}px;--drift:${drift}px;--flake-opacity:${opacity}"></span>`;
  }).join('');
  return '<div class="poster-snow" aria-hidden="true">' + flakes + '</div>';
}

function connectSnowfall() {
  const layer = document.querySelector('.poster-snow');
  const control = document.querySelector('#snowfall-toggle');
  const hero = layer.closest('.hero');
  const preference = 'secret-santa.snowfall-paused';
  let paused = false;
  let inView = false;
  try { paused = localStorage.getItem(preference) === 'true'; }
  catch { /* The button still works when browser storage is blocked. */ }

  const sync = () => {
    layer.dataset.running = String(inView && !paused && !document.hidden && !reduceMotion.matches);
    control.textContent = paused ? 'Resume snowfall' : 'Pause snowfall';
  };
  const observer = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting && entry.intersectionRatio >= .25;
    sync();
  }, { threshold: .25 });
  observer.observe(hero);
  document.addEventListener('visibilitychange', sync);
  reduceMotion.addEventListener('change', sync);
  control.addEventListener('click', () => {
    paused = !paused;
    try { localStorage.setItem(preference, String(paused)); }
    catch { /* Keep the current preference for this page. */ }
    sync();
  });
  sync();
}
function landing(event) {
  const destination = session.employee ? '/mission' : session.admin ? '/admin' : '/login';
  const steps = [
    ['tag', 'Sign up', 'Enter your name and verify your email to join the exchange.'],
    ['letter', 'Open your match', 'Find out whose name you drew. Keep it quiet.'],
    ['gift', 'Bring a gift', 'Wrap something thoughtful and bring it to the exchange.']
  ];
  const faq = [
    ['When is the exchange?', `<p>${exchangeDate(event.exchangeAt)} at ${exchangeTime(event.exchangeAt)} IST.</p>`],
    ['What’s the gift budget?', `<p>Keep your gift within ${currency(event.budget)}.</p>`],
    ['What are the exchange rules?', ruleList(event.rules)],
    ['How do I keep my match secret?', '<p>Log in and open the envelope somewhere private. If you ask your recipient a question, leave out clues that might give you away.</p>'],
    ['What if my sign-in code doesn’t arrive?', '<p>Check your spam folder and double-check the email address you entered. You can request a fresh code on the login page.</p>']
  ];
  shell(`<main id="content" class="landing">
    <section class="poster hero" id="about" aria-labelledby="hero-heading">
      <div class="poster-speckles" aria-hidden="true"></div>
      ${snowfallMarkup()}
      <img class="poster-tree tree-left" src="/pine-left.svg" alt="" aria-hidden="true">
      <img class="poster-tree tree-right" src="/pine-right.svg" alt="" aria-hidden="true">
      <div class="hero-inner">
        <p class="script hero-date">Christmas 2026</p>
        <h1 id="hero-heading"><span>Who’s your</span><span>Secret Santa?</span></h1>
        <p>Draw names. Swap wish lists. Keep the secret.</p>
        <a class="action primary" href="${destination}" ${session.signedIn ? '' : 'data-login-transition'}>${session.signedIn ? 'Open my exchange' : 'Find my match'}</a>
        ${!session.signedIn && event.stage === 'draft' ? '<a class="action" href="/signup">Sign up for gifts</a>' : ''}
        <div class="poster-event">
          <time datetime="${escape(event.exchangeAt)}">${exchangeDate(event.exchangeAt)} at ${exchangeTime(event.exchangeAt).toUpperCase()} IST</time>
          ${countdown('Countdown to the exchange')}
          <span class="poster-budget">Gift budget ${currency(event.budget)}</span>
        </div>
      </div>
      <button class="snowfall-toggle" id="snowfall-toggle" type="button">Pause snowfall</button>
    </section>
    <section class="how" id="how"><div class="section-wrap">
      <h2>How it works</h2>
      <ol class="steps">${steps.map(([symbol, heading, copy], index) => `<li>
        <div class="step-art"><span class="step-number" aria-hidden="true">${index + 1}</span>${posterArt[symbol]}</div><div><h3>${heading}</h3><p>${copy}</p></div>
      </li>`).join('')}</ol>
    </div></section>
    <section class="wish-band" id="wish-list"><div class="section-wrap editorial">
      <div class="wish-paper"><p class="script">Dear Secret Santa,</p><ul><li>Favourite snacks</li><li>Hobbies and interests</li><li>Little things I’d love</li><li>Things I’d rather skip</li></ul></div>
      <div><h2>Share a wish list</h2><p>A favourite snack or a hobby is enough to give your Santa a clue. Add a few ideas after you sign in.</p>
      <a class="inline-link" href="${session.employee ? '/mission#my-wishlist' : '/login?next=wishlist'}">Add my wish list</a></div>
    </div></section>
    <section class="reveal-band" id="reveal"><div class="section-wrap editorial">
      <div><h2>Open your match</h2><p>When the draw is ready, your match arrives in a sealed envelope. You’re the only one who can open it.</p>
      <button class="inline-link" type="button" id="preview-envelope" aria-expanded="false" aria-controls="preview-card">Try the envelope</button></div>
      <div class="letter-demo">${envelope()}<span class="demo-card script" id="preview-card" hidden>For your eyes only</span></div>
    </div></section>
    <section class="faq" id="faq"><div class="section-wrap">
      <h2>Exchange FAQ</h2>
      ${faq.map(([question, answer]) => `<details><summary>${question}</summary><div>${answer}</div></details>`).join('')}
    </div></section>
  </main>`, true);
  startCountdown(event.exchangeAt);
  connectSnowfall();
  document.querySelector('[data-login-transition]')?.addEventListener('click', openLoginCard);
  const demo = document.querySelector('#preview-envelope');
  demo.addEventListener('click', () => {
    const open = demo.getAttribute('aria-expanded') !== 'true';
    demo.setAttribute('aria-expanded', String(open));
    demo.textContent = open ? 'Close the envelope' : 'Try the envelope';
    document.querySelector('#preview-card').hidden = !open;
    document.querySelector('.letter-demo').classList.toggle('opened', open);
  });
  if (location.hash) requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
}
const loginTransitionKey = 'secret-santa.opening-login';
const cardEase = 'cubic-bezier(0.77, 0, 0.175, 1)';
const revealEase = 'cubic-bezier(0.23, 1, 0.32, 1)';

function makeLoginOverlay() {
  const overlay = document.createElement('div');
  overlay.className = 'login-transition';
  overlay.setAttribute('aria-hidden', 'true');
  document.body.append(overlay);
  return overlay;
}

function openLoginCard(event) {
  if (event.defaultPrevented || event.button !== 0 || event.detail === 0 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      reduceMotion.matches || !Element.prototype.animate) return;
  const href = event.currentTarget.href;
  event.preventDefault();
  if (document.querySelector('.login-transition')) return;

  const overlay = makeLoginOverlay();
  overlay.innerHTML = `<div class="login-transition-scene">
    <svg class="login-transition-paper" viewBox="0 0 240 240" aria-hidden="true">
      <circle cx="120" cy="120" r="118" fill="var(--santa-red-deep)"/>
      <circle cx="120" cy="120" r="104" fill="var(--gold)"/>
      <circle cx="120" cy="120" r="98" fill="var(--santa-red)"/>
      <circle cx="120" cy="120" r="83" fill="var(--cream)"/>
      <circle cx="120" cy="120" r="71" fill="var(--pine)"/>
      <circle cx="120" cy="120" r="55" fill="var(--pine-deep)"/>
      <path d="M120 88l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="var(--gold)"/>
      <g fill="var(--cream)"><circle cx="106" cy="84" r="1.2"/><circle cx="139" cy="114" r="1.5"/><circle cx="91" cy="107" r="1.5"/><circle cx="128" cy="81" r="1.2"/></g>
    </svg>
    <img class="login-transition-tree left" src="/pine-left.svg" alt="">
    <img class="login-transition-tree right" src="/pine-right.svg" alt="">
  </div>`;
  const scene = overlay.querySelector('.login-transition-scene');
  const viewportDiagonal = Math.hypot(innerWidth, innerHeight);
  const endScale = viewportDiagonal / (scene.getBoundingClientRect().width * .42);
  const zoom = scene.animate(
    [{ transform: 'scale(.92)' }, { transform: `scale(${endScale})` }],
    { duration: 460, easing: cardEase, fill: 'both' }
  );
  overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: revealEase });
  const continueToLogin = async () => {
    await Promise.race([zoom.finished.catch(() => {}), wait(530)]);
    try { sessionStorage.setItem(loginTransitionKey, String(Date.now())); }
    catch { /* The click still navigates if storage is unavailable. */ }
    location.assign(href);
  };
  void continueToLogin();
}

function resumeLoginCard() {
  if (route !== '/login') return null;
  let startedAt;
  try {
    startedAt = Number(sessionStorage.getItem(loginTransitionKey));
    sessionStorage.removeItem(loginTransitionKey);
  } catch { return null; }
  if (!startedAt || Date.now() - startedAt > 3000 || reduceMotion.matches || !Element.prototype.animate) return null;
  const overlay = makeLoginOverlay();
  overlay.classList.add('login-transition-arrival');
  return overlay;
}

const loginOverlay = resumeLoginCard();
addEventListener('pageshow', event => {
  if (event.persisted) document.querySelector('.login-transition')?.remove();
});
function bindForm(form, action) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter || form.querySelector('button[type=submit]');
    const fields = Object.fromEntries(new FormData(form));
    const status = form.querySelector('.form-status');
    if (button) button.disabled = true;
    if (status) status.textContent = '';
    try { await action(fields, button); }
    catch (error) {
      if (status) status.textContent = error.message;
      else showNotice(error.message, true);
    } finally { if (button?.isConnected) button.disabled = false; }
  });
}

const employeeDestination = new URLSearchParams(location.search).get('next') === 'wishlist'
  ? '/mission#my-wishlist'
  : '/mission';

const getInvitation = () => new URLSearchParams(location.hash.slice(1)).get('invite') || undefined;

if (route === '/login') {
  addEventListener('hashchange', () => {
    if (getInvitation()) login();
  });
}

function login(organizer = false, signup = false) {
  let invitation = organizer || signup ? undefined : getInvitation();
  shell(`<main class="auth" id="content"><div class="auth-picture" aria-hidden="true"><img src="/pine-left.svg" alt=""></div>
    <section class="auth-card"><h1>${signup ? 'Sign up for gifts' : organizer ? 'Organizer login' : 'Log in'}</h1>
      <p id="login-intro"></p>
      <div id="login-fields"></div><p class="privacy"> Your assignment is for your eyes only.</p>
    </section></main>`);
  const view = document.querySelector('#login-fields');
  let name = '';
  let email = '';
  let sender = '';
  let contact = '';
  const keyForm = () => {
    document.querySelector('#login-intro').textContent = 'Enter the setup key from your roster email or your organizer. Then choose the email address where you want your sign-in code.';
    view.innerHTML = `<form><label for="setup-key">Setup key</label>
      <input name="key" id="setup-key" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="100" required>
      <button class="action primary" type="submit">Continue</button><p class="form-status" role="alert"></p></form>
      <button class="action" id="setup-back" type="button">Back to sign-in</button>`;
    view.querySelector('#setup-key').focus();
    view.querySelector('#setup-back').addEventListener('click', emailForm);
    bindForm(view.querySelector('form'), ({ key }) => {
      const cleaned = key.trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(cleaned)) throw new Error('Enter the full setup key from your email or organizer.');
      invitation = cleaned;
      emailForm();
      view.querySelector('#email').focus();
    });
  };
  const setupForm = () => {
    document.querySelector('#login-intro').textContent = 'Verify your identity using the email address already on the employee roster. For most employees, this is their work email.';
    view.innerHTML = `<form>
      <label for="setup-name">Full name<input id="setup-name" name="name" autocomplete="name" value="${escape(name)}" required maxlength="120"></label>
      <label for="setup-contact">Email address on the roster<input id="setup-contact" name="contact" type="email" autocomplete="email" value="${escape(contact)}" required maxlength="254"></label>
      <button class="action primary" type="submit">Email me a setup key</button><p class="form-status" role="alert"></p></form>
      <p>If you have no email on the roster, ask the organizer for a setup key.</p>
      <div class="inline-actions"><button class="action" id="have-key" type="button">I have a setup key</button>
      <button class="action" id="setup-back" type="button">Back to sign-in</button></div>`;
    view.querySelector('#setup-name').focus();
    view.querySelector('#have-key').addEventListener('click', keyForm);
    view.querySelector('#setup-back').addEventListener('click', emailForm);
    bindForm(view.querySelector('form'), async fields => {
      await api('auth/setup', fields);
      name = fields.name.trim();
      contact = fields.contact.trim();
      keyForm();
      showNotice('If the name and email match the roster, a setup key will arrive at that email. Check Spam if you don’t see it.');
    });
  };
  const beginSetup = () => {
    name = view.querySelector('#full-name')?.value.trim() || name;
    email = view.querySelector('#email')?.value.trim() || email;
    invitation = undefined;
    setupForm();
  };
  const emailForm = () => {
    document.querySelector('#login-intro').textContent = signup
      ? 'Enter your full name and email. Verify the code we send to join the gift exchange.' : organizer
      ? 'Enter the organizer email to receive a sign-in code.' : invitation
      ? 'Enter your name as it appears on the employee roster and the email address where you want your code.'
      : 'Enter your name and the email where you want your code. To link a new email to your roster entry, choose Set up or change email.';
    view.innerHTML = `<form>
      ${organizer ? '' : `<label for="full-name">Full name<input id="full-name" name="name" autocomplete="name" value="${escape(name)}" required maxlength="120"></label>`}
      <label for="email">Email address for your code<input id="email" name="email" type="email" autocomplete="email" value="${escape(email)}" required maxlength="254" placeholder="you@example.com"></label>
      <button type="submit" class="action primary"> Email me a code </button><p class="form-status" role="alert"></p></form>
      ${signup ? '<a class="action" href="/login">Already signed up? Log in</a>' : organizer ? '' : `<button class="action" id="start-setup" type="button">${invitation ? 'Use a different setup key' : 'Set up or change email'}</button>
      ${invitation ? '' : '<a class="action" href="/signup">Sign up for gifts</a>'}`}`;
    view.querySelector('#start-setup')?.addEventListener('click', beginSetup);
    bindForm(view.querySelector('form'), async (fields, button) => {
      button.textContent = 'Sending code…';
      try {
        const result = await api('auth/request', { ...fields, invite: invitation, organizer, signup });
        sender = result.sender || '';
        name = fields.name?.trim() || '';
        email = fields.email.trim();
        codeForm();
      } finally {
        if (button.isConnected) button.textContent = 'Email me a code';
      }
    });
  };
  const codeForm = () => {
    document.querySelector('#login-intro').textContent = invitation
      ? `We sent an eight-digit code to ${email}. It expires in 10 minutes.`
      : `Check ${email} for an eight-digit code. It expires in 10 minutes.`;
    view.innerHTML = `<form><label for="code">Eight-digit code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" maxlength="8" required>
       <button type="submit" class="action primary">Verify and sign in </button><p class="form-status" role="alert"></p></form>
       ${sender ? '<p>Look for an email from ' + escape(sender) + '. If you don’t see it, check Spam.</p>' : ''}
       <div class="inline-actions"><button class="action" id="change-email" type="button">Change email</button><button class="action" id="resend" type="button">Resend code</button>
       ${invitation || organizer || signup ? '' : '<button class="action" id="start-setup" type="button">Set up or change email</button>'}</div>`;
    view.querySelector('#start-setup')?.addEventListener('click', beginSetup);
    view.querySelector('#code').focus();
    bindForm(view.querySelector('form'), async fields => {
      const result = await api('auth/verify', { ...fields, email, invite: invitation, organizer, signup });
      if (result.needsEnrollment) {
        view.innerHTML = '<p>Your email is verified. Sign up for gifts to join this exchange.</p><a class="action primary" href="/signup">Sign up for gifts</a><button class="action" id="start-setup" type="button">Link an existing roster entry</button>';
        view.querySelector('#start-setup').addEventListener('click', beginSetup);
        return;
      }
      location.assign(result.admin ? '/admin' : employeeDestination);
    });
    view.querySelector('#change-email').addEventListener('click', () => { emailForm(); view.querySelector('#email').focus(); });
    view.querySelector('#resend').addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await api('auth/request', { name, email, invite: invitation, organizer, signup });
        showNotice('Check ' + email + ' for a fresh code.');
      }
      catch (error) { showNotice(error.message, true); }
      finally { button.disabled = false; }
    });
  };
  emailForm();
}

const wishlistLabels = {
  hobbies: 'Interests and hobbies', gifts: 'Preferred gifts', snacks: 'Favourite snacks',
  colours: 'Favourite colours', preferences: 'Gift preferences', avoid: 'Things to avoid'
};
const isLive = data => data.event.stage === 'live';
const misc = (heading, content, extra = '', sectionId = '') => '<section class="panel ' + extra + '"' + (sectionId ? ' id="' + sectionId + '"' : '') + '><h2>' + heading + '</h2>' + content + '</section>';

function mission(data, celebrate = false) {
  const recipient = data.recipient;
  const editable = data.event.stage !== 'closed';
  const reveal = data.canReveal && isLive(data);
  const card = recipient
    ? `<div class="recipient-card"><span class="script">Private delivery</span><p>You’re the Secret Santa for…</p><h2 id="recipient-name" tabindex="-1">${escape(recipient.name)}</h2>
      ${recipient.giftSuggestion ? `<p class="gift-suggestion"><strong>Gift suggestion</strong><br>${escape(recipient.giftSuggestion)}</p>` : ''}</div>`
    : reveal
      ? `<div class="mission-envelope">${envelope()}</div>
         <button type="button" class="action primary" data-reveal> Open My Match</button><p class="reveal-status" role="alert"></p>`
      : `<div class="mission-envelope">${envelope()}</div><p>${data.event.stage === 'closed' ? 'The gift exchange has closed.' : 'Your envelope will arrive when the organizer launches the exchange.'}</p>`;
  const recipientWishlist = recipient && Object.entries(wishlistLabels).filter(([key]) => recipient.wishlist[key]);
  shell(`<main id="content" class="dashboard">
    <section class="mission-stage ${recipient ? 'revealed' : ''}"><div class="mission-content">
      <h1>Ho Ho Ho, ${escape(data.name)}!</h1><p>Santa has a special mission for you this Christmas.</p>${card}</div>
    </section>
    <div class="dashboard-summary section-wrap">
      <div><span>Gift budget</span><strong>${currency(data.event.budget)}</strong></div>
      <div><span>Gift exchange</span><strong>${exchangeDate(data.event.exchangeAt)}</strong></div>
      <div><span>Christmas countdown</span>${countdown('Christmas countdown')}</div>
    </div>
    <div class="section-wrap panels">
      ${recipient ? misc('Recipient’s wishlist', recipientWishlist.length ? '<dl class="wishlist">' + recipientWishlist.map(([key,label]) =>
        '<dt>' + label + '</dt><dd>' + escape(recipient.wishlist[key]) + '</dd>').join('') + '</dl>' : '<p>Your recipient hasn’t added a wishlist yet.</p>') : ''}
      ${recipient ? misc('Gift preparation', `<form data-mutation="progress"><label for="gift-status">Your gift status</label><select id="gift-status" name="status" ${isLive(data) ? '' : 'disabled'}>
        ${[['planning','Planning'],['purchased','Gift purchased'],['ready','Ready for Christmas']].map(([value,label]) => '<option value="' + value + '"' + (data.progress === value ? ' selected' : '') + '>' + label + '</option>').join('')}</select>
        ${isLive(data) ? '<button type="submit" class="action primary">Save status</button>' : ''}${isLive(data) ? '<p class="form-status" role="alert"></p>' : ''}</form>`) : ''}
      ${misc('My wishlist', `<p>Your Secret Santa can see what you share here.</p><form data-mutation="wishlist"><div class="form-grid">
        ${Object.entries(wishlistLabels).map(([key,label]) => '<label>' + label + '<textarea name="' + key + '" maxlength="500" rows="2"' + (editable ? '' : ' disabled') + '>' + escape(data.wishlist[key]) + '</textarea></label>').join('')}</div>
        ${editable ? '<button type="submit" class="action primary">Save wishlist</button><p class="form-status" role="alert"></p>' : ''}</form>`, 'wide', 'my-wishlist')}
      ${recipient ? misc('Ask your recipient', `<p>Questions are anonymous. Leave out details that could identify you.</p>
        ${isLive(data) ? '<form data-mutation="question"><label>Your question<textarea name="question" required maxlength="500" rows="2"></textarea></label><button type="submit" class="action primary">Send anonymous question</button><p class="form-status" role="alert"></p></form>' : ''}
        ${data.sent.map(message => '<article class="message"><strong>' + escape(message.question) + '</strong><p>' + escape(message.answer || 'Awaiting reply') + '</p></article>').join('')}`) : ''}
      ${misc('Questions from my Secret Santa', data.inbox.length ? data.inbox.map(message => `<article class="message"><strong>${escape(message.question)}</strong>
        ${message.answer ? '<p>' + escape(message.answer) + '</p>' : isLive(data) ? `<form data-mutation="reply"><input type="hidden" name="id" value="${message.id}"><label>Your reply<textarea name="answer" required maxlength="500" rows="2"></textarea></label><button type="submit" class="action">Send reply</button><p class="form-status" role="alert"></p></form>` : ''}</article>`).join('') : '<p>No questions yet.</p>')}
      ${misc('Exchange rules', ruleList(data.event.rules), 'wide')}
    </div></main>`);
  startCountdown(data.event.exchangeAt);
  if (celebrate) {

    document.querySelector('#recipient-name').focus({ preventScroll: true });
  }
  const revealButtons = [...document.querySelectorAll('[data-reveal]')];
  const openGift = async () => {
    for (const button of revealButtons) button.disabled = true;
    const stage = document.querySelector('.mission-stage');
    const status = document.querySelector('.reveal-status');
    stage.classList.add('unwrapping');
    stage.setAttribute('aria-busy','true');
    try {
      const [next] = await Promise.all([api('reveal', {}), wait(reduceMotion.matches ? 0 : 540)]);
      mission(next, true);
    } catch (error) {
      stage.classList.remove('unwrapping');
      stage.removeAttribute('aria-busy');
      status.textContent = error.message;
      for (const button of revealButtons) button.disabled = false;
      revealButtons.at(-1).focus();
    }
  };
  for (const button of revealButtons) button.addEventListener('click', openGift);
  const messages = { progress: 'Gift status saved.', wishlist: 'Wishlist saved.', question: 'Anonymous question sent.', reply: 'Reply sent.' };
  for (const form of document.querySelectorAll('[data-mutation]')) {
    bindForm(form, async fields => {
      const action = form.dataset.mutation;
      if (fields.id) fields.id = Number(fields.id);
      mission(await api(action, fields));
      const renewed = document.querySelector('[data-mutation="' + action + '"] button[type=submit]');
      (renewed || document.querySelector('.mission-stage h1')).focus({ preventScroll: true });
      showNotice(messages[action]);
    });
  }
}

const personForm = person => `<label>Name<input name="name" required maxlength="120" value="${escape(person?.name)}"></label>
  <label>Contact email (optional)<input name="email" type="email" maxlength="254" value="${escape(person?.email)}"></label>
  <label class="check"><input name="active" type="checkbox" ${person?.active === 0 ? '' : 'checked'}> Active participant</label>`;

function admin(data) {
  const draft = data.event.stage === 'draft';
  const active = data.participants.filter(person => person.active);
  const options = active.map(person => '<option value="' + person.id + '">' + escape(person.name) + '</option>').join('');
  const name = value => escape(data.participants.find(person => person.id === value)?.name || '');
  const localTime = new Date(Date.parse(data.event.exchangeAt) + 330 * 60_000).toISOString().slice(0, 16);
  const stats = [['Active', 'active'],['Invited','invited'],['Revealed','revealed'],['Planning','planning'],['Purchased','purchased'],['Ready','ready']];
  shell(`<main class="section-wrap admin" id="content">
    <div class="admin-heading"><div><h1>Exchange administration</h1><p>${escape(data.event.title)}</p></div><span class="stage-badge">${escape(data.event.stage)}</span></div>
    <div class="stat-grid">${stats.map(([label,key]) => `<div><span>${label}</span><strong>${data.stats[key]}</strong></div>`).join('')}</div>
    <div class="panels">
      ${misc('Event settings', `<form data-admin="event"><label>Event title<input name="title" required maxlength="120" value="${escape(data.event.title)}"></label>
        <div class="form-grid"><label>Gift budget in INR<input name="budget" type="number" min="1" max="1000000" required value="${data.event.budget}"></label>
        <label>Gift exchange date and time (IST)<input name="exchangeAt" type="datetime-local" required value="${localTime}"></label></div>
        <label>Rules, one per line<textarea name="rules" rows="4" required maxlength="4000">${escape(data.event.rules)}</textarea></label>
        <button class="action primary" type="submit">Save event settings</button><p class="form-status" role="alert"></p></form>`)}
      ${misc('Draw controls', `<p>${draft ? 'Launch to randomly match each active participant with someone else. Participants can then open their private match and see a gift suggestion based on their recipient’s wishlist.' : 'The roster and exclusions are locked. Employee assignments are private.'}</p>
        <div class="inline-actions">${draft ? '<button class="action primary" data-confirm="launch">Launch exchange</button>' :
          (data.event.stage === 'live' ? '<button class="action primary" data-confirm="close">Close exchange</button>' : '') + '<button class="action danger" data-confirm="reset">Reset draw</button>'}</div>`)}
      ${misc('Participants', `<div class="table-scroll"><table><thead><tr><th>Name</th><th>Contact email</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        ${data.participants.map(person => `<tr><th scope="row">${escape(person.name)}</th><td>${escape(person.email || 'No email yet')}</td><td>${person.active ? 'Active' : 'Inactive'}</td><td><div class="inline-actions">
          ${draft ? '<button class="action small" data-edit="' + person.id + '">Edit</button><button class="action small danger" data-remove="' + person.id + '">Remove</button>' : ''}
          ${person.active ? '<button class="action small" data-claim="' + person.id + '">' + (person.email ? 'Create invite link' : 'Create setup key') + '</button>' : ''}
          ${person.email && person.active ? '<button class="action small" data-invite="' + person.id + '">' + (person.invitedAt ? 'Resend invitation' : 'Send invitation') + '</button>' : ''}
        </div></td></tr>`).join('') || '<tr><td colspan="4">No participants added yet.</td></tr>'}</tbody></table></div>
        ${draft ? '<div class="inline-actions"><button class="action primary" id="add-person">Add participant</button><button class="action" id="import-csv">Import CSV</button></div>' : ''}`, 'wide')}
      ${misc('Draw exclusions', `<p>An exclusion applies in one direction. Add both directions when two people should never draw each other.</p>
        ${draft ? `<form data-admin="exclusion"><div class="form-grid"><label>Giver<select name="giver" required><option value="">Choose a participant</option>${options}</select></label>
        <label>Cannot draw<select name="recipient" required><option value="">Choose a participant</option>${options}</select></label></div>
        <button class="action" type="submit">Add exclusion</button><p class="form-status" role="alert"></p></form>` : ''}
        ${data.exclusions.map(pair => '<div class="exclusion"><span>' + name(pair.giver) + ' cannot draw ' + name(pair.recipient) + '</span>' +
          (draft ? '<button class="action small" data-drop="' + pair.giver + ',' + pair.recipient + '">Remove</button>' : '') + '</div>').join('') || '<p>No exclusions added.</p>'}`, 'wide')}
    </div><dialog id="admin-dialog"></dialog></main>`);

  function confirmControls(action, participant) {
    const info = {
      launch: ['Launch the exchange?', 'This generates the private assignments and locks the roster and exclusions.', 'LAUNCH', 'Launch exchange'],
      close: ['Close the exchange?', 'Existing revealed assignments stay available. New reveals, messages and edits will close.', 'CLOSE', 'Close exchange'],
      reset: ['Reset the draw?', 'This permanently invalidates existing assignments, reveals, messages and gift status. The roster will unlock. Type RESET DRAW to confirm.', 'RESET DRAW', 'Reset draw'],
      remove: ['Remove participant?', 'This removes ' + (participant?.name || '') + ' from the roster.', '', 'Remove participant']
    }[action];
    openDialog(info[0], `<p>${escape(info[1])}</p>${action === 'reset' ? '<label>Confirmation<input name="confirm" required pattern="RESET DRAW"></label>' : ''}`, info[3], async fields => {
      const body = action === 'remove' ? { id: participant.id } : { confirm: fields.confirm || info[2] };
      update(await api('admin/' + action, body), action === 'remove' ? 'Participant removed.' : 'Draw updated.');
    });
  }

  function openDialog(title, content, action, handler) {
    const dialog = document.querySelector('#admin-dialog');
    dialog.innerHTML = `<form><h2>${escape(title)}</h2>${content}<p class="form-status" role="alert"></p>
      <div class="inline-actions"><button class="action" id="dialog-cancel" type="button">Cancel</button><button class="action primary" type="submit">${escape(action)}</button></div></form>`;
    dialog.showModal();
    dialog.querySelector('#dialog-cancel').addEventListener('click', () => dialog.close());
    bindForm(dialog.querySelector('form'), handler);
  }

  function update(next, notice) {
    const focus = document.activeElement;
    const focusKey = focus?.closest('[data-admin]')?.dataset.admin;
    admin(next);
    const target = focusKey ? document.querySelector('[data-admin="' + focusKey + '"] button[type=submit]') : document.querySelector('.admin-heading h1');
    target?.setAttribute('tabindex','-1');
    target?.focus({ preventScroll: true });
    showNotice(notice);
  }
  function edit(person) {
    openDialog(person ? 'Edit participant' : 'Add participant', personForm(person), 'Save participant',
      async fields => update(await api('admin/participant', { ...fields, active: fields.active === 'on', id: person?.id }), 'Participant saved.'));
  }

  document.querySelector('#add-person')?.addEventListener('click', () => edit());
  document.querySelector('#import-csv')?.addEventListener('click', () => {
    openDialog('Import participants', '<p>Use a CSV file with the columns <strong>name,email</strong>.</p><label>CSV file<input id="csv-file" type="file" accept=".csv,text/csv" required></label>', 'Import participants', async () => {
      const file = document.querySelector('#csv-file').files[0];
      if (file.size > 500000) throw new Error('Choose a CSV smaller than 500 KB.');
      update(await api('admin/import', { csv: await file.text() }), 'Participants imported.');
    });
  });
  for (const button of document.querySelectorAll('[data-confirm]')) button.addEventListener('click', () => confirmControls(button.dataset.confirm));
  for (const button of document.querySelectorAll('[data-edit]')) button.addEventListener('click', () => edit(data.participants.find(person => person.id === +button.dataset.edit)));
  for (const button of document.querySelectorAll('[data-remove]')) button.addEventListener('click', () => confirmControls('remove', data.participants.find(person => person.id === +button.dataset.remove)));
  const directAction = (button, action, body, notice) => button.addEventListener('click', async () => {
    button.disabled = true;
    try { update(await api('admin/' + action, body), notice); }
    catch (error) { showNotice(error.message, true); button.disabled = false; }
  });
  for (const button of document.querySelectorAll('[data-invite]')) directAction(button, 'invite', { id: +button.dataset.invite }, 'Invitation sent.');
  for (const button of document.querySelectorAll('[data-claim]')) {
    button.addEventListener('click', () => {
      const keyOnly = button.textContent === 'Create setup key';
      const label = keyOnly ? 'Setup key' : 'Invitation link';
      openDialog(keyOnly ? 'Create a setup key' : 'Create a personal invitation',
        '<p>Share it privately with the employee. They can choose their email address after verifying their identity. Creating a new key or link replaces the previous one.</p>',
        keyOnly ? 'Create setup key' : 'Create invite link', async () => {
          const { url, setupKey } = await api('admin/claim-link', { id: Number(button.dataset.claim) });
          const value = keyOnly ? setupKey : url;
          const dialog = document.querySelector('#admin-dialog');
          dialog.innerHTML = `<form><h2>${label}</h2><p>It expires after 14 days or when the employee links their email address.</p>
            ${keyOnly ? '<p>On Find my match, choose Set up or change email, then I have a setup key.</p>' : ''}
            <label>${label}<input value="${escape(value)}" readonly></label>
            <div class="inline-actions"><button class="action primary" type="button" id="copy-invite">${keyOnly ? 'Copy setup key' : 'Copy link'}</button>
            <button class="action" type="button" id="close-invite">Close</button></div><p id="copy-status" role="status"></p></form>`;
          const input = dialog.querySelector('input');
          input.focus();
          input.select();
          dialog.querySelector('#copy-invite').addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(value);
              dialog.querySelector('#copy-status').textContent = label + ' copied.';
            } catch {
              input.focus();
              input.select();
              dialog.querySelector('#copy-status').textContent = 'Copy the selected value.';
            }
          });
          dialog.querySelector('#close-invite').addEventListener('click', () => dialog.close());
        });
    });
  }
  for (const button of document.querySelectorAll('[data-drop]')) {
    const [giver, recipient] = button.dataset.drop.split(',').map(Number);
    directAction(button, 'exclusion', { giver, recipient, remove: true }, 'Exclusion removed.');
  }
  for (const form of document.querySelectorAll('[data-admin]')) bindForm(form, async fields => {
    const action = form.dataset.admin;
    const body = action === 'event'
      ? { ...fields, budget: Number(fields.budget), exchangeAt: new Date(fields.exchangeAt + ':00+05:30').toISOString() }
      : { giver: Number(fields.giver), recipient: Number(fields.recipient), remove: false };
    update(await api('admin/' + action, body), action === 'event' ? 'Event settings saved.' : 'Exclusion added.');
  });
}

try {
  session = await api('session');
  if (route === '/') landing(await api('event'));
  else if (route === '/signup') {
    if (session.employee) location.replace(employeeDestination);
    else login(false, true);
  } else if (route === '/login') {
    if (session.signedIn && !getInvitation()) location.replace(session.admin ? '/admin' : employeeDestination);
    else login();
  } else if (route === '/admin' && !session.admin) login(true);
  else if (!session.signedIn) location.replace('/login');
  else if (route === '/mission') {
    mission(await api('dashboard'));
    if (location.hash === '#my-wishlist') document.querySelector('#my-wishlist')?.scrollIntoView();
  }
  else if (route === '/admin') admin(await api('admin'));
} catch (error) {
  shell('<main id="content" class="error-page"><h1>' + (error.status === 403 ? 'This page is private' : 'The page couldn’t load') + '</h1><p>' + escape(error.message) + '</p><a class="action primary" href="/">Back to Secret Santa</a></main>');
} finally {
  if (loginOverlay) {
    const reveal = loginOverlay.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration: 220, easing: revealEase, fill: 'both' });
    void reveal.finished.then(() => loginOverlay.remove(), () => loginOverlay.remove());
  }
}
