// Inline completion: the rest of an address, offered as you type its beginning.
// "git" becomes "github.com" with "hub.com" selected. It comes from sites you already use:
// history, open tabs and Favorites. Pure and offline.

import type { AppState } from './types';
import { spaceHistory } from './history';

export interface CompletionCandidate {
  url: string;
  visits: number;
  lastVisitAt: number;
  /** Extra weight for a site you keep around (an open tab, a Favorite). */
  boost?: number;
}

const DAY = 86_400_000;
const TAB_BOOST = 2;
const FAVORITE_BOOST = 4;

interface Site {
  host: string;
  /** host + path + query, without "www." and without a lone trailing slash: what you read in the bar. */
  display: string;
}

/** The pieces of an http(s) address, without building a URL object: this runs over every history entry on every key. */
function siteOf(url: string): Site | null {
  const start = url.startsWith('https://') ? 8 : url.startsWith('http://') ? 7 : -1;
  if (start < 0) return null;
  let end = start;
  while (end < url.length) {
    const c = url.charCodeAt(end);
    if (c === 47 || c === 63 || c === 35) break; // / ? #
    end++;
  }
  let host = url.slice(start, end);
  if (!host || host.includes('@')) return null;
  if (host.startsWith('www.') || host.startsWith('WWW.')) host = host.slice(4);
  const rest = url.slice(end);
  return { host, display: host + (rest === '/' ? '' : rest) };
}

const weight = (visits: number, last: number, boost: number, now: number) => Math.log2(1 + visits) + 2 * Math.exp(-Math.max(0, now - last) / (14 * DAY)) + boost;

interface Hit {
  text: string;
  visits: number;
  last: number;
  boost: number;
}

/**
 * The typed text completed to the site you most likely mean, or null.
 * The typed part is kept as typed; only a prefix is ever completed, never the middle of a word.
 * A host is matched first ("git" → github.com, "www." ignored); once the text has a path
 * ("github.com/an") the address is matched instead. Ranked by visits, how recently, and boost.
 */
/** An address is offered one folder at a time and never into its query: "github.com/an" → "github.com/anthropics/". */
function nextSegment(display: string, from: number): string {
  const end = display.slice(from).search(/[/?#]/);
  if (end < 0) return display;
  return display[from + end] === '/' ? display.slice(0, from + end + 1) : display.slice(0, from + end);
}

export function inlineCompletion(typed: string, sources: readonly (readonly CompletionCandidate[])[], now = Date.now()): string | null {
  if (!typed || /\s/.test(typed)) return null;
  const scheme = /^https?:\/\//i.exec(typed)?.[0] ?? '';
  let body = typed.slice(scheme.length).toLowerCase();
  if (body.startsWith('www.')) body = body.slice(4);
  if (!body) return null;
  if (/[?#]/.test(body)) return null;
  const byPath = body.includes('/');

  const hits = new Map<string, Hit>();
  for (const list of sources) {
    for (const c of list) {
      const site = siteOf(c.url);
      if (!site) continue;
      const text = byPath ? nextSegment(site.display, body.length) : site.host;
      if (text.length <= body.length || !text.toLowerCase().startsWith(body)) continue;
      const h = hits.get(text);
      const boost = c.boost ?? 0;
      if (h) {
        h.visits += c.visits;
        h.last = Math.max(h.last, c.lastVisitAt);
        h.boost = Math.max(h.boost, boost);
      } else hits.set(text, { text, visits: c.visits, last: c.lastVisitAt, boost });
    }
  }
  let best: Hit | null = null;
  let bestWeight = -Infinity;
  for (const h of hits.values()) {
    const w = weight(h.visits, h.last, h.boost, now);
    if (w > bestWeight || (w === bestWeight && best && (h.text.length < best.text.length || (h.text.length === best.text.length && h.text < best.text)))) {
      best = h;
      bestWeight = w;
    }
  }
  return best ? typed + best.text.slice(body.length) : null;
}

/** Open tabs and Favorites, as candidates (a Favorite is a tab too, with a bigger boost). */
function keptSites(s: Pick<AppState, 'items' | 'spaces'>): CompletionCandidate[] {
  const favorites = new Set(s.spaces.flatMap((sp) => sp.favorites));
  const out: CompletionCandidate[] = [];
  for (const it of Object.values(s.items)) {
    if (it.kind === 'tab') out.push({ url: it.url, visits: 1, lastVisitAt: it.lastActiveAt, boost: favorites.has(it.id) ? FAVORITE_BOOST : TAB_BOOST });
  }
  return out;
}

/** What to complete the typed address to, from this Space's own history, tabs and Favorites. */
export function completeAddress(s: Pick<AppState, 'history' | 'items' | 'spaces'> & Partial<Pick<AppState, 'activeSpaceId'>>, typed: string, now = Date.now()): string | null {
  return inlineCompletion(typed, [spaceHistory(s.history, s.activeSpaceId), keptSites(s)], now);
}
