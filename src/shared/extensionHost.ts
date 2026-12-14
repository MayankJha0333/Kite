import type { AppState, HistoryEntry, ID, Item } from './types';
import { activeSpace, attach, descendants, detach, getSpace, locate, purge } from './tree';
import { createFolder } from './folders';
import { frequentSites } from './home';
import { displayTitle, recordVisit, renameItem, updateTab } from './ops';
import { moved } from './extensionTabs';
import { newId } from './ids';

const ROOT = '0';
const BAR = '1';
const OTHER = '2';


function merged(history: HistoryEntry[]): HistoryEntry[] {
  const by = new Map<string, HistoryEntry>();
  for (const h of history) {
    const had = by.get(h.url);
    if (!had) by.set(h.url, { ...h });
    else {
      had.visits += h.visits;
      if (h.lastVisitAt > had.lastVisitAt) Object.assign(had, { lastVisitAt: h.lastVisitAt, title: h.title || had.title });
    }
  }
  return [...by.values()].sort((a, b) => b.lastVisitAt - a.lastVisitAt);
}

const idFor = (url: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193);
  return String(h >>> 0);
};

export const historyItem = (h: HistoryEntry) => ({ id: idFor(h.url), url: h.url, title: h.title, lastVisitTime: h.lastVisitAt, visitCount: h.visits, typedCount: 0 });

function historySearch(s: AppState, q: Record<string, unknown>) {
  const text = String(q.text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  // Chrome's default: the last 24 hours, unless a start time is given.
  const start = typeof q.startTime === 'number' ? q.startTime : Date.now() - 24 * 60 * 60 * 1000;
  const end = typeof q.endTime === 'number' ? q.endTime : Infinity;
  const max = typeof q.maxResults === 'number' ? q.maxResults : 100;
  const found = merged(s.history).filter((h) => h.lastVisitAt >= start && h.lastVisitAt < end && text.every((w) => `${h.url} ${h.title}`.toLowerCase().includes(w)));
  return (max > 0 ? found.slice(0, max) : found).map(historyItem);
}


interface Node {
  id: string;
  parentId?: string;
  index?: number;
  title: string;
  url?: string;
  dateAdded?: number;
  children?: Node[];
  unmodifiable?: 'managed';
}

function itemNode(s: AppState, id: ID, parentId: string, index: number): Node | null {
  const it = s.items[id];
  if (!it) return null;
  if (it.kind === 'tab') return { id, parentId, index, title: displayTitle(it), url: it.url, dateAdded: it.createdAt };
  if (it.kind === 'folder') return { id, parentId, index, title: it.title, dateAdded: it.createdAt, children: kids(s, it.children, id) };
  return null;
}
function kids(s: AppState, ids: ID[], parentId: string): Node[] {
  const out: Node[] = [];
  for (const id of ids) {
    const n = itemNode(s, id, parentId, out.length);
    if (n) out.push(n);
  }
  return out;
}

export function bookmarkTree(s: AppState): Node {
  const spaces = s.spaces.map((sp, i): Node => ({ id: sp.id, parentId: BAR, index: i, title: sp.name, children: kids(s, [...sp.favorites, ...sp.pinned], sp.id) }));
  return {
    id: ROOT,
    title: '',
    children: [
      { id: BAR, parentId: ROOT, index: 0, title: 'Bookmarks bar', children: spaces },
      { id: OTHER, parentId: ROOT, index: 1, title: 'Other bookmarks', children: [] },
    ],
  };
}

export function bookmarkIndex(root: Node): Map<string, Node> {
  const all = new Map<string, Node>();
  const walk = (n: Node) => {
    all.set(n.id, n);
    n.children?.forEach(walk);
  };
  walk(root);
  return all;
}

const shallow = (n: Node): Node => {
  const { children: _children, ...rest } = n;
  return rest;
};

function node(s: AppState, id: unknown): Node {
  const n = typeof id === 'string' ? bookmarkIndex(bookmarkTree(s)).get(id) : undefined;
  if (!n) throw new Error("Can't find bookmark for id.");
  return n;
}

function placeIn(s: AppState, parentId: unknown): { spaceId: ID; parentId: ID | null } {
  const p = typeof parentId === 'string' ? parentId : OTHER;
  if (p === BAR || p === OTHER || p === ROOT) return { spaceId: activeSpace(s).id, parentId: null };
  if (s.spaces.some((sp) => sp.id === p)) return { spaceId: p, parentId: null };
  const it = s.items[p];
  if (it?.kind !== 'folder') throw new Error("Can't find parent bookmark for id.");
  return { spaceId: locate(s, p)!.spaceId, parentId: p };
}

function createBookmark(s: AppState, o: Record<string, unknown>, now: number): Node {
  const { spaceId, parentId } = placeIn(s, o.parentId);
  const title = typeof o.title === 'string' ? o.title : '';
  let id: ID;
  if (typeof o.url === 'string' && o.url) {
    id = newId('tab');
    s.items[id] = { id, kind: 'tab', url: o.url, title: title || o.url, homeUrl: o.url, createdAt: now, lastActiveAt: now };
    attach(s, id, { list: 'pinned', spaceId, parentId, index: Infinity });
  } else id = createFolder(s, { spaceId, parentId, title: title || 'New Folder', now });
  if (typeof o.index === 'number') moveWithin(s, id, spaceId, parentId, o.index);
  return node(s, id);
}

function moveWithin(s: AppState, id: ID, spaceId: ID, parentId: ID | null, index: number) {
  detach(s, id);
  attach(s, id, { list: 'pinned', spaceId, parentId, index });
}

function moveBookmark(s: AppState, id: unknown, dest: Record<string, unknown>): Node {
  const n = node(s, id);
  if (!s.items[n.id]) throw new Error("Can't modify the root bookmark folders.");
  const to = dest.parentId === undefined ? { spaceId: locate(s, n.id)!.spaceId, parentId: locate(s, n.id)!.parentId } : placeIn(s, dest.parentId);
  if (to.parentId && (to.parentId === n.id || descendants(s, n.id).includes(to.parentId))) throw new Error("Can't move a folder into itself.");
  const list = to.parentId ? (s.items[to.parentId] as { children: ID[] }).children : getSpace(s, to.spaceId).pinned;
  moveWithin(s, n.id, to.spaceId, to.parentId, typeof dest.index === 'number' ? dest.index : list.length);
  return node(s, n.id);
}

function updateBookmark(s: AppState, id: unknown, changes: Record<string, unknown>, now: number): Node {
  const n = node(s, id);
  const it = s.items[n.id] as Item | undefined;
  if (!it) throw new Error("Can't modify the root bookmark folders.");
  if (typeof changes.title === 'string') renameItem(s, n.id, changes.title);
  if (typeof changes.url === 'string' && it.kind === 'tab') {
    updateTab(s, n.id, { url: changes.url }, now);
    it.homeUrl = changes.url;
  }
  return node(s, n.id);
}

function removeBookmark(s: AppState, id: unknown, tree: boolean) {
  const n = node(s, id);
  const it = s.items[n.id];
  if (!it) throw new Error("Can't modify the root bookmark folders.");
  if (it.kind === 'folder' && it.children.length && !tree) throw new Error("Can't remove non-empty folder (use recursive to remove).");
  detach(s, n.id);
  purge(s, n.id);
}

function searchBookmarks(s: AppState, q: unknown): Node[] {
  const all = [...bookmarkIndex(bookmarkTree(s)).values()].filter((n) => s.items[n.id]);
  if (typeof q === 'string') {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((n) => words.every((w) => `${n.title} ${n.url ?? ''}`.toLowerCase().includes(w))).map(shallow);
  }
  const o = (q ?? {}) as Record<string, unknown>;
  return all.filter((n) => (typeof o.url !== 'string' || n.url === o.url) && (typeof o.title !== 'string' || n.title === o.title) && (typeof o.query !== 'string' || searchBookmarks(s, o.query).some((x) => x.id === n.id))).map(shallow);
}


export function readCall(s: AppState, name: string, args: unknown[]): unknown {
  const a = (args[0] ?? {}) as Record<string, unknown>;
  switch (name) {
    case 'history.search':
      return historySearch(s, a);
    case 'history.getVisits': {
      const h = merged(s.history).find((x) => x.url === a.url);
      return h ? [{ id: idFor(h.url), visitId: `${idFor(h.url)}-${h.lastVisitAt}`, visitTime: h.lastVisitAt, referringVisitId: '0', transition: 'link', isLocal: true }] : [];
    }
    case 'topSites.get':
      return frequentSites(merged(s.history), new Set(), 10).map((h) => ({ url: h.url, title: h.title }));
    case 'sessions.getRecentlyClosed': {
      const max = typeof a.maxResults === 'number' ? Math.min(a.maxResults, 25) : 25;
      return s.closed
        .filter((r) => r.item.kind === 'tab')
        .slice(0, max)
        .map((r) => {
          const t = r.item as Extract<Item, { kind: 'tab' }>;
          return { lastModified: Math.floor(t.lastActiveAt / 1000), tab: { sessionId: t.id, url: t.url, title: displayTitle(t), favIconUrl: t.favicon, index: r.index, windowId: -1, pinned: r.list !== 'today', active: false, highlighted: false, incognito: false, selected: false, discarded: true, autoDiscardable: true, groupId: -1 } };
        });
    }
    case 'bookmarks.getTree':
      return [bookmarkTree(s)];
    case 'bookmarks.getSubTree':
      return [node(s, args[0])];
    case 'bookmarks.get':
      return (Array.isArray(args[0]) ? args[0] : [args[0]]).map((id) => shallow(node(s, id)));
    case 'bookmarks.getChildren':
      return (node(s, args[0]).children ?? []).map(shallow);
    case 'bookmarks.getRecent':
      return [...bookmarkIndex(bookmarkTree(s)).values()]
        .filter((n) => n.url)
        .sort((x, y) => (y.dateAdded ?? 0) - (x.dateAdded ?? 0))
        .slice(0, typeof args[0] === 'number' ? args[0] : 10)
        .map(shallow);
    case 'bookmarks.search':
      return searchBookmarks(s, args[0]);
    default:
      throw new Error(`Kite has no ${name}.`);
  }
}

export const READ_CALLS = ['history.search', 'history.getVisits', 'topSites.get', 'sessions.getRecentlyClosed', 'bookmarks.getTree', 'bookmarks.getSubTree', 'bookmarks.get', 'bookmarks.getChildren', 'bookmarks.getRecent', 'bookmarks.search'];

export function writeCall(s: AppState, name: string, args: unknown[], now: number): unknown {
  const a = (args[0] ?? {}) as Record<string, unknown>;
  switch (name) {
    case 'history.addUrl':
      if (typeof a.url !== 'string' || !/^https?:/i.test(a.url)) throw new Error('Invalid URL.');
      recordVisit(s, a.url, '', now);
      return undefined;
    case 'history.deleteUrl':
      s.history = s.history.filter((h) => h.url !== a.url);
      return undefined;
    case 'history.deleteRange':
      s.history = s.history.filter((h) => !(h.lastVisitAt >= Number(a.startTime) && h.lastVisitAt < Number(a.endTime)));
      return undefined;
    case 'history.deleteAll':
      s.history = [];
      return undefined;
    case 'bookmarks.create':
      return createBookmark(s, a, now);
    case 'bookmarks.move':
      return moveBookmark(s, args[0], (args[1] ?? {}) as Record<string, unknown>);
    case 'bookmarks.update':
      return updateBookmark(s, args[0], (args[1] ?? {}) as Record<string, unknown>, now);
    case 'bookmarks.remove':
      return removeBookmark(s, args[0], false);
    case 'bookmarks.removeTree':
      return removeBookmark(s, args[0], true);
    default:
      throw new Error(`Kite has no ${name}.`);
  }
}

export const WRITE_CALLS = ['history.addUrl', 'history.deleteUrl', 'history.deleteRange', 'history.deleteAll', 'sessions.restore', 'bookmarks.create', 'bookmarks.move', 'bookmarks.update', 'bookmarks.remove', 'bookmarks.removeTree'];


export interface HostEvent {
  name: string;
  args: unknown[];
}

export function hostEvents(was: AppState, now: AppState): HostEvent[] {
  const out: HostEvent[] = [];
  if (was.history !== now.history) {
    const before = new Map(merged(was.history).map((h) => [h.url, h]));
    const after = merged(now.history);
    for (const h of after) if ((before.get(h.url)?.lastVisitAt ?? -1) < h.lastVisitAt) out.push({ name: 'history.onVisited', args: [historyItem(h)] });
    const gone = [...before.keys()].filter((u) => !after.some((h) => h.url === u));
    if (gone.length) out.push({ name: 'history.onVisitRemoved', args: [{ allHistory: after.length === 0, urls: gone }] });
  }
  if (was.closed !== now.closed) out.push({ name: 'sessions.onChanged', args: [] });
  if (was.items !== now.items || was.spaces !== now.spaces) {
    const a = bookmarkIndex(bookmarkTree(was));
    const b = bookmarkIndex(bookmarkTree(now));
    for (const [id, n] of b) {
      const p = a.get(id);
      if (!p) out.push({ name: 'bookmarks.onCreated', args: [id, shallow(n)] });
      else {
        if (p.title !== n.title || p.url !== n.url) out.push({ name: 'bookmarks.onChanged', args: [id, { title: n.title, ...(n.url ? { url: n.url } : {}) }] });
        if (p.parentId !== n.parentId) out.push({ name: 'bookmarks.onMoved', args: [id, { parentId: n.parentId, index: n.index, oldParentId: p.parentId, oldIndex: p.index }] });
      }
      if (p?.children && n.children) {
        const stayed = (list: Node[]) => list.map((c) => c.id).filter((c) => a.get(c)?.parentId === id && b.get(c)?.parentId === id);
        for (const c of moved(stayed(p.children), stayed(n.children))) out.push({ name: 'bookmarks.onMoved', args: [c, { parentId: id, index: b.get(c)!.index, oldParentId: id, oldIndex: a.get(c)!.index }] });
      }
    }
    for (const [id, n] of a) if (!b.has(id) && n.parentId && b.has(n.parentId)) out.push({ name: 'bookmarks.onRemoved', args: [id, { parentId: n.parentId, index: n.index, node: n }] });
  }
  return out;
}
