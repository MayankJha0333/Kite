// Bring a person's setup across from another Chromium browser (Brave, Chrome, Edge, Arc…).
// Pure: the main process reads the files (src/main/browserImport) and hands this the result.
// Passwords and cookies never pass through here; only the parts that become tabs, folders and history do.

import { makeItem, type ArcNode, type ItemCounts } from './arcImport';
import { updateSettings } from './settings';
import type { AppState, HistoryEntry, ID } from './types';

export type ImportKind = 'bookmarks' | 'tabs' | 'history' | 'passwords' | 'cookies' | 'extensions' | 'search';
export const IMPORT_KINDS: readonly ImportKind[] = ['bookmarks', 'tabs', 'history', 'passwords', 'cookies', 'extensions', 'search'];

export type BrowserId = 'brave' | 'chrome' | 'edge' | 'vivaldi' | 'opera' | 'chromium' | 'arc';

export interface BrowserInfo {
  id: BrowserId;
  name: string;
  /** Under ~/Library/Application Support. */
  dir: string;
  /** Where the browser keeps the password that protects its data. */
  keychain: { service: string; account: string };
  kinds: readonly ImportKind[];
  /** Opera has one profile: the data folder itself. */
  singleProfile?: boolean;
}

const ALL = IMPORT_KINDS;
// Arc's sidebar import already covers its tabs and bookmarks.
const NO_SIDEBAR = ALL.filter((k) => k !== 'bookmarks' && k !== 'tabs');

export const BROWSERS: readonly BrowserInfo[] = [
  { id: 'brave', name: 'Brave', dir: 'BraveSoftware/Brave-Browser', keychain: { service: 'Brave Safe Storage', account: 'Brave' }, kinds: ALL },
  { id: 'chrome', name: 'Chrome', dir: 'Google/Chrome', keychain: { service: 'Chrome Safe Storage', account: 'Chrome' }, kinds: ALL },
  { id: 'edge', name: 'Edge', dir: 'Microsoft Edge', keychain: { service: 'Microsoft Edge Safe Storage', account: 'Microsoft Edge' }, kinds: ALL },
  { id: 'vivaldi', name: 'Vivaldi', dir: 'Vivaldi', keychain: { service: 'Vivaldi Safe Storage', account: 'Vivaldi' }, kinds: ALL },
  { id: 'opera', name: 'Opera', dir: 'com.operasoftware.Opera', keychain: { service: 'Opera Safe Storage', account: 'Opera' }, kinds: ALL, singleProfile: true },
  { id: 'chromium', name: 'Chromium', dir: 'Chromium', keychain: { service: 'Chromium Safe Storage', account: 'Chromium' }, kinds: ALL },
  { id: 'arc', name: 'Arc', dir: 'Arc/User Data', keychain: { service: 'Arc Safe Storage', account: 'Arc' }, kinds: NO_SIDEBAR },
];

/** "1 tab", "1,840 tabs": every count in the import flows is built here. */
export const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const browserById = (id: unknown): BrowserInfo | undefined => BROWSERS.find((b) => b.id === id);

/** One profile of an installed browser, with how much of each kind it holds. */
export interface FoundProfile {
  browser: BrowserId;
  profileDir: string;
  profileName: string;
  counts: Partial<Record<ImportKind, number>>;
}

export interface SessionTab {
  url: string;
  title: string;
}
export interface SessionTabs {
  pinned: SessionTab[];
  open: SessionTab[];
}
export interface SearchChoice {
  label: string;
  template: string;
}

/** What the main process reads for the kinds that need no secrets. */
export interface BrowserData {
  bookmarks: ArcNode[];
  tabs: SessionTabs;
  history: HistoryEntry[];
  search: SearchChoice | null;
}

export type ImportSecretsResult = { passwords: number; cookies: number; cookiesFailed: number } | { error: 'keychain_denied' | 'unavailable' };
export interface ImportExtensionsResult {
  installed: number;
  failed: number;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const WEB = /^https?:\/\//i;
const MAX_BOOKMARKS = 3000;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The bookmark bar's contents, plus "Other bookmarks" and "Mobile bookmarks" as folders when they hold something. */
export function parseBookmarks(json: string): ArcNode[] {
  const raw = parseJson(json);
  const roots = isObj(raw) && isObj(raw.roots) ? raw.roots : null;
  if (!roots) return [];
  let budget = MAX_BOOKMARKS;
  const walk = (list: unknown): ArcNode[] => {
    const out: ArcNode[] = [];
    for (const n of Array.isArray(list) ? list : []) {
      if (budget <= 0) break;
      if (!isObj(n)) continue;
      const title = typeof n.name === 'string' ? n.name : '';
      if (n.type === 'url') {
        if (typeof n.url !== 'string' || !WEB.test(n.url)) continue;
        budget--;
        out.push({ kind: 'tab', title: title || n.url, url: n.url });
      } else if (n.type === 'folder') {
        budget--;
        const children = walk(n.children);
        if (children.length) out.push({ kind: 'folder', title: title || 'Folder', children });
      }
    }
    return out;
  };
  const childrenOf = (k: string) => (isObj(roots[k]) ? (roots[k] as Record<string, unknown>).children : []);
  const out = walk(childrenOf('bookmark_bar'));
  for (const [key, title] of [['other', 'Other bookmarks'], ['synced', 'Mobile bookmarks']] as const) {
    const children = walk(childrenOf(key));
    if (children.length) out.push({ kind: 'folder', title, children });
  }
  return out;
}

/** Chrome's clock counts microseconds since 1601; Kite's counts milliseconds since 1970. */
export const chromeTime = (microsecondsSince1601: number): number => Math.round(microsecondsSince1601 / 1000 - 11_644_473_600_000);

/** The search engine the browser was set to, as a Kite address template. */
export function searchFromPreferences(prefsJson: string): SearchChoice | null {
  const raw = parseJson(prefsJson);
  const data = isObj(raw) && isObj(raw.default_search_provider_data) && isObj(raw.default_search_provider_data.template_url_data) ? raw.default_search_provider_data.template_url_data : null;
  if (!data || typeof data.url !== 'string') return null;
  const template = data.url
    .replace(/\{searchTerms\}/g, '%s')
    .replace(/\{[^}]*\}/g, '')
    .replace(/[?&]+$/, '')
    .replace(/&{2,}/g, '&');
  if (!/^https:\/\//i.test(template) || !template.includes('%s')) return null;
  const label = typeof data.short_name === 'string' && data.short_name.trim() ? data.short_name.trim() : new URL(template.replace('%s', 'x')).hostname;
  return { label, template };
}

/** One list from two: by address, the busier count and the later visit win, and the newer page's title and icon are kept. */
export function mergeHistory(existing: HistoryEntry[], incoming: HistoryEntry[], cap = 5000): HistoryEntry[] {
  const byUrl = new Map<string, HistoryEntry>();
  // Keyed by Space and address: a page visited in two Spaces stays two entries.
  const keyOf = (e: HistoryEntry) => `${e.spaceId ?? ''}|${e.url}`;
  for (const e of [...existing, ...incoming]) {
    const have = byUrl.get(keyOf(e));
    if (!have) {
      byUrl.set(keyOf(e), { ...e });
      continue;
    }
    const newer = e.lastVisitAt > have.lastVisitAt ? e : have;
    byUrl.set(keyOf(e), { ...newer, title: newer.title || have.title, favicon: newer.favicon ?? have.favicon, visits: Math.max(have.visits, e.visits), lastVisitAt: Math.max(have.lastVisitAt, e.lastVisitAt) });
  }
  return [...byUrl.values()].sort((a, b) => b.lastVisitAt - a.lastVisitAt).slice(0, cap);
}

// ---- Chromium's session file ("SNSS") -------------------------------------------------------

interface SessionTabState {
  window: number;
  index: number;
  navs: Map<number, SessionTab>;
  selected: number;
  pinned: boolean;
  closed: boolean;
}

/** The tabs a browser had open, from its Sessions/Session_* file. Anything unreadable ends the read with what came before it. */
export function parseSessionFile(bytes: Uint8Array): SessionTabs {
  const out: SessionTabs = { pinned: [], open: [] };
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'SNSS') return out;
    const tabs = new Map<number, SessionTabState>();
    const closedWindows = new Set<number>();
    const tab = (id: number) => {
      let t = tabs.get(id);
      if (!t) tabs.set(id, (t = { window: -1, index: Number.MAX_SAFE_INTEGER, navs: new Map(), selected: -1, pinned: false, closed: false }));
      return t;
    };
    const utf8 = new TextDecoder();
    const utf16 = new TextDecoder('utf-16le');

    let pos = 8;
    while (pos + 3 <= bytes.length) {
      const size = view.getUint16(pos, true);
      if (size < 1 || pos + 2 + size > bytes.length) break;
      const cmd = view.getUint8(pos + 2);
      const at = pos + 3; // payload
      const len = size - 1;
      pos += 2 + size;
      const i32 = (o: number) => view.getInt32(at + o, true);
      if (cmd === 0 && len >= 8) tab(i32(4)).window = i32(0);
      else if (cmd === 2 && len >= 8) tab(i32(0)).index = i32(4);
      else if (cmd === 7 && len >= 8) tab(i32(0)).selected = i32(4);
      else if (cmd === 12 && len >= 5) tab(i32(0)).pinned = view.getUint8(at + 4) !== 0;
      else if (cmd === 16 && len >= 4) tab(i32(0)).closed = true;
      else if (cmd === 17 && len >= 4) closedWindows.add(i32(0));
      else if (cmd === 6 && len >= 20) {
        // Pickle: payload size, tab id, navigation index, url (length + bytes), title (character count + UTF-16).
        const urlLen = i32(12);
        if (urlLen < 0 || 16 + urlLen > len) continue;
        const url = utf8.decode(bytes.subarray(at + 16, at + 16 + urlLen));
        const titleAt = 16 + ((urlLen + 3) & ~3);
        let title = '';
        if (titleAt + 4 <= len) {
          const chars = i32(titleAt);
          if (chars >= 0 && titleAt + 4 + chars * 2 <= len) title = utf16.decode(bytes.subarray(at + titleAt + 4, at + titleAt + 4 + chars * 2));
        }
        tab(i32(4)).navs.set(i32(8), { url, title });
      }
    }

    const live = [...tabs.values()].filter((t) => !t.closed && t.window >= 0 && !closedWindows.has(t.window) && t.navs.size > 0);
    live.sort((a, b) => a.window - b.window || a.index - b.index);
    for (const t of live) {
      const nav = t.navs.get(t.selected) ?? t.navs.get(Math.max(...t.navs.keys()))!;
      if (!WEB.test(nav.url)) continue;
      (t.pinned ? out.pinned : out.open).push({ url: nav.url, title: nav.title || nav.url });
    }
  } catch {
    // Keep whatever was read.
  }
  return out;
}

// ---- Putting it in Kite -----------------------------------------------------------------------

export interface ImportOptions {
  now: number;
  browserName: string;
  kinds: readonly ImportKind[];
}

export interface BrowserImportSummary {
  /** Bookmarks (links) placed in the new folder. */
  bookmarks: number;
  /** Tabs placed in the Space: pinned ones and open ones. */
  tabs: number;
  history: number;
  search: string | null;
}

/** Add what the browser held to one Space. Never removes anything. */
export function importBrowser(s: AppState, spaceId: ID, data: BrowserData, o: ImportOptions): BrowserImportSummary {
  const sum: BrowserImportSummary = { bookmarks: 0, tabs: 0, history: 0, search: null };
  const sp = s.spaces.find((x) => x.id === spaceId);
  if (!sp) return sum;
  const want = new Set(o.kinds);
  const counts = (): ItemCounts => ({ tabs: 0, folders: 0, notes: 0, splits: 0 });
  const place = (list: ID[], nodes: ArcNode[], from: 'pinned' | 'today', c: ItemCounts) => {
    for (const n of nodes) {
      const id = makeItem(s, n, from, { now: o.now }, c);
      if (id) list.push(id);
    }
  };

  if (want.has('tabs')) {
    const c = counts();
    const tab = (t: SessionTab): ArcNode => ({ kind: 'tab', title: t.title, url: t.url });
    place(sp.pinned, data.tabs.pinned.map(tab), 'pinned', c);
    place(sp.today, data.tabs.open.map(tab), 'today', c);
    sum.tabs = c.tabs;
  }
  if (want.has('bookmarks') && data.bookmarks.length) {
    const c = counts();
    place(sp.pinned, [{ kind: 'folder', title: `${o.browserName} bookmarks`, children: data.bookmarks }], 'pinned', c);
    sum.bookmarks = c.tabs;
  }
  if (want.has('history') && data.history.length) {
    s.history = mergeHistory(s.history, data.history);
    sum.history = data.history.length;
  }
  if (want.has('search') && data.search) {
    updateSettings(s, { searchEngine: data.search.template, searchEngineChosen: true });
    sum.search = data.search.label;
  }
  return sum;
}
