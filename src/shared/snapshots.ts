// Page snapshots: a small picture of a page, kept in memory only, shown over a tab's
// slot while its live page comes back (Back, Forward, waking a slept tab). Pure logic.

import type { ID } from './types';

/** How many pictures are kept; the least recently used goes first. */
export const SNAPSHOT_LIMIT = 24;
/** A picture older than this is not shown: the page has likely changed too much. */
export const SNAPSHOT_MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** Width a capture is scaled down to (pixels): enough to read as the page, small enough to keep many. */
export const SNAPSHOT_WIDTH = 640;
/** A tab is not captured again for the same page within this long. */
export const SNAPSHOT_MIN_GAP_MS = 700;
/** The cover never outlives this, whatever the page does. */
export const COVER_FALLBACK_MS = 1800;

/** The page without its #fragment: moving within a page is the same picture. */
export function pageKey(url: string): string {
  const i = url.indexOf('#');
  return i < 0 ? url : url.slice(0, i);
}

export const snapshotKey = (tabId: ID, url: string): string => `${tabId}\n${pageKey(url)}`;

/** Only real web pages are captured, never in Claude's Space, and only while the page is on screen. */
export function canCapture(o: { url: string; claude: boolean; visible: boolean }): boolean {
  return o.visible && !o.claude && /^https?:\/\//i.test(o.url);
}

/** A cover is valid for the page about to show, not for another one (a redirect, a different page). */
export function coverMatches(coverUrl: string, liveUrl: string): boolean {
  return pageKey(coverUrl) === pageKey(liveUrl);
}

interface Entry {
  src: string;
  at: number;
}

export class SnapshotCache {
  private map = new Map<string, Entry>();
  constructor(
    private limit = SNAPSHOT_LIMIT,
    private maxAge = SNAPSHOT_MAX_AGE_MS,
  ) {}

  get size(): number {
    return this.map.size;
  }

  put(tabId: ID, url: string, src: string, at: number): void {
    const k = snapshotKey(tabId, url);
    this.map.delete(k);
    this.map.set(k, { src, at });
    while (this.map.size > this.limit) this.map.delete(this.map.keys().next().value!);
  }

  /** The picture of this page in this tab, if there is a fresh one. Reading it keeps it. */
  get(tabId: ID, url: string, at: number): string | null {
    const k = snapshotKey(tabId, url);
    const e = this.map.get(k);
    if (!e) return null;
    if (at - e.at > this.maxAge) {
      this.map.delete(k);
      return null;
    }
    this.map.delete(k);
    this.map.set(k, e);
    return e.src;
  }

  /** The age (ms) of a picture, without touching it; null if there is none. */
  age(tabId: ID, url: string, at: number): number | null {
    const e = this.map.get(snapshotKey(tabId, url));
    return e ? at - e.at : null;
  }

  dropTab(tabId: ID): void {
    const prefix = `${tabId}\n`;
    for (const k of [...this.map.keys()]) if (k.startsWith(prefix)) this.map.delete(k);
  }

  clear(): void {
    this.map.clear();
  }
}

/**
 * A mirror of one webview's history as its URLs, so Back and Forward know which page they will land on
 * before the webview says so (the webview tag does not tell).
 */
export interface Trail {
  urls: string[];
  i: number;
}

export const emptyTrail = (): Trail => ({ urls: [], i: 0 });

/** The page `dir` steps away (-1 Back, 1 Forward; -2 is Back pressed twice before the first landed), or null past the end. */
export function trailTarget(t: Trail, dir: number): string | null {
  return t.urls[t.i + dir] ?? null;
}

/**
 * A main-frame navigation committed at `url`. `step` is the history step this tab asked for
 * (negative Back, positive Forward) or 0 for a normal navigation; a step only counts if it landed where the trail expected.
 */
export function trailCommit(t: Trail, url: string, step: number): Trail {
  const here = t.urls[t.i];
  if (here !== undefined && pageKey(here) === pageKey(url)) return t;
  if (step !== 0 && t.urls[t.i + step] !== undefined && pageKey(t.urls[t.i + step]) === pageKey(url)) return { urls: t.urls, i: t.i + step };
  const urls = [...t.urls.slice(0, here === undefined ? 0 : t.i + 1), url];
  return { urls, i: urls.length - 1 };
}
