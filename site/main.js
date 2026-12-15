// Kite landing page. No libraries: two small timelines (the tour and Claude's Space) plus scroll effects.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* A timeline that can be stopped: every wait throws once its run was cancelled. */
  const STOP = Symbol('stop');
  function runner(loop) {
    let run = 0, visible = false, started = false;
    const api = {
      wait: (ms, id) => new Promise((ok, no) => setTimeout(() => (id === run && visible ? ok() : no(STOP)), calm ? Math.min(ms, 1) : ms)),
      start() { const id = ++run; started = true; loop(id).catch((e) => { if (e !== STOP) throw e; }); },
      stop() { run++; started = false; },
      see(v) { visible = v; if (v && !started) api.start(); if (!v) api.stop(); },
    };
    return api;
  }
  const watch = (el, r) => new IntersectionObserver(([e]) => r.see(e.isIntersecting), { threshold: 0.25 }).observe(el);

  /* ── nav, the string, hero words ── */
  const nav = $('#nav'), string = $('#string');
  const onScroll = () => {
    nav.classList.toggle('stuck', scrollY > 30);
    string.style.setProperty('--p', Math.min(1, scrollY / (document.documentElement.scrollHeight - innerHeight || 1)));
    lightWords();
  };
  const h1 = $('#h1');
  h1.innerHTML = h1.textContent.split(' ').map((w, i) => `<span class="w${/tidies|up/.test(w) ? ' hl' : ''}" style="--i:${i}">${w}</span>`).join(' ');

  const words = $('#words');
  words.innerHTML = words.textContent.split(' ').map((w) => `<span>${w}</span>`).join(' ');
  const wordEls = $$('span', words);
  function lightWords() {
    const r = words.getBoundingClientRect();
    const t = (innerHeight * 0.82 - r.top) / (r.height + innerHeight * 0.4);
    const n = Math.round(Math.max(0, Math.min(1, t)) * wordEls.length);
    wordEls.forEach((el, i) => el.classList.toggle('lit', calm || i < n));
  }
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* contour lines: rings of a calm pressure field */
  function contours(svg, cx, cy) {
    let out = '';
    for (let i = 0; i < 11; i++) {
      const R = 90 + i * 74, pts = [];
      for (let a = 0; a <= 360; a += 6) {
        const t = (a * Math.PI) / 180;
        const r = R * (1 + 0.09 * Math.sin(3 * t + i * 0.7) + 0.05 * Math.sin(5 * t - i * 1.3));
        pts.push(`${(cx + r * 1.5 * Math.cos(t)).toFixed(1)},${(cy + r * Math.sin(t)).toFixed(1)}`);
      }
      out += `<path style="--i:${i}" d="M${pts.join('L')}Z"/>`;
    }
    svg.innerHTML = out;
  }
  contours($('#contours'), 800, 420);
  contours($('#contours2'), 800, 300);

  /* the kite leans a little toward the pointer */
  const kite = $('.kite');
  if (!calm) addEventListener('pointermove', (e) => {
    kite.style.setProperty('--mx', (e.clientX / innerWidth - 0.5).toFixed(3));
    kite.style.setProperty('--my', (e.clientY / innerHeight - 0.5).toFixed(3));
  }, { passive: true });

  /* reveal on scroll */
  const seen = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add('seen'); if (!e.target.classList.contains('card')) seen.unobserve(e.target); }
    if (e.target.classList.contains('card')) e.target.classList.toggle('live', e.isIntersecting);
  }), { threshold: 0.18 });
  $$('.rv').forEach((el) => seen.observe(el));

  /* ── the tour ── */
  const SP = {
    home: { name: 'Home', tabs: [['Linear', 'linear.app', '#7c6cf0'], ['Figma', 'figma.com', '#e0629a'], ['Hacker News', 'news.ycombinator.com', '#f08a3c'], ['GitHub', 'github.com', '#3fb68b'], ['Old recipe', 'cooking.example', '#8a90a8']] },
    work: { name: 'Work', tabs: [['Sprint board', 'linear.app/sprint', '#4fd1c0'], ['Design review', 'figma.com/review', '#e0629a'], ['Pull requests', 'github.com/pulls', '#3fb68b'], ['Team calendar', 'calendar.example', '#4fb3ff']] },
    study: { name: 'Study', tabs: [['Lecture notes', 'notes.example', '#ff8fb8'], ['Wikipedia', 'wikipedia.org', '#9aa0b8'], ['Course video', 'video.example', '#f08a3c']] },
  };
  const tab = ([t, u, c]) => ({ t, u, c });
  const win = $('#win'), tabsEl = $('#tabs'), pagesEl = $('#pages'), addr = $('#addr'), cmd = $('#cmd'), cmdText = $('#cmd-text'), cmdList = $('#cmd-list'), toast = $('#toast');
  $('#favs').innerHTML = ['#7c6cf0', '#e0629a', '#f08a3c', '#3fb68b'].map((c, i) => `<i style="--c:${c}">${'LFHG'[i]}</i>`).join('');
  let tabs = [], active = 0;

  const tabHtml = (x, i, cls = '') => `<div class="tab ${i === active ? 'on' : ''} ${cls}" style="--c:${x.c}"><i>${x.t[0]}</i>${x.t}</div>`;
  const drawTabs = () => { tabsEl.innerHTML = tabs.map((x, i) => tabHtml(x, i)).join(''); };
  const pageHtml = (x, cls = '') => `<div class="pg ${cls}" style="--c:${x.c}"><div class="pg-top"><i></i>${x.t}<span><b></b><b></b><b></b></span></div><div class="pg-body"><div class="pg-hero"></div><h4>${x.t}</h4><div class="sk w80"></div><div class="sk w60"></div><div class="pg-cards"><i></i><i></i><i></i></div><div class="sk w40"></div></div></div>`;
  // The old pages stay underneath until the new one has faded in, so the dark window never shows through.
  const drawPages = (list) => {
    const was = document.createElement('div'); was.className = 'was';
    was.append(...$$(':scope > .pg', pagesEl));
    pagesEl.innerHTML = list.map((x) => pageHtml(x)).join(''); pagesEl.prepend(was); addr.textContent = list[0].u;
    pagesEl.lastElementChild.addEventListener('animationend', () => was.remove(), { once: true });
  };
  function setSpace(id) {
    win.dataset.space = id;
    $('#space-name').innerHTML = `<em>●</em> ${SP[id].name}`;
    $$('#spaces i').forEach((d) => d.classList.toggle('on', d.dataset.s === id));
    tabs = SP[id].tabs.map(tab); active = 0; drawTabs(); drawPages([tabs[0]]);
  }
  function reset() { cmd.classList.remove('show'); toast.classList.remove('show'); setSpace('home'); }

  const scenes = {
    async sidebar(w) {
      reset(); await w(1100);
      // a new tab arrives on top
      tabs.unshift(tab(['Wikipedia', 'wikipedia.org', '#9aa0b8'])); active = 0;
      tabsEl.insertAdjacentHTML('afterbegin', tabHtml(tabs[0], 0, 'in'));
      $$('.tab', tabsEl).forEach((el, i) => el.classList.toggle('on', i === 0));
      await w(30); tabsEl.firstElementChild.classList.remove('in'); drawPages([tabs[0]]);
      await w(1700);
      // the tab nobody touched moves to the Archive
      tabsEl.lastElementChild.classList.add('out'); await w(350); toast.classList.add('show');
      await w(2300); toast.classList.remove('show'); await w(500);
    },
    async cmd(w) {
      reset(); await w(700);
      const rows = (list, sel = 0) => { cmdList.innerHTML = list.map(([t, s, c], i) => `<div class="row ${i === sel ? 'sel' : ''}" style="--c:${c};--i:${i}"><i></i>${t}<small>${s}</small></div>`).join(''); };
      cmdText.textContent = ''; rows([['Linear', 'Switch to tab', '#7c6cf0'], ['Hacker News', 'Switch to tab', '#f08a3c'], ['New note', '⌘⇧O', '#6f748c'], ['Add Split View', '⌘⇧=', '#6f748c']]);
      cmd.classList.add('show'); await w(900);
      for (const ch of 'fig') { cmdText.textContent += ch; await w(190); }
      rows([['Figma', 'Switch to tab', '#e0629a'], ['figma.com/files', 'History', '#e0629a'], ['Search the web for “fig”', '↵', '#6f748c']]);
      await w(1300); cmdList.firstElementChild.classList.add('hit'); await w(380);
      cmd.classList.remove('show'); active = 1; drawTabs(); drawPages([tabs[1]]);
      await w(2000);
    },
    async split(w) {
      reset(); await w(900);
      pagesEl.insertAdjacentHTML('beforeend', pageHtml(tabs[1], 'grow'));
      await w(40); pagesEl.lastElementChild.classList.remove('grow');
      $$('.tab', tabsEl)[1].classList.add('on');
      await w(1700); pagesEl.firstElementChild.style.flexGrow = 1.7;
      await w(1300); pagesEl.firstElementChild.style.flexGrow = 0.7;
      await w(1900);
    },
    async spaces(w) {
      reset(); await w(900);
      for (const id of ['work', 'study', 'home']) {
        setSpace(id);
        $$('.tab', tabsEl).forEach((el, i) => { el.classList.add('in'); setTimeout(() => el.classList.remove('in'), 40 + i * 70); });
        await w(1900);
      }
    },
  };
  const order = Object.keys(scenes), DUR = { sidebar: 6400, cmd: 6500, split: 5900, spaces: 6700 };
  const chips = $$('#scenes button');
  let at = 0;
  const tour = runner(async (id) => {
    for (;;) {
      const name = order[at];
      chips.forEach((b) => { b.classList.remove('on'); b.style.setProperty('--dur', DUR[name] + 'ms'); });
      void chips[at].offsetWidth; chips[at].classList.add('on');
      await scenes[name]((ms) => tour.wait(ms, id));
      if (calm) return;
      at = (at + 1) % order.length;
    }
  });
  chips.forEach((b, i) => b.addEventListener('click', () => { at = i; tour.start(); }));
  reset(); watch(win, tour);

  /* ── Claude's Space ── */
  const term = $('#term'), atabs = $('#atabs'), apage = $('#apage'), aload = $('#aload'), cursor = $('#acursor'), flash = $('#aflash'), wire = $('.wire'), aaddr = $('#aaddr'), apages = $('#apages');
  const toolEls = $$('.tools span');
  const line = (cls, html) => { term.insertAdjacentHTML('beforeend', `<div class="tl ${cls}">${html}</div>`); while (term.scrollHeight > term.clientHeight && term.children.length > 1) term.firstElementChild.remove(); return term.lastElementChild; };
  const shoot = (dir) => { wire.classList.remove('go', 'back'); void wire.getBoundingClientRect(); wire.classList.add(dir); };
  const litTool = (name) => toolEls.forEach((el) => el.classList.toggle('lit', el.textContent === name));
  const REPO = `<div class="crumb"><i></i>MayankJha0333 / Kite</div>
    <div class="navp"><span class="el" data-r="1">Code</span><span class="el" data-r="2">Issues</span><span class="el" data-r="3" id="rel-link">Releases</span><span class="el btn2" data-r="4">Download</span></div>
    <div class="files"><div><span class="sk w60" style="flex:1"></span></div><div><span class="sk w40" style="flex:1"></span></div><div><span class="sk w80" style="flex:1"></span></div><div><span class="sk w60" style="flex:1"></span></div></div>`;
  const RELEASES = `<div class="crumb"><i></i>Kite · Releases</div>
    <div class="rel" style="--i:0"><b></b><em>Latest</em><span class="sk"></span></div><div class="rel" style="--i:1"><b></b><span class="sk"></span></div><div class="rel" style="--i:2"><b></b><span class="sk"></span></div>`;

  async function call(w, name, arg, result, act) {
    const el = line('call', `<b>kite <span>·</span> ${name}</b><small>${arg}</small>`);
    litTool(name); shoot('go'); await w(600);
    await act();
    shoot('back'); await w(450);
    el.classList.add('done'); if (result) el.querySelector('small').innerHTML = result;
    await w(500);
  }
  async function loadPage(w, html, url) {
    apage.classList.remove('show', 'refs'); aload.className = 'load'; void aload.offsetWidth; aload.classList.add('run');
    await w(850); apage.innerHTML = html; aaddr.textContent = url; apage.classList.add('show'); aload.classList.add('end');
  }
  const agent = runner(async (id) => {
    const w = (ms) => agent.wait(ms, id);
    for (;;) {
      term.innerHTML = ''; atabs.innerHTML = ''; apage.innerHTML = ''; apage.classList.remove('show', 'refs'); cursor.classList.remove('show'); aaddr.textContent = 'Search or enter address'; litTool('');
      await w(700);
      const ask = line('ask', '<span></span><i class="tcaret"></i>');
      for (const ch of 'Open the Kite repo and find the newest release') { ask.firstChild.textContent += ch; await w(calm ? 0 : 26); }
      await w(500); ask.querySelector('.tcaret').remove();

      await call(w, 'open_tab', 'github.com/MayankJha0333/Kite', '→ opened in Claude’s Space', async () => {
        atabs.innerHTML = '<div class="tab on in" style="--c:#24292f"><i>K</i>MayankJha0333/Kite</div>';
        await w(30); atabs.firstElementChild.classList.remove('in');
        await loadPage(w, REPO, 'github.com/MayankJha0333/Kite');
      });
      await call(w, 'snapshot', 'read the page', '→ the text, and a number for everything you can click', async () => {
        $$('.el', apage).forEach((el, i) => el.insertAdjacentHTML('afterbegin', `<span class="ref" style="--i:${i}">${el.dataset.r}</span>`));
        await w(30); apage.classList.add('refs'); await w(900);
      });
      await call(w, 'click', '[3] link “Releases”', '→ Releases page', async () => {
        const t = $('#rel-link').getBoundingClientRect(), p = apages.getBoundingClientRect();
        cursor.style.transform = `translate(${p.width * 0.7}px, ${p.height * 0.8}px)`; cursor.classList.add('show');
        await w(60); cursor.style.transform = `translate(${t.left - p.left + t.width / 2}px, ${t.top - p.top + t.height / 2}px)`;
        await w(750); $('#rel-link').classList.add('hot'); cursor.classList.add('press'); await w(420); cursor.classList.remove('press', 'show');
        atabs.firstElementChild.lastChild.textContent = 'Releases · Kite';
        await loadPage(w, RELEASES, 'github.com/MayankJha0333/Kite/releases');
      });
      await call(w, 'screenshot', 'a picture of the tab', '→ PNG <i class="shot"></i>', async () => {
        flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go'); await w(600);
      });
      litTool('');
      line('say2', 'Found it: the newest release is first on the page. Your own tabs were not touched.');
      if (calm) return;
      await w(4200);
    }
  });
  watch($('#stage'), agent);

  /* ── Shields: count up and cross out blocked requests ── */
  const REQS = ['doubleclick.net', 'analytics.js', 'page.html', 'fbevents.js', 'style.css', 'adservice', 'gtm.js', 'pixel.gif', 'app.js', 'beacon', 'hotjar.js', 'ads.txt', 'logo.svg', 'criteo', 'taboola'];
  const OK = new Set(['page.html', 'style.css', 'app.js', 'logo.svg']);
  const reqs = $('#reqs'), score = $('#score');
  reqs.innerHTML = REQS.map((r) => `<li>${r}</li>`).join('');
  new IntersectionObserver(([e], io) => {
    if (!e.isIntersecting) return; io.disconnect();
    const b = $('b', score), n = +b.dataset.n, t0 = performance.now(), dur = calm ? 1 : 1800;
    const tick = (t) => { const k = Math.min(1, (t - t0) / dur); b.textContent = Math.round(n * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    $$('li', reqs).filter((li) => !OK.has(li.textContent)).forEach((li, i) => setTimeout(() => li.classList.add('x'), calm ? 0 : 300 + i * 150));
  }, { threshold: 0.4 }).observe(score);
})();
