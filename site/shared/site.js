// Where links between the sites go. Locally (node site/serve.mjs) the docs run on the next port.
const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const LINKS = {
  home: local ? 'http://localhost:6490/' : 'https://trinityapp.dev/',
  docs: local ? 'http://localhost:6491/' : 'https://docs.trinityapp.dev/',
  demo: 'https://demo.trinityapp.dev/',
  source: 'https://github.com/jakubklamo/trinity',
};

document.querySelectorAll('[data-link]').forEach((a) => { const l = LINKS[a.dataset.link]; if (l) a.href = l + (a.dataset.hash ?? ''); });

// glass nav gets denser once the page scrolls
const nav = document.querySelector('.nav');
const onScroll = () => nav?.classList.toggle('scrolled', scrollY > 30);
addEventListener('scroll', onScroll, { passive: true });
onScroll();

// fade sections in as they appear
const io = new IntersectionObserver((es) => es.forEach((e) => {
  if (!e.isIntersecting) return;
  e.target.classList.add('in');
  e.target.dispatchEvent(new CustomEvent('appear'));
  io.unobserve(e.target);
}), { threshold: 0.15 });
document.querySelectorAll('.reveal, .stage').forEach((el) => io.observe(el));

// light follows the cursor on glass cards
document.querySelectorAll('.card').forEach((c) => c.addEventListener('pointermove', (e) => {
  const r = c.getBoundingClientRect();
  c.style.setProperty('--mx', `${e.clientX - r.left}px`);
  c.style.setProperty('--my', `${e.clientY - r.top}px`);
}));

// mock app: meters fill and numbers count up when the window comes into view
document.querySelector('.stage')?.addEventListener('appear', () => {
  document.querySelectorAll('.meter .bar i').forEach((i) => { i.style.width = i.dataset.w; });
});
document.querySelectorAll('[data-count]').forEach((el) => {
  io.observe(el);
  el.addEventListener('appear', () => {
    const end = Number(el.dataset.count), t0 = performance.now(), d = 1400;
    const step = (t) => { const k = Math.min(1, (t - t0) / d); el.textContent = Math.round(end * (1 - (1 - k) ** 3)) + (el.dataset.suffix ?? ''); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
});

// copy buttons on code blocks
document.querySelectorAll('.code').forEach((box) => {
  const pre = box.querySelector('pre');
  if (!pre || box.dataset.nocopy !== undefined) return;
  const b = document.createElement('button');
  b.className = 'copy'; b.textContent = 'Copy';
  b.onclick = async () => { await navigator.clipboard?.writeText(pre.innerText.replace(/^\$ /gm, '')); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1400); };
  box.appendChild(b);
});

// install terminal types itself once visible
const term = document.querySelector('.terminal[data-script]');
if (term) {
  io.observe(term);
  term.addEventListener('appear', async () => {
    const lines = JSON.parse(term.dataset.script);
    term.innerHTML = '';
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const [kind, text] of lines) {
      const div = document.createElement('div');
      term.appendChild(div);
      if (kind === 'cmd') {
        div.innerHTML = '<span class="dim">$ </span><span class="w"></span><span class="cursor"></span>';
        const w = div.querySelector('.w');
        for (const ch of text) { w.textContent += ch; await sleep(28); }
        div.querySelector('.cursor').remove();
        await sleep(350);
      } else { div.className = kind; div.textContent = text; await sleep(170); }
    }
    const last = document.createElement('div');
    last.innerHTML = '<span class="dim">$ </span><span class="cursor"></span>';
    term.appendChild(last);
  });
}

// demo ring counts down 4:00 on a loop
const ring = document.querySelector('.ring');
if (ring) {
  const c = ring.querySelector('circle.p'), label = ring.querySelector('.timer');
  const total = 240, len = 2 * Math.PI * 100;
  c.style.strokeDasharray = `${len}`;
  let left = total;
  const tick = () => {
    c.style.strokeDashoffset = `${len * (1 - left / total)}`;
    label.innerHTML = `${Math.floor(left / 60)}<span>:</span>${String(left % 60).padStart(2, '0')}`;
    left = left <= 0 ? total : left - 1;
  };
  tick();
  setInterval(tick, 1000);
}

// docs: highlight the section in view
const docLinks = [...document.querySelectorAll('.docs nav a[href^="#"]')];
if (docLinks.length) {
  const targets = docLinks.map((a) => document.querySelector(a.getAttribute('href'))).filter(Boolean);
  const spy = () => {
    let cur = targets[0];
    for (const t of targets) if (t.getBoundingClientRect().top < 140) cur = t;
    docLinks.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${cur?.id}`));
  };
  addEventListener('scroll', spy, { passive: true });
  spy();
}

// Contact address: never in the page as text. Rebuilt from reversed character codes only when someone
// points at, focuses or clicks a link, so crawlers reading the HTML (or running it once) find no address.
const MAIL = [118, 101, 100, 46, 112, 112, 97, 121, 116, 105, 110, 105, 114, 116, 64, 116, 99, 97, 116, 110, 111, 99];
const mailTo = (a) => { if (!a.href.startsWith('mailto:')) { const m = String.fromCharCode(...MAIL.slice().reverse()); a.href = 'mail' + 'to:' + m; a.title = m; } };
document.querySelectorAll('a[data-mail]').forEach((a) => ['pointerenter', 'focus', 'touchstart'].forEach((e) => a.addEventListener(e, () => mailTo(a), { passive: true })));
