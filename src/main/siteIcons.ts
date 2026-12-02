// Finding a site's icon when no page has reported one (a favourite typed by hand, a search
// engine, an import). Everything starts at once instead of one step after another:
//  - the home page (for its declared <link rel="icon">, usually the sharper one) and /favicon.ico
//  - the www / non-www twin a moment later, in case this host stalls
// A declared icon wins as soon as it is known; a plain favicon is used once the page has had
// a short grace period to offer something better. Whatever is still running is then cancelled.

import { iconFromHtml } from '../shared/siteIcon';

export type IconFetch = (url: string, kind: 'page' | 'image', signal: AbortSignal) => Promise<Response>;

export interface IconTimings {
  /** Give up on the whole lookup after this long. */
  totalMs: number;
  /** How long a found /favicon.ico waits for the page's declared icon. */
  graceMs: number;
  /** When to also try the www / non-www twin. */
  twinAfterMs: number;
}

export const ICON_TIMINGS: IconTimings = { totalMs: 4000, graceMs: 500, twinAfterMs: 800 };

/** Only the head matters, and the first chunks hold it. */
const MAX_HTML = 131072;

async function declaredIcon(origin: string, fetch: IconFetch, signal: AbortSignal): Promise<string | null> {
  const res = await fetch(origin + '/', 'page', signal);
  if (!res.ok || !res.body || !/text\/html/i.test(res.headers.get('content-type') ?? '')) {
    void res.body?.cancel().catch(() => {});
    return null;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let html = '';
  try {
    while (html.length < MAX_HTML) {
      const { value, done } = await reader.read();
      if (done) break;
      html += dec.decode(value, { stream: true });
      if (/<\/head>/i.test(html) || /<body[\s>]/i.test(html)) break;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  return iconFromHtml(html, res.url || origin + '/');
}

async function plainFavicon(origin: string, fetch: IconFetch, signal: AbortSignal): Promise<string | null> {
  const res = await fetch(origin + '/favicon.ico', 'image', signal);
  const type = res.headers.get('content-type') ?? '';
  const len = Number(res.headers.get('content-length') ?? '1');
  void res.body?.cancel().catch(() => {});
  return res.ok && /^image\//i.test(type) && len > 0 ? res.url || origin + '/favicon.ico' : null;
}

function twinOf(origin: string): string {
  const u = new URL(origin);
  u.hostname = u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`;
  return u.origin;
}

/** The icon a site declares on its home page, else its /favicon.ico when that is really an image; null when it has neither. */
export function findSiteIcon(origin: string, fetch: IconFetch, t: IconTimings = ICON_TIMINGS): Promise<string | null> {
  const stop = new AbortController();
  const timers: ReturnType<typeof setTimeout>[] = [];
  return new Promise<string | null>((resolve) => {
    let settled = false;
    let favicon: string | null = null;
    /** Page lookups still running, and all lookups still running. */
    let pages = 0;
    let running = 0;
    let twinStarted = false;
    const finish = (icon: string | null) => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      stop.abort();
      resolve(icon);
    };
    const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
    const track = (job: Promise<string | null>, declared: boolean) => {
      running++;
      if (declared) pages++;
      void job
        .catch(() => null)
        .then((found) => {
          running--;
          if (declared) pages--;
          if (found && declared) return finish(found);
          if (found && !favicon) {
            favicon = found;
            later(t.graceMs, () => finish(favicon));
          }
          // Nothing better can still come: a favicon with no page left to read, or nothing left at all.
          if ((favicon && pages === 0) || (running === 0 && twinStarted)) finish(favicon);
        });
    };
    const start = (o: string) => {
      track(declaredIcon(o, fetch, stop.signal), true);
      track(plainFavicon(o, fetch, stop.signal), false);
    };
    start(origin);
    later(t.twinAfterMs, () => {
      twinStarted = true;
      start(twinOf(origin));
    });
    later(t.totalMs, () => finish(favicon));
  });
}
