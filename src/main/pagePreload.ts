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
