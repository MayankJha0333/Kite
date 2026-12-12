// Every change to Kite's state is one of these functions.
// They mutate an immer draft, so they're easy to unit-test with produce().

import { newId } from './ids';
import type { AppState, ID, Item, ListName, TabItem } from './types';
import { attach, detach, flatAll, getSpace, isBlankTab, flatVisible, listAt, locate, ownerSplit, purge } from './tree';
import { hostOf, tidyTitle } from './url';

const MAX_CLOSED = 30;
const MAX_HISTORY = 5000;

export interface NewTabOpts {
  url: string;
  title?: string;
  spaceId?: ID;
  activate?: boolean;
  now: number;
  list?: ListName;
  parentId?: ID | null;
  index?: number;
  /** The tab whose link opened this one. Anything that isn't a tab (a Peek, a closed tab) is ignored. */
  openerId?: ID | null;
}

/** Open a new tab. By default it goes to the top of Today in the active Space. */
export function newTab(s: AppState, o: NewTabOpts): ID {
  const id = newId('tab');
  const tab: TabItem = {
    id,
    kind: 'tab',
    url: o.url,
    title: o.title ?? (hostOf(o.url) || o.url),
    createdAt: o.now,
    lastActiveAt: o.now,
  };
  s.items[id] = tab;
  const spaceId = o.spaceId ?? s.activeSpaceId;
  recordVisit(s, o.url, tab.title, o.now, spaceId);
  const list = o.list ?? 'today';
  if (list !== 'today') tab.homeUrl = o.url;
  if (o.openerId && s.items[o.openerId]?.kind === 'tab') tab.openerId = o.openerId;
  attach(s, id, { list, spaceId, parentId: o.parentId ?? null, index: o.index ?? 0 });
  if (o.activate !== false) {
    if (spaceId !== s.activeSpaceId) s.activeSpaceId = spaceId;
    select(s, id, o.now);
  }
  return id;
}

/** Make an item the selected one in the current Space. */
export function select(s: AppState, id: ID | null, now: number): void {
  if (id === null) {
    s.activeBySpace[s.activeSpaceId] = null;
    return;
  }
  const split = s.items[id] ? ownerSplit(s, id) : null;
  const target = split ? split.id : id;
  const it = s.items[target];
  if (!it) return;
  if (split) split.focused = Math.max(0, split.panes.indexOf(id));
  const loc = locate(s, target);
  if (loc && loc.spaceId !== s.activeSpaceId) s.activeSpaceId = loc.spaceId;
  s.activeBySpace[s.activeSpaceId] = target;
  touch(s, target, now);
  // Opening a collapsed folder's child reveals it.
  if (loc?.parentId) {
    let p: ID | null = loc.parentId;
    while (p) {
      const f = s.items[p];
      if (f?.kind === 'folder') f.collapsed = false;
      p = locate(s, p)?.parentId ?? null;
    }
  }
}

export function touch(s: AppState, id: ID, now: number): void {
  const it = s.items[id];
  if (!it) return;
  if (it.kind === 'tab' || it.kind === 'note' || it.kind === 'split') it.lastActiveAt = now;
  if (it.kind === 'split') it.panes.forEach((p) => touch(s, p, now));
}

export function activeItemId(s: AppState): ID | null {
  const id = s.activeBySpace[s.activeSpaceId] ?? null;
  return id && s.items[id] ? id : null;
}

/** The tab that currently has focus (inside a split, the focused pane). */
export function activeTab(s: AppState): TabItem | null {
  const id = activeItemId(s);
  if (!id) return null;
  const it = s.items[id];
  if (it.kind === 'tab') return it;
  if (it.kind === 'split') {
    const t = s.items[it.panes[it.focused] ?? it.panes[0]];
    return t?.kind === 'tab' ? t : null;
  }
  return null;
}

/**
 * Where Back goes when a tab's page has nothing to go back to: the tab whose link opened it, while
 * that tab is still in the sidebar. `close` says whether to close this tab on the way, which only an
 * ordinary Today tab is; one the user has since pinned, made a Favorite or put in a split stays.
 */
export function openerToReturnTo(s: AppState, id: ID): { openerId: ID; close: boolean } | null {
  const t = s.items[id];
  if (t?.kind !== 'tab' || !t.openerId || t.openerId === id) return null;
  const opener = s.items[t.openerId];
  if (opener?.kind !== 'tab' || !locate(s, ownerSplit(s, opener.id)?.id ?? opener.id)) return null;
  return { openerId: opener.id, close: !ownerSplit(s, id) && locate(s, id)?.list === 'today' };
}

/** Page reported a new URL/title/icon. */
export function updateTab(s: AppState, id: ID, patch: Partial<Pick<TabItem, 'url' | 'title' | 'favicon' | 'extension'>>, now: number): void {
  const t = s.items[id];
  if (!t || t.kind !== 'tab') return;
  const urlChanged = patch.url !== undefined && patch.url !== t.url;
  if (urlChanged) {
    if (patch.favicon === undefined && hostOf(patch.url!) !== hostOf(t.url)) t.favicon = undefined;
    t.url = patch.url!;
  }
  // The Space the tab is in (none for a Little window): its history is the one this visit goes to.
  const spaceId = patch.title !== undefined || urlChanged ? locate(s, id)?.spaceId : undefined;
  if (patch.title !== undefined && patch.title.trim()) {
    t.title = patch.title;
    const h = s.history.find((x) => x.url === t.url && x.spaceId === spaceId);
    if (h) h.title = patch.title;
  }
  if (patch.favicon !== undefined) t.favicon = patch.favicon || undefined;
  if (patch.extension) t.extension = patch.extension;
  if (urlChanged) recordVisit(s, t.url, patch.title ?? t.title, now, spaceId);
  if (patch.favicon) rememberFavicon(s, t.url, patch.favicon);
}

/** Icons found for sites (not reported by a page), by host: give each to every tab and history entry of that site that has none. One pass over the state, however many icons arrive. */
export function rememberSiteIcons(s: AppState, byHost: Map<string, string>): void {
  if (!byHost.size) return;
  for (const it of Object.values(s.items)) {
    if (it.kind !== 'tab' || it.favicon) continue;
    const icon = byHost.get(hostOf(it.url) ?? '');
    if (icon) it.favicon = icon;
  }
  for (const h of s.history) {
    if (h.favicon) continue;
    const icon = byHost.get(hostOf(h.url) ?? '');
    if (icon) h.favicon = icon;
  }
}

/** An icon found for one site. */
export function rememberSiteIcon(s: AppState, url: string, favicon: string): void {
  const host = hostOf(url);
  if (host) rememberSiteIcons(s, new Map([[host, favicon]]));
}

/** Keep a site's icon on its history entries (the page's own, or the site's for entries that have none). */
export function rememberFavicon(s: AppState, url: string, favicon: string): void {
  const host = hostOf(url);
  if (!host) return;
  for (const h of s.history) {
    if (h.url === url) h.favicon = favicon;
    else if (!h.favicon && hostOf(h.url) === host) h.favicon = favicon;
  }
}

/** A visit to a page, in a Space's own history (with no Space, in the history every Space sees). */
export function recordVisit(s: AppState, url: string, title: string, now: number, spaceId?: ID): void {
  if (!/^https?:/i.test(url)) return;
  const h = s.history.find((x) => x.url === url && x.spaceId === spaceId);
  if (h) {
    h.visits += 1;
    h.lastVisitAt = now;
    if (title) h.title = title;
  } else {
    // A new entry starts with the icon already known for its site.
    const host = hostOf(url);
    const known = host ? s.history.find((x) => x.favicon && hostOf(x.url) === host)?.favicon : undefined;
    s.history.unshift({ url, title, visits: 1, lastVisitAt: now, ...(known ? { favicon: known } : {}), ...(spaceId ? { spaceId } : {}) });
    if (s.history.length > MAX_HISTORY) s.history.length = MAX_HISTORY;
  }
}

export function renameItem(s: AppState, id: ID, title: string): void {
  const it = s.items[id];
  if (!it) return;
  const t = title.trim();
  if (it.kind === 'tab') it.customTitle = t || undefined;
  else if (it.kind === 'folder' || it.kind === 'note') it.title = t || it.title;
}

export function displayTitle(it: Item): string {
  if (it.kind === 'tab') return it.customTitle || it.title || it.url;
  if (it.kind === 'split') return 'Split view';
  return it.title;
}

/** Pick what to select after an item disappears: next sibling, else previous, else nothing. */
function neighborAfterRemoval(s: AppState, spaceId: ID, removedId: ID): ID | null {
  // What you can see first; if the closed tab sat inside a closed folder, its neighbours there.
  for (const order of [flatVisible(s, spaceId, false), flatAll(s, spaceId)]) {
    const i = order.indexOf(removedId);
    if (i >= 0) return order[i + 1] ?? order[i - 1] ?? null;
  }
  return null;
}

/**
 * Close an item.
 * - Today tabs/notes/splits are removed (and can be reopened).
 * - Pinned and Favorite tabs stay in the sidebar but reset to their home URL.
 */
export function closeItem(s: AppState, id: ID, now: number): void {
  const it = s.items[id];
  if (!it) return;
  const split = ownerSplit(s, id);
  if (split) {
    removeFromSplit(s, split.id, id, now);
    return;
  }
  const loc = locate(s, id);
  if (!loc) return;
  const spaceId = loc.spaceId;
  const wasActive = s.activeBySpace[spaceId] === id;

  if (it.kind === 'tab' && (loc.list === 'pinned' || loc.list === 'favorites')) {
    if (it.homeUrl) it.url = it.homeUrl;
    if (wasActive) {
      const next = loc.list === 'favorites' ? null : neighborAfterRemoval(s, spaceId, id);
      s.activeBySpace[spaceId] = next;
    }
    return;
  }
  if (it.kind === 'folder') return; // folders are deleted, not closed

  const next = wasActive ? neighborAfterRemoval(s, spaceId, id) : undefined;
  detach(s, id);
  s.closed.unshift({ item: JSON.parse(JSON.stringify(it)), spaceId, list: loc.list, parentId: loc.parentId ?? undefined, index: loc.index });
  // keep split pane tabs with the split record
  if (it.kind === 'split') {
    const panes = it.panes.map((p) => s.items[p]).filter(Boolean);
    (s.closed[0] as { panes?: Item[] }).panes = JSON.parse(JSON.stringify(panes));
  }
  if (s.closed.length > MAX_CLOSED) s.closed.length = MAX_CLOSED;
  purge(s, id);
  if (wasActive) s.activeBySpace[spaceId] = next ?? null;
}

/** Bring back the most recently closed item, or the one with `itemId`. Returns its id. */
export function reopenClosed(s: AppState, now: number, itemId?: ID): ID | null {
  const at = itemId === undefined ? 0 : s.closed.findIndex((r) => r.item.id === itemId);
  if (at < 0) return null;
  const rec = s.closed.splice(at, 1)[0] as (AppState['closed'][number] & { panes?: Item[] }) | undefined;
  if (!rec) return null;
  const it = rec.item;
  s.items[it.id] = it;
  for (const p of rec.panes ?? []) s.items[p.id] = p;
  const spaceOk = s.spaces.some((x) => x.id === rec.spaceId);
  const spaceId = spaceOk ? rec.spaceId : s.activeSpaceId;
  const parentOk = rec.parentId && s.items[rec.parentId]?.kind === 'folder';
  try {
    attach(s, it.id, { list: rec.list, spaceId, parentId: parentOk ? rec.parentId! : null, index: rec.index });
  } catch {
    attach(s, it.id, { list: 'today', spaceId, parentId: null, index: 0 });
  }
  s.activeSpaceId = spaceId;
  select(s, it.id, now);
  return it.id;
}

/** Go back to a pinned/favorite tab's home URL. */
export function resetToHome(s: AppState, id: ID): void {
  const t = s.items[id];
  if (t?.kind === 'tab' && t.homeUrl) t.url = t.homeUrl;
}

/** Arc's "Reset all tabs in this Space": every pinned tab (in folders too) back to its pinned page. Returns the tabs that moved. */
export function resetSpaceTabs(s: AppState, spaceId: ID): ID[] {
  const sp = s.spaces.find((x) => x.id === spaceId);
  if (!sp) return [];
  const moved: ID[] = [];
  const walk = (ids: ID[]) => {
    for (const id of ids) {
      const it = s.items[id];
      if (!it) continue;
      if (it.kind === 'folder') walk(it.children);
      else if (it.kind === 'tab' && it.homeUrl && it.url !== it.homeUrl) {
        it.url = it.homeUrl;
        moved.push(id);
      }
    }
  };
  walk(sp.pinned);
  return moved;
}

/** Arc's "Collapse / Expand Pinned Section". */
export function togglePinnedSection(s: AppState, spaceId: ID, collapsed?: boolean): void {
  const sp = s.spaces.find((x) => x.id === spaceId);
  if (sp) sp.pinnedCollapsed = (collapsed ?? !sp.pinnedCollapsed) || undefined;
}

/** The top-level pinned entry that holds an item (the item itself, or the folder it sits in). */
export function pinnedRootOf(s: AppState, spaceId: ID, id: ID): ID | null {
  const sp = s.spaces.find((x) => x.id === spaceId);
  if (!sp) return null;
  const holds = (root: ID): boolean => {
    if (root === id) return true;
    const it = s.items[root];
    if (it?.kind === 'split') return it.panes.includes(id);
    if (it?.kind === 'folder') return it.children.some(holds);
    return false;
  };
  return sp.pinned.find(holds) ?? null;
}

/** Duplicate a tab into Today. */
export function duplicateTab(s: AppState, id: ID, now: number): ID | null {
  const t = s.items[id];
  if (!t || t.kind !== 'tab') return null;
  return newTab(s, { url: t.url, title: t.title, now });
}

/** Move selection up/down the visible order (ctrl+tab). */
export function cycleTab(s: AppState, dir: 1 | -1, now: number): void {
  const order = flatVisible(s, s.activeSpaceId, true);
  if (order.length === 0) return;
  const cur = activeItemId(s);
  const i = cur ? order.indexOf(cur) : -1;
  const next = order[(i + dir + order.length) % order.length];
  select(s, next, now);
}

/** ⌘1…⌘9: 9 always means the last one. */
export function selectNth(s: AppState, n: number, now: number): void {
  const order = flatVisible(s, s.activeSpaceId, true);
  const id = n >= 9 ? order[order.length - 1] : order[n - 1];
  if (id) select(s, id, now);
}

/** Remove a pane from a split view; with one pane left the split turns back into a normal tab. */
export function removeFromSplit(s: AppState, splitId: ID, tabId: ID, now: number): void {
  const sp = s.items[splitId];
  if (!sp || sp.kind !== 'split') return;
  const i = sp.panes.indexOf(tabId);
  if (i < 0) return;
  sp.panes.splice(i, 1);
  const removed = sp.sizes.splice(i, 1)[0] ?? 0;
  const total = sp.sizes.reduce((a, b) => a + b, 0) || 1;
  sp.sizes = sp.sizes.map((x) => x + (removed * x) / total);
  delete s.items[tabId];
  sp.focused = Math.min(sp.focused, sp.panes.length - 1);
  if (sp.panes.length === 1) unsplit(s, splitId, now);
}

/** Turn a split back into separate tabs placed where the split was. */
export function unsplit(s: AppState, splitId: ID, now: number): ID[] {
  const sp = s.items[splitId];
  if (!sp || sp.kind !== 'split') return [];
  const loc = locate(s, splitId);
  const panes = [...sp.panes];
  const wasActive = s.activeBySpace[s.activeSpaceId] === splitId;
  const focusedTab = panes[sp.focused] ?? panes[0];
  if (loc) {
    const arr = listAt(s, loc.list, loc.spaceId, loc.parentId);
    arr.splice(loc.index, 1, ...panes);
  }
  delete s.items[splitId];
  if (wasActive && focusedTab) select(s, focusedTab, now);
  return panes;
}

export function ensureActiveSpaceValid(s: AppState): void {
  if (!s.spaces.some((x) => x.id === s.activeSpaceId)) s.activeSpaceId = s.spaces[0].id;
  for (const sp of s.spaces) if (!(sp.id in s.activeBySpace)) s.activeBySpace[sp.id] = null;
}

export function toggleFolder(s: AppState, id: ID, collapsed?: boolean): void {
  const f = s.items[id];
  if (f?.kind === 'folder') f.collapsed = collapsed ?? !f.collapsed;
}

// ---- Pinned + Favorites -------------------------------------------------------

/** Pin an item: it moves to the bottom of Pinned and remembers its current page. */
export function pinItem(s: AppState, id: ID, tidy = s.settings.tidyTitles): boolean {
  const it = s.items[id];
  if (!it || it.kind === 'folder' || isBlankTab(it)) return false;
  const loc = locate(s, id);
  if (!loc || loc.list === 'pinned') return false;
  detach(s, id);
  const sp = s.spaces.find((x) => x.id === loc.spaceId)!;
  sp.pinned.push(id);
  if (it.kind === 'tab') {
    it.homeUrl = it.url;
    if (tidy && !it.customTitle) {
      const t = tidyTitle(it.title, it.url);
      if (t && t !== it.title) it.customTitle = t;
    }
  }
  return true;
}

/** Unpin: back to the top of Today. The tab forgets its home page. */
export function unpinItem(s: AppState, id: ID): boolean {
  const it = s.items[id];
  if (!it || it.kind === 'folder') return false;
  const loc = locate(s, id);
  if (!loc || loc.list === 'today') return false;
  detach(s, id);
  attach(s, id, { list: 'today', spaceId: loc.spaceId, parentId: null, index: 0 });
  if (it.kind === 'tab') it.homeUrl = undefined;
  return true;
}

export function togglePin(s: AppState, id: ID): boolean {
  const loc = locate(s, id);
  if (!loc) return false;
  return loc.list === 'today' ? pinItem(s, id) : unpinItem(s, id);
}

/** Favorites are tabs only; a tab becomes a Favorite of the Space it is in. */
export function addFavorite(s: AppState, id: ID, index?: number): boolean {
  const it = s.items[id];
  if (!it || it.kind !== 'tab' || isBlankTab(it)) return false;
  const loc = locate(s, id);
  if (!loc || loc.list === 'favorites') return false;
  detach(s, id);
  attach(s, id, { list: 'favorites', spaceId: loc.spaceId, parentId: null, index: index ?? getSpace(s, loc.spaceId).favorites.length });
  it.homeUrl = it.url;
  return true;
}

/** Take a tab out of Favorites; it lands in Pinned or Today of the Space it was a Favorite of. */
export function removeFavorite(s: AppState, id: ID, to: 'today' | 'pinned' = 'today'): boolean {
  const it = s.items[id];
  const loc = locate(s, id);
  if (!it || it.kind !== 'tab' || loc?.list !== 'favorites') return false;
  detach(s, id);
  const sp = getSpace(s, loc.spaceId);
  if (to === 'pinned') sp.pinned.push(id);
  else {
    sp.today.unshift(id);
    it.homeUrl = undefined;
  }
  return true;
}

/** Make the page a pinned/favorite tab is showing its new home. */
export function setHomeHere(s: AppState, id: ID): void {
  const t = s.items[id];
  if (t?.kind === 'tab' && t.homeUrl) t.homeUrl = t.url;
}

export function isPinnedOrFavorite(s: AppState, id: ID): boolean {
  const loc = locate(s, id);
  return !!loc && loc.list !== 'today';
}
