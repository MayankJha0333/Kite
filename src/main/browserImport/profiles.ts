// Finding other browsers' profiles on this computer, and reading what needs no password.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BROWSERS, chromeTime, parseBookmarks, parseSessionFile, searchFromPreferences, type BrowserData, type BrowserInfo, type FoundProfile, type ImportKind, type SessionTabs } from '../../shared/browserImport';
import { countNodes } from '../../shared/arcImport';
import type { HistoryEntry } from '../../shared/types';
import { count, withDatabase } from './sqlite';

const HISTORY_CAP = 5000;

/** Where browsers keep their data. Tests point it at a fake folder. */
export const importRoot = (): string => (process.env.KITE_TEST && process.env.KITE_IMPORT_ROOT) || join(homedir(), 'Library', 'Application Support');

/** A profile folder name is one plain name, never a path. */
export const isProfileDir = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length < 100 && !/[\\/\0]/.test(x) && x !== '.' && x !== '..';

export const profileFolder = (root: string, b: BrowserInfo, profileDir: string): string => (b.singleProfile ? join(root, b.dir) : join(root, b.dir, profileDir));

const readText = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

const readJson = (file: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(readText(file));
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export const cookiesFile = (folder: string): string => (existsSync(join(folder, 'Network', 'Cookies')) ? join(folder, 'Network', 'Cookies') : join(folder, 'Cookies'));

function sessionTabs(folder: string): SessionTabs {
  const dir = join(folder, 'Sessions');
  try {
    const newest = readdirSync(dir)
      .filter((f) => f.startsWith('Session_'))
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)[0];
    return newest ? parseSessionFile(readFileSync(join(dir, newest.f))) : { pinned: [], open: [] };
  } catch {
    return { pinned: [], open: [] };
  }
}

/** Extensions installed from the Chrome Web Store and switched on, by id. */
export function storeExtensionIds(folder: string): string[] {
  const ids = new Set<string>();
  for (const file of ['Secure Preferences', 'Preferences']) {
    const settings = (readJson(join(folder, file))?.extensions as { settings?: Record<string, Record<string, unknown>> } | undefined)?.settings;
    for (const [id, e] of Object.entries(settings ?? {})) {
      const disabled = e.state === 0 || (typeof e.disable_reasons === 'number' ? e.disable_reasons !== 0 : Array.isArray(e.disable_reasons) && e.disable_reasons.length > 0);
      if (/^[a-p]{32}$/.test(id) && (e.from_webstore === true || e.location === 1) && !disabled) ids.add(id);
    }
  }
  return [...ids];
}

function profileCounts(folder: string, kinds: readonly ImportKind[]): Partial<Record<ImportKind, number>> {
  const n: Partial<Record<ImportKind, number>> = {};
  const has = (k: ImportKind) => kinds.includes(k);
  if (has('bookmarks')) n.bookmarks = countNodes(parseBookmarks(readText(join(folder, 'Bookmarks')))).tabs;
  if (has('tabs')) {
    const t = sessionTabs(folder);
    n.tabs = t.pinned.length + t.open.length;
  }
  if (has('history')) n.history = count(join(folder, 'History'), "SELECT count(*) AS n FROM urls WHERE url LIKE 'http://%' OR url LIKE 'https://%'");
  if (has('passwords')) n.passwords = count(join(folder, 'Login Data'), 'SELECT count(*) AS n FROM logins WHERE blacklisted_by_user = 0');
  if (has('cookies')) n.cookies = count(cookiesFile(folder), 'SELECT count(*) AS n FROM cookies');
  if (has('extensions')) n.extensions = storeExtensionIds(folder).length;
  if (has('search')) n.search = searchFromPreferences(readText(join(folder, 'Preferences'))) ? 1 : 0;
  return n;
}

function profilesOf(root: string, b: BrowserInfo): { dir: string; name: string }[] {
  if (b.singleProfile) return [{ dir: '.', name: b.name }];
  const cache = (readJson(join(root, b.dir, 'Local State'))?.profile as { info_cache?: Record<string, { name?: unknown }> } | undefined)?.info_cache;
  const listed = Object.entries(cache ?? {}).filter(([dir]) => isProfileDir(dir) && existsSync(join(root, b.dir, dir)));
  if (listed.length) return listed.map(([dir, v]) => ({ dir, name: typeof v?.name === 'string' && v.name ? v.name : dir }));
  return existsSync(join(root, b.dir, 'Default')) ? [{ dir: 'Default', name: 'Default' }] : [];
}

/** Every installed browser's profiles that hold anything to bring across. */
export function findProfiles(root = importRoot()): FoundProfile[] {
  const found: FoundProfile[] = [];
  for (const b of BROWSERS) {
    if (!existsSync(join(root, b.dir))) continue;
    for (const p of profilesOf(root, b)) {
      const counts = profileCounts(profileFolder(root, b, p.dir), b.kinds);
      if (Object.values(counts).some((v) => (v ?? 0) > 0)) found.push({ browser: b.id, profileDir: p.dir, profileName: p.name, counts });
    }
  }
  return found;
}

function readHistory(folder: string): HistoryEntry[] {
  const rows = withDatabase(folder + '/History', (db) => {
    const q = db.prepare("SELECT url, title, visit_count, last_visit_time FROM urls WHERE url LIKE 'http://%' OR url LIKE 'https://%' ORDER BY last_visit_time DESC LIMIT ?");
    q.setReadBigInts(true);
    return q.all(HISTORY_CAP) as { url: string; title: string; visit_count: bigint; last_visit_time: bigint }[];
  });
  return (rows ?? []).map((r) => ({ url: r.url, title: r.title || r.url, visits: Math.max(1, Number(r.visit_count)), lastVisitAt: chromeTime(Number(r.last_visit_time)) }));
}

/** The parts of a profile that need no secrets. */
export function readProfile(root: string, b: BrowserInfo, profileDir: string, kinds: readonly ImportKind[]): BrowserData {
  const folder = profileFolder(root, b, profileDir);
  return {
    bookmarks: kinds.includes('bookmarks') ? parseBookmarks(readText(join(folder, 'Bookmarks'))) : [],
    tabs: kinds.includes('tabs') ? sessionTabs(folder) : { pinned: [], open: [] },
    history: kinds.includes('history') ? readHistory(folder) : [],
    search: kinds.includes('search') ? searchFromPreferences(readText(join(folder, 'Preferences'))) : null,
  };
}
