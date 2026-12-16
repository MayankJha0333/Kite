// Runs in every frame of every web page, at document start, in an isolated
// world the page can't see. It gives the page nothing (no API, no globals).
//
// Shields' page fixes need to be in place before the page's own scripts run:
//  - scriptlets from the filter lists (e.g. stop a site's anti-adblock check),
//    run in the page's world via webFrame
//  - CSS that hides ad slots, inserted as a user stylesheet
// Then, as the page adds elements, generic hiding rules for their classes and
// ids are fetched and inserted (batched, at most a few times a second).

import { ipcRenderer, webFrame } from 'electron';
import { farbleScript } from '../shared/fingerprint';
import { scopedScriptlet } from '../shared/shields';
import { startPageForms } from './pageForms';
import { colorAlpha, isClickTrap } from '../shared/clickTrap';
import { idleBatch, type IdleDeadline } from '../shared/idleBatch';
import { barPlace, pickVideo } from '../shared/videoBar';
import { STORE_ASK, STORE_REPLY, webstoreStubScript } from '../shared/webstoreStub';
import { storeDetailId } from '../shared/storeUrl';

interface FrameFixes {
  css: string;
  scripts: string[];
  watch: boolean;
  farble: number;
}

/**
 * Faster link clicks: when the pointer rests on a link to another site for a moment, or
 * presses it, Kite opens that site's connection (DNS, TCP, TLS) before the click lands.
 * Only the connection: nothing is fetched and no cookies are sent until you click.
 */
function warmLinks() {
  const asked = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const linkOf = (t: EventTarget | null) => (t instanceof Element ? (t.closest('a[href]') as HTMLAnchorElement | null) : null);
  const warm = (a: HTMLAnchorElement) => {
    let u: URL;
    try {
      u = new URL(a.href, location.href);
    } catch {
      return;
    }
    if (!/^https?:$/.test(u.protocol) || u.origin === location.origin || asked.has(u.origin) || asked.size > 60) return;
    asked.add(u.origin);
    ipcRenderer.send('page:warm', u.href);
  };
  document.addEventListener('pointerover', (e) => {
    const a = linkOf(e.target);
    if (timer) clearTimeout(timer);
    timer = a ? setTimeout(() => warm(a), 90) : null;
  }, { capture: true, passive: true });
  document.addEventListener('pointerdown', (e) => {
    const a = linkOf(e.target);
    if (a) warm(a);
  }, { capture: true, passive: true });
}

/**
 * On the Chrome Web Store's own site only: let its "Add to Chrome" button work, the way Brave and Arc
 * do. The store looks for chrome.webstorePrivate; the stand-in (shared/webstoreStub) hands each
 * request to Kite's window (sendToHost), which shows its own review before anything is installed.
 */
const STORE_ORIGIN = 'https://chromewebstore.google.com';
function startStore() {
  if (window.top !== window || location.origin !== STORE_ORIGIN) return;
  const version = /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? '0.0.0.0';
  void webFrame.executeJavaScript(webstoreStubScript(version)).catch(() => undefined);
  // Google's account bar offers "Choose Google Chrome" to every other browser; Kite is not asking.
  webFrame.insertCSS('#gb div[style*="z-index: 991"]:has(> iframe:not([src])), #gb div[style*="z-index: 991"]:has(> iframe[src="about:blank"]) { display: none !important; }', { cssOrigin: 'user' });
  const reply = (m: Record<string, unknown>) => window.postMessage({ kite: STORE_REPLY, ...m }, location.origin);
  window.addEventListener('message', (e) => {
    const m = e.data as { kite?: string; type?: string; id?: unknown; n?: unknown } | null;
    if (e.source !== window || e.origin !== location.origin || !m || m.kite !== STORE_ASK) return;
    // Only the id of an extension: whatever else the page sends is dropped.
    const id = typeof m.id === 'string' && storeDetailId(`${STORE_ORIGIN}/detail/x/${m.id}`) ? m.id : '';
    if (m.type === 'engaged') ipcRenderer.sendToHost('kite:store', { type: 'engaged' });
    else if ((m.type === 'install' || m.type === 'remove') && id) ipcRenderer.sendToHost('kite:store', { type: m.type, id, n: Number(m.n) || 0 });
    else if (m.type === 'install' || m.type === 'remove') reply({ type: 'result', n: m.n, error: 'Not an extension' });
  });
  ipcRenderer.on('kite:store', (_e, m: Record<string, unknown>) => reply(m));
  ipcRenderer.sendToHost('kite:store', { type: 'hello' });
}

function start() {
  const url = location.href;
  if (!/^https?:/i.test(url)) return;
  startPageForms(ipcRenderer);
  startStore();
  videoBar();
  if (window.top === window) warmLinks();
  let fixes: FrameFixes | null = null;
  try {
    // Synchronous on purpose: the fixes must land before the page's first script.
    fixes = ipcRenderer.sendSync('shields:frame', url) as FrameFixes | null;
  } catch {
    return;
  }
  if (!fixes) return;
  // Fingerprinting protection first, before any of the page's own scripts can look.
  if (fixes.farble) void webFrame.executeJavaScript(farbleScript(fixes.farble)).catch(() => undefined);
  // Each scriptlet in its own block (see scopedScriptlet: shared helper names collide otherwise).
  for (const s of fixes.scripts) void webFrame.executeJavaScript(scopedScriptlet(s)).catch(() => undefined);
  if (fixes.css) webFrame.insertCSS(fixes.css, { cssOrigin: 'user' });
  if (fixes.watch) watch(url);
  disarmClickTraps();
}

/**
 * A small "Download video" button in the corner of a video while the pointer is on it. Pressed,
 * it opens a short menu of what the page has that can be saved (a file, or each quality of a
 * stream); choosing a line starts that download. Nothing is built until the pointer first
 * rests on a video Kite says can be saved: copy-protected video, and video a site puts together
 * in the page (as YouTube does), get no button. It all lives in a closed shadow root, styled from script, so the page's own
 * styles and rules can neither change it nor stop it.
 */
function videoBar() {
  let allowed = true; // false: switched off in Settings
  let asking = false;
  /** Kite's answer for each video, for the address it had then. */
  const savable = new WeakMap<HTMLVideoElement, { src: string; ok: boolean; at: number }>();
  const srcOf = (v: HTMLVideoElement) => v.currentSrc || v.src;
  let off = false; // closed with ×: gone until the page is loaded again
  let host: HTMLElement | null = null;
  let menu: HTMLElement | null = null;
  let save: HTMLButtonElement | null = null;
  let shown: HTMLVideoElement | null = null;
  let over = false; // the pointer is on the button or its menu
  let open = false;
  let hide: ReturnType<typeof setTimeout> | null = null;
  let last = 0;
  const BAR = { width: 168, height: 32 };
  const MENU_WIDTH = 248;
  const SAVE = '↓  Download video';
  const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
  const PANEL = { background: 'rgba(20, 22, 26, 0.92)', color: '#fff', 'box-shadow': '0 0 0 1px rgba(255,255,255,0.14), 0 6px 20px rgba(0,0,0,0.35)', 'border-radius': '8px', 'box-sizing': 'border-box', overflow: 'hidden', 'user-select': 'none', cursor: 'default' };

  const css = (el: HTMLElement, rules: Record<string, string>) => {
    for (const [k, v] of Object.entries(rules)) el.style.setProperty(k, v, 'important');
  };
  const lit = (el: HTMLElement) => {
    el.addEventListener('pointerenter', () => el.style.setProperty('background', 'rgba(255,255,255,0.14)', 'important'));
    el.addEventListener('pointerleave', () => el.style.setProperty('background', 'transparent', 'important'));
  };
  // The page must not see these: a player would take them as play or pause.
  const quiet = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  const button = (text: string, title: string, rules: Record<string, string>) => {
    const b = document.createElement('button');
    b.type = 'button';
    if (title) b.title = title;
    b.textContent = text;
    css(b, { all: 'unset', 'box-sizing': 'border-box', color: '#fff', font: `500 12px/16px ${FONT}`, cursor: 'pointer', 'white-space': 'nowrap', ...rules });
    lit(b);
    return b;
  };
  const closeMenu = () => {
    open = false;
    if (menu) css(menu, { display: 'none' });
    if (save) save.textContent = SAVE;
  };
  /** One line of the menu: what it is on the left, its quality or size on the right. */
  const line = (label: string, detail: string, pick: number) => {
    const row = button('', '', { display: 'flex', 'justify-content': 'space-between', gap: '16px', width: '100%', padding: '7px 12px' });
    const a = document.createElement('span');
    a.textContent = label;
    const b = document.createElement('span');
    b.textContent = detail;
    css(b, { color: 'rgba(255,255,255,0.66)', 'font-variant-numeric': 'tabular-nums' });
    row.append(a, b);
    row.addEventListener('click', (e) => {
      quiet(e);
      const r = host?.getBoundingClientRect();
      ipcRenderer.send('page:video-pick', pick, r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);
      closeMenu();
      if (pick >= 0 && save) {
        save.textContent = 'Download started';
        setTimeout(() => !open && save && (save.textContent = SAVE), 1800);
      }
    });
    return row;
  };
  const note = (text: string) => {
    const p = document.createElement('div');
    p.textContent = text;
    css(p, { padding: '8px 12px', color: 'rgba(255,255,255,0.72)', font: `400 12px/16px ${FONT}`, 'white-space': 'normal' });
    return p;
  };
  const rule = () => {
    const hr = document.createElement('div');
    css(hr, { height: '1px', background: 'rgba(255,255,255,0.14)', margin: '4px 0' });
    return hr;
  };
  const openMenu = async () => {
    if (!menu || !save) return;
    open = true;
    save.textContent = 'Looking…';
    let list: { label: string; detail: string }[] = [];
    try {
      list = ((await ipcRenderer.invoke('page:video-list', shown ? srcOf(shown) : '')) as typeof list) ?? [];
    } catch {
      list = [];
    }
    if (!open || !menu) return; // closed while Kite was looking
    save.textContent = SAVE;
    menu.replaceChildren();
    if (list.length) list.forEach((c, i) => menu!.append(line(`${i + 1}.  ${c.label}`, c.detail, i)));
    else menu.append(note('Nothing here can be saved. Copy-protected video, and video a site puts together in the page (as YouTube does), can’t be.'));
    menu.append(rule(), line('Open Downloads', '', -1));
    css(menu, { display: 'block' });
  };
  const build = () => {
    host = document.createElement('div');
    css(host, { all: 'initial', position: 'fixed', 'z-index': '2147483647', display: 'none', width: `${BAR.width}px`, height: `${BAR.height}px` });
    const root = host.attachShadow({ mode: 'closed' });
    const wrap = document.createElement('div');
    css(wrap, { position: 'absolute', top: '0', right: '0', display: 'flex', 'flex-direction': 'column', 'align-items': 'flex-end', gap: '4px' });
    const bar = document.createElement('div');
    css(bar, { ...PANEL, display: 'flex', 'align-items': 'center', width: `${BAR.width}px`, height: `${BAR.height}px` });
    save = button(SAVE, 'Download this video with Kite', { flex: '1', height: '100%', padding: '0 10px 0 12px', 'text-align': 'center' });
    const close = button('×', 'Hide on this page', { flex: 'none', height: '100%', padding: '0 10px', 'border-left': '1px solid rgba(255,255,255,0.16)', 'font-size': '15px' });
    menu = document.createElement('div');
    css(menu, { ...PANEL, display: 'none', width: `${MENU_WIDTH}px`, padding: '4px 0' });
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'dblclick', 'contextmenu']) wrap.addEventListener(type, quiet);
    save.addEventListener('click', (e) => {
      quiet(e);
      if (open) closeMenu();
      else void openMenu();
    });
    close.addEventListener('click', (e) => {
      quiet(e);
      off = true;
      drop();
    });
    wrap.addEventListener('pointerenter', () => {
      over = true;
      if (hide) clearTimeout(hide);
    });
    wrap.addEventListener('pointerleave', () => {
      over = false;
      later();
    });
    bar.append(save, close);
    wrap.append(bar, menu);
    root.append(wrap);
  };
  const drop = () => {
    shown = null;
    closeMenu();
    if (host) host.style.setProperty('display', 'none', 'important');
  };
  const later = () => {
    if (hide) clearTimeout(hide);
    // An open menu is given longer: the pointer may be on its way back to it.
    hide = setTimeout(() => !over && drop(), open ? 1500 : 700);
  };
  const place = (video: HTMLVideoElement) => {
    if (!host) build();
    // In full screen only what is inside the full-screen element is drawn.
    const home = document.fullscreenElement && document.fullscreenElement !== video ? document.fullscreenElement : document.documentElement;
    if (host!.parentNode !== home) home.append(host!);
    const r = video.getBoundingClientRect();
    const at = barPlace({ left: r.left, top: r.top, width: r.width, height: r.height }, BAR, { width: innerWidth, height: innerHeight });
    css(host!, { left: `${at.left}px`, top: `${at.top}px`, display: 'block' });
    if (shown !== video) closeMenu();
    shown = video;
    if (hide) clearTimeout(hide);
  };
  const look = (x: number, y: number) => {
    const videos = [...document.getElementsByTagName('video')].map((el) => {
      const r = el.getBoundingClientRect();
      return { el, box: { left: r.left, top: r.top, width: r.width, height: r.height } };
    });
    const hit = pickVideo(videos, { x, y }, { width: innerWidth, height: innerHeight });
    if (!hit) return void (shown && !over && later());
    const el = hit.el;
    const src = srcOf(el);
    const known = savable.get(el);
    const answered = known?.src === src ? known : null;
    if (answered?.ok && !el.mediaKeys) return place(el);
    if (shown && !over) later();
    // A "no" is asked again after a while: a player often loads its stream a moment after the page.
    if (el.mediaKeys || asking || (answered && performance.now() - answered.at < 3000)) return;
    asking = true;
    void ipcRenderer
      .invoke('page:video-bar', src)
      .then((ok: boolean | null) => {
        if (ok === null) return void (allowed = false);
        savable.set(el, { src, ok, at: performance.now() });
        if (ok && el.isConnected && !el.mediaKeys && srcOf(el) === src) place(el);
      })
      .catch(() => (allowed = false))
      .finally(() => (asking = false));
  };
  // A few times a second at most, and nothing at all on a page with no video.
  document.addEventListener('pointermove', (e) => {
    if (off || !allowed || e.timeStamp - last < 150) return;
    last = e.timeStamp;
    if (over || !document.getElementsByTagName('video').length) return;
    look(e.clientX, e.clientY);
  }, { capture: true, passive: true });
  document.addEventListener('scroll', () => shown && drop(), { capture: true, passive: true });
}

/** Click traps (see clickTrap.ts) ignore the mouse, whenever the page lays one. */
function disarmClickTraps() {
  const check = (a: Element) => {
    if (!(a instanceof HTMLAnchorElement) || a.dataset.kiteTrap) return;
    const cs = getComputedStyle(a);
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return; // cheap first: most links are in the page's flow
    const r = a.getBoundingClientRect();
    const trap = isClickTrap({
      tag: a.tagName,
      position: cs.position,
      width: r.width,
      height: r.height,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      hasContent: !!a.textContent?.trim() || !!a.querySelector('img, video, canvas, svg, iframe, picture'),
      backgroundAlpha: colorAlpha(cs.backgroundColor),
      backgroundImage: cs.backgroundImage !== 'none',
      opacity: parseFloat(cs.opacity),
    });
    if (!trap) return;
    a.dataset.kiteTrap = '1';
    a.style.setProperty('pointer-events', 'none', 'important');
  };
  const scan = (root: Element) => {
    if (root.tagName === 'A') check(root);
    for (const a of root.getElementsByTagName('a')) check(a);
  };
  // Looking at a link reads its style, which makes the page lay itself out. Done inside the
  // observer that would happen on every burst of changes (a feed adding posts, a video player
  // changing its classes), so the links are queued and looked at in the page's idle time.
  const idle = (run: (deadline?: IdleDeadline) => void, timeout: number) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout });
    else setTimeout(run, 50);
  };
  const queue = idleBatch<Element>({ request: idle }, (el) => {
    if (el.isConnected) scan(el);
  });
  const begin = () => {
    if (document.body) queue.add(document.body);
    new MutationObserver((records) => {
      for (const r of records) {
        // Only a link can be a trap: a class changing on anything else is not looked at.
        if (r.type === 'attributes') {
          if ((r.target as Element).tagName === 'A') queue.add(r.target as Element);
        } else for (const n of r.addedNodes) if (n instanceof Element) queue.add(n);
      }
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
  else begin();
}

function watch(url: string) {
  const classes = new Set<string>();
  const ids = new Set<string>();
  const hrefs = new Set<string>();
  const fresh = { classes: [] as string[], ids: [] as string[], hrefs: [] as string[] };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let asked = 0;

  const note = (el: Element) => {
    if (el.id && !ids.has(el.id) && ids.size < 3000) {
      ids.add(el.id);
      fresh.ids.push(el.id);
    }
    for (const c of el.classList) {
      if (classes.has(c) || classes.size >= 6000) continue;
      classes.add(c);
      fresh.classes.push(c);
    }
    if (el.tagName === 'A') {
      const h = (el as HTMLAnchorElement).href;
      if (h && !hrefs.has(h) && hrefs.size < 2000) {
        hrefs.add(h);
        fresh.hrefs.push(h);
      }
    }
  };
  const scan = (root: Element) => {
    note(root);
    for (const el of root.querySelectorAll('[id],[class],a[href]')) note(el);
  };
  const flush = () => {
    timer = null;
    if (!fresh.classes.length && !fresh.ids.length && !fresh.hrefs.length) return;
    // A page that never stops changing doesn't get to ask forever.
    if (++asked > 200) return;
    const batch = { classes: fresh.classes.splice(0), ids: fresh.ids.splice(0), hrefs: fresh.hrefs.splice(0) };
    void ipcRenderer
      .invoke('shields:dom', url, batch.classes, batch.ids, batch.hrefs)
      .then((css: string) => {
        if (css) webFrame.insertCSS(css, { cssOrigin: 'user' });
      })
      .catch(() => undefined);
  };
  const soon = (ms: number) => {
    if (!timer) timer = setTimeout(flush, ms);
  };

  const begin = () => {
    if (document.documentElement) scan(document.documentElement);
    flush();
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes' && r.target instanceof Element) note(r.target);
        for (const n of r.addedNodes) if (n instanceof Element) scan(n);
      }
      soon(250);
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id'] });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
  else begin();
}

start();
