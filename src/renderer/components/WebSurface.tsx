import { useEffect, useRef, useState } from 'react';
import type { WebviewTag } from 'electron';
import type { ID } from '@shared/types';
import { parseLinkMessage } from '@shared/links';
import { NONCE } from '../nonce';
import { bridge, isElectron } from '../platform';
import { notePress, registerSurface, type SurfaceHandle } from '../surfaces';
import { fakeFavicon, fakePageHtml, fakeTitle } from '../fakePage';
import { DEFAULT_PARTITION } from '@shared/profiles';
import { PAGE_GONE } from '@shared/shields';
import { SNAPSHOT_WIDTH, emptyTrail, trailCommit, trailTarget } from '@shared/snapshots';
import { usePageSnapshots } from '../pageSnapshot';

export interface SurfaceEvents {
  onNavigate(url: string): void;
  onTitle(title: string): void;
  onFavicon(url: string): void;
  onLoading(loading: boolean): void;
  onNav(back: boolean, forward: boolean): void;
  onLink(decision: 'peek' | 'little', url: string): void;
  onOpen?(url: string, background: boolean): void;
  onReady(handle: SurfaceHandle, url: string): void;
  onFocus?(): void;
  onEscape?(): void;
  /** A video or sound started (true) or stopped (false). */
  onMedia?(playing: boolean): void;
  /** The page failed to load (null = a new load started, forget the failure). */
  onFail?(err: { code: number; desc: string; url: string } | null): void;
  /** Find in page: which match is current, and how many there are. */
  onFound?(active: number, total: number): void;
  /** The page's zoom changed (percent, 100 = normal). */
  onZoom?(percent: number): void;
}

interface Props extends SurfaceEvents {
  id: ID;
  initialUrl: string;
  visible: boolean;
  /** Which cookie jar the page uses (see shared/profiles.ts). */
  partition?: string;
  /** The colour scheme the page sees (its Space's, when the Space is always light or dark); null follows the system. */
  scheme?: 'light' | 'dark' | null;
  /** Keep pictures of this page to cover it when it comes back (Back, Forward, waking). Off for Claude's Space and for pages that are not tabs. */
  snapshots?: boolean;
}

/** A load shorter than this shows no string at all: nothing flashes for an instant page. */
const THREAD_DELAY_MS = 150;

/** Notes a press at a share (`p`) of the surface `el`, in window pixels. */
function noteAt(el: Element, p: { x: number; y: number }) {
  const r = el.getBoundingClientRect();
  notePress(r.left + p.x * r.width, r.top + p.y * r.height);
}

/** Where the running length of string is right now, as the two gaps (in percent) on either side of it. */
function runAt(el: HTMLElement | null): { l: number; r: number } {
  const width = el?.getBoundingClientRect().width ?? 0;
  if (!el || !width) return { l: 0, r: 62 };
  const run = getComputedStyle(el, '::after');
  const x = new DOMMatrixReadOnly(run.transform).m41;
  const len = parseFloat(run.width) || width * 0.38;
  const pct = (v: number) => Math.round(Math.max(0, Math.min(96, (v / width) * 100)) * 10) / 10;
  return { l: pct(x), r: pct(width - x - len) };
}

/**
 * The string along the top edge of a page while it loads (foundations.css `.thread`), with the light round its rim.
 * A webview does not report how far along a load is, so it never pretends to: a length of
 * string runs across until the page has loaded, then pulls taut from wherever it is to
 * both ends and lets go (page.css). It is gone whenever `loading` is false, so it cannot
 * be left behind by a failed load, a crash or a hidden tab.
 */
export function PageThread({ loading }: { loading: boolean }) {
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle');
  const shown = useRef(phase);
  shown.current = phase;
  const line = useRef<HTMLSpanElement | null>(null);
  const from = useRef({ l: 0, r: 62 });

  useEffect(() => {
    if (loading) {
      const t = setTimeout(() => setPhase('busy'), THREAD_DELAY_MS);
      return () => clearTimeout(t);
    }
    // Only a string that was showing gets to finish.
    if (shown.current !== 'busy') return setPhase('idle');
    from.current = runAt(line.current);
    setPhase('done');
  }, [loading]);

  // The finish normally ends itself (animationend below); this is for a tab that was in
  // the background, where animations do not run.
  useEffect(() => {
    if (phase !== 'done') return;
    const t = setTimeout(() => setPhase('idle'), 1500);
    return () => clearTimeout(t);
  }, [phase]);

  if (phase === 'idle') return null;
  const done = phase === 'done';
  return (
    <>
    {/* A light going round the edge of the page, and the whole edge once as it lands (page.css). */}
    <div className="page-rim" data-done={done || undefined} data-testid="page-rim" aria-hidden="true">
      <i data-ambient />
    </div>
    {/* The same light again as a soft band inside the edge, so it reads on a white page as well as a dark one. */}
    <div className="page-rim page-rim-glow" data-done={done || undefined} aria-hidden="true">
      <i data-ambient />
    </div>
    <div className="page-thread" data-done={done || undefined} data-testid="page-thread" aria-hidden="true">
      <span
        ref={line}
        className="thread"
        data-busy={done ? undefined : true}
        style={done ? ({ '--thread-l': `${from.current.l}%`, '--thread-r': `${from.current.r}%` } as React.CSSProperties) : undefined}
        onAnimationEnd={(e) => e.animationName === 'fade-out' && setPhase('idle')}
      />
    </div>
    </>
  );
}

/** A web page. Real <webview> in the app; a simulated page in test mode. */
export function WebSurface(props: Props) {
  return isElectron ? <ElectronSurface {...props} /> : <SimulatedSurface {...props} />;
}

function ElectronSurface({ id, initialUrl, visible, partition = DEFAULT_PARTITION, scheme = null, snapshots = false, ...ev }: Props) {
  const readyId = useRef<number | null>(null);
  const schemeRef = useRef(scheme);
  schemeRef.current = scheme;
  const ref = useRef<WebviewTag | null>(null);
  const evRef = useRef(ev);
  evRef.current = ev;
  const src = useRef(initialUrl);
  const layer = usePageSnapshots(id, snapshots, visible, initialUrl);
  const layerRef = useRef(layer);
  layerRef.current = layer;

  useEffect(() => {
    const wv = ref.current!;
    let wcId: number | null = null;
    // The pages this webview has been to, to know what Back and Forward will land on.
    let trail = emptyTrail();
    // History steps asked for and not yet landed.
    let step = 0;
    // A small JPEG of what the page shows now (the webview draws it; nothing is read from the page).
    const grab = async (): Promise<string | null> => {
      const img = await wv.capturePage();
      if (!img || img.isEmpty()) return null;
      const small = img.getSize().width > SNAPSHOT_WIDTH ? img.resize({ width: SNAPSHOT_WIDTH, quality: 'good' }) : img;
      // The image arrives without Buffer here: redraw the small PNG as a JPEG, a fifth of the size.
      const png = new Image();
      png.src = small.toDataURL();
      await png.decode();
      const canvas = document.createElement('canvas');
      canvas.width = png.naturalWidth;
      canvas.height = png.naturalHeight;
      canvas.getContext('2d')!.drawImage(png, 0, 0);
      return canvas.toDataURL('image/jpeg', 0.62);
    };
    const snap = () => {
      try {
        layerRef.current.remember(grab, wv.getURL());
      } catch {
        /* not ready yet */
      }
    };
    const here = () => trail.urls[trail.i] ?? wv.getURL();
    const go = (to: -1 | 1) => {
      step += to;
      layerRef.current.depart(grab, here(), step, trailTarget(trail, step));
    };
    let zoom = 0;
    const nav = () => {
      try {
        evRef.current.onNav(wv.canGoBack(), wv.canGoForward());
      } catch {
        /* not ready yet */
      }
    };
    const handle: SurfaceHandle = {
      load: (url) => {
        try {
          layerRef.current.depart(grab, here(), 0);
        } catch {
          /* not ready yet */
        }
        void wv.loadURL(url).catch(() => undefined);
      },
      back: () => {
        if (!wv.canGoBack()) return;
        go(-1);
        wv.goBack();
      },
      forward: () => {
        if (!wv.canGoForward()) return;
        go(1);
        wv.goForward();
      },
      reload: () => wv.reload(),
      hardReload: () => wv.reloadIgnoringCache(),
      stop: () => wv.stop(),
      zoom: (d) => {
        zoom = d === 'reset' ? 0 : Math.max(-5, Math.min(7, zoom + d));
        wv.setZoomLevel(zoom);
        evRef.current.onZoom?.(Math.round(Math.pow(1.2, zoom) * 100));
      },
      find: (text, forward = true) => {
        if (text) wv.findInPage(text, { forward, findNext: true });
      },
      stopFind: () => wv.stopFindInPage('clearSelection'),
      print: () => wv.print(),
      exec: (js) => wv.executeJavaScript(js),
      execHidden: (js) => (wcId === null ? Promise.reject(new Error('not ready')) : bridge.execIsolated(wcId, js)),
      insertCSS: (css) => wv.insertCSS(css),
      removeCSS: (key) => wv.removeInsertedCSS(key),
      webContentsId: () => wcId,
      focus: () => wv.focus(),
      popOutVideo: async () => (wcId === null ? false : bridge.pipEnter(wcId)),
      returnVideo: async () => {
        if (wcId !== null) await bridge.pipExit(wcId);
      },
      setMuted: (m) => wv.setAudioMuted(m),
      snapshot: snap,
    };
    const unregister = registerSurface(id, handle);
    const onReady = () => {
      wcId = wv.getWebContentsId();
      bridge.registerPage(wcId, id);
      readyId.current = wcId;
      bridge.setPageScheme(wcId, schemeRef.current);
      nav();
      evRef.current.onReady(handle, wv.getURL());
      layerRef.current.ready();
    };
    const onNavigate = (e: Electron.DidNavigateEvent) => {
      trail = trailCommit(trail, e.url, step);
      step = 0;
      layerRef.current.committed(e.url);
      evRef.current.onNavigate(e.url);
      nav();
    };
    const onInPage = (e: Electron.DidNavigateInPageEvent) => {
      if (e.isMainFrame) {
        trail = trailCommit(trail, e.url, step);
        step = 0;
        layerRef.current.committed(e.url);
        layerRef.current.ready(true);
        evRef.current.onNavigate(e.url);
        nav();
      }
    };
    const onTitle = (e: Electron.PageTitleUpdatedEvent) => evRef.current.onTitle(e.title);
    const onFavicon = (e: Electron.PageFaviconUpdatedEvent) => e.favicons[0] && evRef.current.onFavicon(e.favicons[0]);
    const onStart = () => evRef.current.onLoading(true);
    // -3 is "aborted": a redirect or the user stopping, not a failure.
    const onFail = (e: Electron.DidFailLoadEvent) => {
      if (e.isMainFrame && e.errorCode !== -3) evRef.current.onFail?.({ code: e.errorCode, desc: e.errorDescription, url: e.validatedURL });
    };
    const onStartNav = (e: Electron.DidStartNavigationEvent) => {
      if (!e.isMainFrame || e.isInPlace) return;
      evRef.current.onFail?.(null);
      // The page being left is still on screen: picture it, for its way out and for the way back.
      if (trail.urls.length) layerRef.current.depart(grab, here(), 0);
    };
    const onStop = () => {
      // A step that never landed (aborted, failed) is not counted into the next one.
      step = 0;
      evRef.current.onLoading(false);
      nav();
      layerRef.current.ready(true);
      layerRef.current.settled(grab, () => wv.getURL());
    };
    const onConsole = (e: Electron.ConsoleMessageEvent) => {
      const m = parseLinkMessage(e.message, NONCE);
      if (!m) return;
      // A webview sends the window no pointer events of its own: the message says where the link was pressed.
      if (m.at) noteAt(wv, m.at);
      evRef.current.onLink(m.decision as 'peek' | 'little', m.url);
    };
    const onFocus = () => evRef.current.onFocus?.();
    const onFound = (e: Electron.FoundInPageEvent) => evRef.current.onFound?.(e.result.activeMatchOrdinal, e.result.matches);
    // The page's process died (crash, out of memory, killed): say so instead of a blank page.
    const onGone = (e: Electron.RenderProcessGoneEvent) => {
      if (e.details?.reason === 'clean-exit') return;
      evRef.current.onLoading(false);
      evRef.current.onFail?.({ code: PAGE_GONE, desc: e.details?.reason ?? 'crashed', url: wv.getURL() || src.current });
    };
    let pauseCheck = 0;
    const onPlay = () => {
      pauseCheck++; // a newer event wins over a check still in flight
      evRef.current.onMedia?.(true);
    };
    // One video pausing (a preview, an ad) doesn't mean the page went quiet: check the whole page.
    const onPause = () => {
      const n = ++pauseCheck;
      if (wcId === null) return evRef.current.onMedia?.(false);
      void bridge
        .mediaPlaying(wcId)
        .catch(() => false)
        .then((still) => n === pauseCheck && evRef.current.onMedia?.(still));
    };
    wv.addEventListener('media-started-playing', onPlay);
    wv.addEventListener('media-paused', onPause);
    wv.addEventListener('dom-ready', onReady);
    wv.addEventListener('did-navigate', onNavigate);
    wv.addEventListener('did-navigate-in-page', onInPage);
    wv.addEventListener('page-title-updated', onTitle);
    wv.addEventListener('page-favicon-updated', onFavicon);
    wv.addEventListener('did-start-loading', onStart);
    wv.addEventListener('did-stop-loading', onStop);
    wv.addEventListener('did-fail-load', onFail);
    wv.addEventListener('did-start-navigation', onStartNav);
    wv.addEventListener('console-message', onConsole);
    wv.addEventListener('focus', onFocus);
    wv.addEventListener('found-in-page', onFound);
    wv.addEventListener('render-process-gone', onGone);
    return () => {
      unregister();
      // Taken away mid-load (closed, or moved to another cookie jar): it is no longer loading.
      evRef.current.onLoading(false);
      if (wcId !== null) bridge.unregisterPage(wcId);
      wv.removeEventListener('dom-ready', onReady);
      wv.removeEventListener('did-navigate', onNavigate);
      wv.removeEventListener('did-navigate-in-page', onInPage);
      wv.removeEventListener('page-title-updated', onTitle);
      wv.removeEventListener('page-favicon-updated', onFavicon);
      wv.removeEventListener('did-start-loading', onStart);
      wv.removeEventListener('did-stop-loading', onStop);
      wv.removeEventListener('did-fail-load', onFail);
      wv.removeEventListener('did-start-navigation', onStartNav);
      wv.removeEventListener('console-message', onConsole);
      wv.removeEventListener('focus', onFocus);
      wv.removeEventListener('found-in-page', onFound);
      wv.removeEventListener('render-process-gone', onGone);
      wv.removeEventListener('media-started-playing', onPlay);
      wv.removeEventListener('media-paused', onPause);
    };
  }, [id]);

  useEffect(() => {
    if (readyId.current !== null) bridge.setPageScheme(readyId.current, scheme);
  }, [scheme]);

  return (
    <>
      <webview
        ref={ref as never}
        className="surface"
        data-testid={`surface-${id}`}
        data-tab={id}
        data-visible={visible ? 'true' : 'false'}
        src={src.current}
        partition={partition}
        allowpopups={'true' as never}
        webpreferences="contextIsolation=yes, sandbox=yes"
      />
      {layer.node}
    </>
  );
}

/** Test mode: a generated page in an iframe that behaves like a small website. */
function SimulatedSurface({ id, initialUrl, visible, partition = DEFAULT_PARTITION, scheme: _scheme, snapshots = false, ...ev }: Props) {
  const ref = useRef<HTMLIFrameElement | null>(null);
  const evRef = useRef(ev);
  evRef.current = ev;
  const hist = useRef<{ stack: string[]; i: number }>({ stack: [initialUrl], i: 0 });
  const css = useRef(new Map<string, HTMLStyleElement>());
  const layer = usePageSnapshots(id, snapshots, visible, initialUrl);
  const layerRef = useRef(layer);
  layerRef.current = layer;

  useEffect(() => {
    const frame = ref.current!;
    let seq = 0;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    const current = () => hist.current.stack[hist.current.i];
    // A stand-in picture: a tiny SVG naming the page, so tests can tell which page it shows.
    const grab = async () => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="40"><text x="2" y="20">${current()}</text></svg>`)}`;
    const snap = () => layerRef.current.remember(grab, current());
    const step = (to: -1 | 1) => {
      const h = hist.current;
      if (h.stack[h.i + to] === undefined) return;
      layerRef.current.depart(grab, current(), to, h.stack[h.i + to]);
      h.i += to;
      render();
    };
    const report = () => evRef.current.onNav(hist.current.i > 0, hist.current.i < hist.current.stack.length - 1);
    const render = () => {
      evRef.current.onLoading(true);
      css.current.clear();
      clearTimeout(loadTimer);
      const html = fakePageHtml(current());
      const delay = window.__kiteTest?.loadDelayMs ?? 0;
      if (delay > 0) loadTimer = setTimeout(() => (frame.srcdoc = html), delay);
      else frame.srcdoc = html;
    };
    const go = (url: string) => {
      layerRef.current.depart(grab, current(), 0);
      const h = hist.current;
      h.stack = [...h.stack.slice(0, h.i + 1), url];
      h.i = h.stack.length - 1;
      render();
    };
    const handle: SurfaceHandle = {
      load: (url) => go(url),
      back: () => step(-1),
      forward: () => step(1),
      reload: () => render(),
      hardReload: () => render(),
      stop: () => evRef.current.onLoading(false),
      zoom: (d) => {
        const doc = frame.contentDocument;
        if (!doc) return;
        const cur = Number(doc.body.dataset.zoom ?? 0);
        const z = d === 'reset' ? 0 : Math.max(-5, Math.min(7, cur + d));
        doc.body.dataset.zoom = String(z);
        doc.body.style.zoom = String(Math.pow(1.2, z));
        evRef.current.onZoom?.(Math.round(Math.pow(1.2, z) * 100));
      },
      find: (text, forward = true) => {
        const doc = frame.contentDocument;
        if (!doc) return;
        doc.body.dataset.find = text;
        // Count the matches like a browser would; step the current one with each call.
        const total = text ? (doc.body.innerText.toLowerCase().split(text.toLowerCase()).length - 1) : 0;
        const cur = Number(doc.body.dataset.findAt ?? 0);
        const active = total === 0 ? 0 : ((forward ? cur : cur - 2 + total) % total) + 1;
        doc.body.dataset.findAt = String(active);
        evRef.current.onFound?.(active, total);
      },
      stopFind: () => {
        const doc = frame.contentDocument;
        if (doc) {
          delete doc.body.dataset.find;
          delete doc.body.dataset.findAt;
        }
      },
      print: () => void window.__kiteTest?.calls.push('print'),
      exec: async (js) => {
        const win = frame.contentWindow as (Window & { eval(s: string): unknown }) | null;
        return win ? win.eval(js) : undefined;
      },
      execHidden: async (js) => {
        const win = frame.contentWindow as (Window & { eval(s: string): unknown }) | null;
        return win ? win.eval(js) : undefined;
      },
      insertCSS: async (text) => {
        const doc = frame.contentDocument;
        if (!doc) return null;
        const key = `k${++seq}`;
        const el = doc.createElement('style');
        el.dataset.kiteCss = key;
        el.textContent = text;
        doc.head.append(el);
        css.current.set(key, el);
        return key;
      },
      removeCSS: async (key) => {
        css.current.get(key)?.remove();
        css.current.delete(key);
      },
      webContentsId: () => null,
      focus: () => frame.contentWindow?.focus(),
      // Test pages have a <video id="vid">; tests mark it playing with data-playing.
      popOutVideo: async () => {
        const doc = frame.contentDocument;
        const vid = doc?.getElementById('vid');
        if (!doc || vid?.dataset.playing !== '1') return false;
        doc.body.dataset.pip = '1';
        return true;
      },
      returnVideo: async () => {
        const doc = frame.contentDocument;
        if (doc) delete doc.body.dataset.pip;
      },
      setMuted: (m) => {
        const doc = frame.contentDocument;
        if (doc) doc.body.dataset.muted = m ? '1' : '0';
      },
      snapshot: snap,
    };
    const unregister = registerSurface(id, handle);
    const onLoad = () => {
      const win = frame.contentWindow as (Window & typeof globalThis) | null;
      const doc = frame.contentDocument;
      if (!win || !doc) return;
      const url = current();
      // Here the frame is the window's own, so it can simply listen.
      doc.addEventListener('pointerdown', (e) => noteAt(frame, { x: e.clientX / win.innerWidth, y: e.clientY / win.innerHeight }), true);
      win.console.debug = (msg: unknown) => {
        const m = typeof msg === 'string' ? parseLinkMessage(msg, NONCE) : null;
        if (m) evRef.current.onLink(m.decision as 'peek' | 'little', m.url);
      };
      // Normal clicks the page didn't handle: navigate or open a tab, like a browser would.
      doc.addEventListener('click', (e) => {
        if (e.defaultPrevented) return;
        const a = (e.target as Element).closest('a[href]') as HTMLAnchorElement | null;
        if (!a) return;
        e.preventDefault();
        const href = new URL(a.getAttribute('href')!, url).href;
        const mod = e.metaKey || e.ctrlKey;
        if (a.target === '_blank' || mod) evRef.current.onOpen?.(href, mod && !e.shiftKey);
        else go(href);
      });
      // Like Electron's main process: pass modifier key presses up to the app.
      doc.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && id.startsWith('peek:')) {
          e.preventDefault();
          evRef.current.onEscape?.();
          return;
        }
        // A plain Esc the page didn't use also goes up to the app, so it can close
        // a Peek that opened over this page before the Peek took focus.
        const plainEsc = e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.defaultPrevented;
        if (!plainEsc && !e.metaKey && !e.ctrlKey && !e.altKey) return;
        const copy = new KeyboardEvent('keydown', { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true });
        window.dispatchEvent(copy);
        if (copy.defaultPrevented) e.preventDefault();
      });
      doc.addEventListener('play', () => evRef.current.onMedia?.(true), true);
      doc.addEventListener('pause', () => evRef.current.onMedia?.(false), true);
      doc.addEventListener('focusin', () => evRef.current.onFocus?.());
      doc.addEventListener('mousedown', () => evRef.current.onFocus?.());
      evRef.current.onNavigate(url);
      evRef.current.onTitle(fakeTitle(url));
      evRef.current.onFavicon(fakeFavicon(url));
      evRef.current.onLoading(false);
      report();
      layerRef.current.committed(url);
      evRef.current.onReady(handle, url);
      layerRef.current.ready();
      layerRef.current.settled(grab, current);
    };
    frame.addEventListener('load', onLoad);
    render();
    return () => {
      clearTimeout(loadTimer);
      unregister();
      evRef.current.onLoading(false);
      frame.removeEventListener('load', onLoad);
    };
  }, [id]);

  return (
    <>
      <iframe
        ref={ref}
        className="surface"
        title={`page-${id}`}
        data-testid={`surface-${id}`}
        data-visible={visible ? 'true' : 'false'}
        data-partition={partition}
        sandbox="allow-same-origin allow-scripts"
      />
      {layer.node}
    </>
  );
}
