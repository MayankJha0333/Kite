// Icons for sites no page has reported yet (a shortcut typed by hand, a search engine, a
// site from an import; never one the app ships an icon for). One lookup per site, a few at a time; the answer is stamped on the
// state so every place that shows the site picks it up, and a miss is not asked again.

import { knownFavicon } from '@shared/icons';
import { rememberSiteIcons } from '@shared/ops';
import type { AppState } from '@shared/types';
import { toneOfPixels, type IconTone } from '@shared/iconTone';
import { hostOf } from '@shared/url';
import { bundledIcon } from './bundledIcons';
import { bridge } from './platform';
import { useKite } from './store';

const asked = new Set<string>();
const queue: string[] = [];
let running = 0;
const AT_ONCE = 8;

// Icons that arrive close together are written to the state in one go: every write walks all tabs and history.
const found = new Map<string, string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const FLUSH_MS = 100;

function flush() {
  flushTimer = null;
  const batch = new Map(found);
  found.clear();
  useKite.getState().act((d) => rememberSiteIcons(d, batch));
}

export function lookupSiteIcon(url: string): void {
  const host = hostOf(url);
  if (!host || asked.has(host) || !/^https?:/i.test(url) || bundledIcon(url)) return;
  asked.add(host);
  queue.push(url);
  pump();
}

/** Most tabs asked about at start-up: enough for the sidebar and the home page, not a flood. */
const PREFETCH_TABS = 60;

/** Ask for the icons of Favorites, pinned and open tabs that have none yet, so they are there before they scroll into view. */
export function prefetchSiteIcons(s: AppState): void {
  let left = PREFETCH_TABS;
  for (const it of [...s.spaces.flatMap((sp) => sp.favorites.map((id) => s.items[id])), ...Object.values(s.items)]) {
    if (it?.kind !== 'tab' || it.favicon || knownFavicon(s, it.url) || bundledIcon(it.url)) continue;
    lookupSiteIcon(it.url);
    if (--left <= 0) break;
  }
}

function pump() {
  while (running < AT_ONCE && queue.length) {
    const url = queue.shift()!;
    running++;
    bridge
      .siteIcon(url)
      .then((icon) => {
        const host = hostOf(url);
        if (icon && host) {
          found.set(host, icon);
          flushTimer ??= setTimeout(flush, FLUSH_MS);
        }
      })
      .catch(() => {})
      .finally(() => {
        running--;
        pump();
      });
  }
}

/** For tests: forget what was asked, so a fresh page asks again. */
export function resetSiteIconLookups(): void {
  asked.clear();
  queue.length = 0;
  found.clear();
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
}

// ---- tone -------------------------------------------------------------------
// Some icons are drawn for a white page (GitHub's mark is near-black on nothing) and
// vanish on a dark sidebar; a few are white and vanish on a light one. An icon is measured
// once: when almost none of what it draws would show on a dark shell it is 'dark', when
// almost none would show on a light one it is 'light', and SiteIcon sits those on a small
// plate. The icon itself is never recolored.
//
// Measuring reads the icon's pixels, which the browser allows only for icons it may share
// (inline ones, and ones their site serves to anyone). The rest stay unmeasured and are
// drawn as they are.

export type { IconTone };

const tones = new Map<string, IconTone>();
const measuring = new Map<string, Set<() => void>>();

/** What is known about this icon: its tone, null for "fine as it is", undefined for "not measured yet". */
export function iconTone(src: string): IconTone | undefined {
  return tones.get(src);
}

/** Measure an icon once; `done` is called when its tone is known. Returns a way to stop waiting. */
export function measureIconTone(src: string, done: () => void): () => void {
  let waiters = measuring.get(src);
  if (!waiters) {
    waiters = new Set();
    measuring.set(src, waiters);
    const finish = (tone: IconTone) => {
      tones.set(src, tone);
      measuring.get(src)?.forEach((fn) => fn());
      measuring.delete(src);
    };
    // Read the pixels directly when the site shares them; otherwise ask the main process for
    // a small copy it fetched itself (most sites' own icons), and read that.
    const read = (url: string, fallback: (() => void) | null) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 16;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) return finish(null);
          ctx.drawImage(img, 0, 0, 16, 16);
          finish(toneOfPixels(ctx.getImageData(0, 0, 16, 16).data));
        } catch {
          if (fallback) fallback();
          else finish(null);
        }
      };
      img.onerror = () => (fallback ? fallback() : finish(null));
      img.src = url;
    };
    const viaMain = /^https?:/i.test(src)
      ? () =>
          void bridge
            .iconPixels(src)
            .then((copy) => (copy ? read(copy, null) : finish(null)))
            .catch(() => finish(null))
      : null;
    read(src, viaMain);
  }
  waiters.add(done);
  return () => void measuring.get(src)?.delete(done);
}
