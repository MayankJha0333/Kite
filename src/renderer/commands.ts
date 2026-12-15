// Every user action in one place. Shortcuts, menus and the command bar all call these.

import * as ops from '@shared/ops';
import { hostOf, isNewTabUrl, looksLikeUrl, NEW_TAB_URL, normalizeInput, sourceUrlFor } from '@shared/url';
import { partitionForSpace, partitionForTab } from '@shared/profiles';
import { activeSpace } from '@shared/tree';
import { isBlankTab, locate } from '@shared/tree';
import type { ID } from '@shared/types';
import { act, actWithPatches, applyInverse, getS, getUi, markLoaded, setUi, toast, unload, useKite } from './store';
import { createFolder, deleteFolder, setAllFolders } from '@shared/folders';
import { createSpace, inClaudeSpace, nthSpace, stepSpace, switchSpace } from '@shared/spaces';
import { archiveItem, runAutoArchive } from '@shared/archive';
import * as split from '@shared/split';
import { createNote } from '@shared/notes';
import { onSpringSpace, onStageDrop } from './dnd';
import type { AppState } from '@shared/types';
import { surface } from './surfaces';
import { bridge, now } from './platform';
import { sleepAllBut } from '@shared/sleep';
import { updateSettings } from '@shared/settings';
import { addRoute, updateRoute } from '@shared/routing';
import { checkForUpdateNow, openUpdate } from './updateRuntime';

export type OpenWhere = 'current' | 'new' | 'background' | 'peek' | 'little' | 'split';

/** Open a URL (or search) somewhere. */
export function openUrl(input: string, where: OpenWhere = 'new', opts: { spaceId?: ID; sourceTabId?: string | null } = {}): ID | null {
  const s = getS();
  const url = /^kite:/i.test(input) ? input : normalizeInput(input, s.settings.searchEngine);
  if (!url) return null;
  if (where === 'little') {
    bridge.openLittle(url);
    return null;
  }
  if (where === 'split') {
    return openInSplit(url);
  }
  if (where === 'peek') {
    setUi({ peek: { url, sourceTabId: opts.sourceTabId ?? null } });
    return null;
  }
  if (where === 'current') {
    const tab = ops.activeTab(s);
    if (tab) {
      navigateTab(tab.id, url);
      return tab.id;
    }
  }
  const id = act((d) => ops.newTab(d, { url, now: now(), activate: where !== 'background', spaceId: opts.spaceId, openerId: opts.sourceTabId }));
  if (where !== 'background') markLoaded(id);
  return id;
}

/**
 * Warm the connection to what the user is about to open, while they are still typing:
 * the address they typed, or the suggestion they have highlighted. Debounced, so a
 * letter-by-letter address only reaches the network once it stops changing.
 */
let preconnectTimer: ReturnType<typeof setTimeout> | null = null;
export function preconnectSoon(target: string | null) {
  if (preconnectTimer) clearTimeout(preconnectTimer);
  if (!target) return;
  preconnectTimer = setTimeout(() => {
    preconnectTimer = null;
    const s = getS();
    const url = /^https?:\/\//i.test(target) ? target : looksLikeUrl(target) ? normalizeInput(target, s.settings.searchEngine) : null;
    if (!url || !/^https?:\/\//i.test(url)) return;
    bridge.preconnect(url, partitionForSpace(activeSpace(s)));
  }, 180);
}

/** Warm a tab's site when the pointer reaches it, if its page isn't loaded (asleep, or never opened this run). */
let warmTimer: ReturnType<typeof setTimeout> | null = null;
export function warmTab(id: ID) {
  // Only a pointer that rests on the row warms it, not one sweeping across the list.
  if (warmTimer) clearTimeout(warmTimer);
  warmTimer = setTimeout(() => {
    warmTimer = null;
    const s = getS();
    const it = s.items[id];
    if (it?.kind !== 'tab' || !/^https?:\/\//i.test(it.url) || getUi().loaded.includes(id)) return;
    bridge.preconnect(it.url, partitionForTab(s, id));
  }, 120);
}

/** A few seconds after launch: open connections to this Space's pinned and favourite sites, so the first click on each is quick. */
export function warmPinnedSites() {
  const s = getS();
  const sp = activeSpace(s);
  const ids: ID[] = [...sp.favorites];
  const walk = (list: ID[]) => {
    for (const id of list) {
      const it = s.items[id];
      if (it?.kind === 'folder') walk(it.children);
      else if (it?.kind === 'tab') ids.push(id);
    }
  };
  walk(sp.pinned);
  const seen = new Set<string>();
  for (const id of ids) {
    const it = s.items[id];
    if (it?.kind !== 'tab' || !/^https?:\/\//i.test(it.url)) continue;
    let origin = '';
    try {
      origin = new URL(it.url).origin;
    } catch {
      continue;
    }
    if (seen.has(origin)) continue;
    seen.add(origin);
    bridge.preconnect(it.url, partitionForTab(s, id));
    if (seen.size >= 8) break;
  }
}

/** Filled in by pipRuntime (kept separate to avoid an import loop). */
export const pipHooks = { toggle: async () => undefined as void, mute: () => undefined as void };

let boostHook: () => void = () => setUi({ panel: 'boosts' });
export function setBoostHook(fn: () => void) {
  boostHook = fn;
}

let closePeekHook: () => void = () => setUi({ peek: null });
export function setClosePeek(fn: () => void) {
  closePeekHook = fn;
}

/** Open a page next to the current one (makes or grows a split view). */
export function openInSplit(url: string): ID | null {
  const id = act((d) => split.openInSplit(d, url, now()));
  if (!id) {
    toast('A split view holds up to 4 pages');
    return null;
  }
  markLoaded(id);
  const it = getS().items[activeId() ?? ''];
  if (it?.kind === 'split') it.panes.forEach(markLoaded);
  return id;
}

/** Combine a sidebar tab with what's showing (drag onto the page, or menu). */
export function splitWithCmd(tabId: ID) {
  const r = act((d) => split.splitWith(d, tabId, now()));
  if (!r) return toast('Can’t add that tab to this Split View');
  const it = getS().items[r];
  if (it?.kind === 'split') it.panes.forEach(markLoaded);
}

onStageDrop((id) => {
  if (getS().items[id]?.kind === 'tab') splitWithCmd(id);
});

/** Point an existing tab at a new URL. */
export function navigateTab(id: ID, url: string) {
  const h = surface(id);
  if (h) h.load(url);
  else {
    const it = getS().items[id];
    // Leaving the new-tab page: the tab takes the site's name until the page reports its title.
    const fromStart = it?.kind === 'tab' && isNewTabUrl(it.url);
    act((d) => ops.updateTab(d, id, fromStart ? { url, title: hostOf(url) || url } : { url }, now()));
    markLoaded(id);
  }
}

/** Ask the start page on screen to put the cursor in its search box. */
export function focusStartPage() {
  window.dispatchEvent(new Event('kite:focus-start'));
}

export const newTabHooks = { page: (): string | null => null };

/**
 */
export function newTabPage(start = false) {
  const tab = ops.activeTab(getS());
  if (tab && isNewTabUrl(tab.url)) return focusStartPage();
  const url = (!start && newTabHooks.page()) || NEW_TAB_URL;
  act((d) => ops.newTab(d, { url, title: 'New Tab', now: now() }));
  setUi({ commandBar: null });
}

/** Open the home page's "add a Favorite" popover: on the page already showing, else on a new tab's. */
export function addFavoriteCmd() {
  const s = getS();
  const tab = ops.activeTab(s);
  if (tab ? !isNewTabUrl(tab.url) : ops.activeItemId(s)) newTabPage(true);
  setUi({ addingFavorite: true });
}

export function selectItem(id: ID, opts?: { keepSettings?: boolean }) {
  // Picking a tab (even the one already selected) leaves the Settings page —
  // but switching Space does not, so you can style each Space from Settings.
  const p = useKite.getState().ui.panel;
  if (!opts?.keepSettings && (p === 'settings' || p === 'shortcuts' || p === 'history' || p === 'downloads' || p === 'archive' || p === 'extensions')) setUi({ panel: null, panelArg: undefined });
  // The page being left is still drawn: picture it now, for when this tab is opened again.
  const leaving = activeId();
  if (leaving && leaving !== id) surface(leaving)?.snapshot();
  act((d) => ops.select(d, id, now()));
  const it = getS().items[id];
  if (it?.kind === 'tab') markLoaded(id);
  if (it?.kind === 'split') it.panes.forEach(markLoaded);
}

/** The "Closed …" toast on screen and the items it undoes: closing more while it shows grows it instead of stacking. */
let closedNow: { text: string; ids: ID[] } | null = null;
function closedToast(id: ID, title: string) {
  const showing = closedNow && getUi().toasts.some((t) => t.text === closedNow!.text && !t.leaving);
  const ids = showing ? [...closedNow!.ids, id] : [id];
  const text = ids.length === 1 ? `Closed “${title.slice(0, 40)}”` : `Closed ${ids.length} tabs`;
  if (showing) setUi((u) => ({ toasts: u.toasts.filter((t) => t.text !== closedNow!.text) }));
  closedNow = { text, ids };
  toast(text, 'Undo', () => {
    // Newest first, so the first one closed ends up selected.
    for (const x of [...ids].reverse()) reopen(x);
  });
}

/** Close an item and offer Undo for tabs that really go away. */
export function closeItemCmd(id: ID) {
  const s = getS();
  const it = s.items[id];
  if (!it) return;
  const loc = locate(s, id);
  const keepsPlace = it.kind === 'tab' && (loc?.list === 'pinned' || loc?.list === 'favorites');
  act((d) => ops.closeItem(d, id, now()));
  unload(id);
  if (it.kind === 'split') it.panes.forEach(unload);
  if (!keepsPlace) closedToast(id, ops.displayTitle(it));
  const next = ops.activeItemId(getS());
  if (next) selectItem(next);
}

/** Run a change and offer Undo. Undo reverses only what this change touched, so anything done since stays. */
export function undoable(label: string, fn: (d: AppState) => void) {
  const inverse = actWithPatches(fn);
  toast(label, 'Undo', () => {
    if (!applyInverse(inverse)) toast('Couldn’t undo that change');
  });
}

export function newFolderCmd(opts: { items?: ID[]; parentId?: ID | null } = {}) {
  const id = act((d) => createFolder(d, { now: now(), items: opts.items, parentId: opts.parentId ?? null }));
  setUi({ renaming: id });
  return id;
}

export function deleteFolderCmd(id: ID) {
  const it = getS().items[id];
  if (it?.kind !== 'folder') return;
  const n = it.children.length;
  undoable(n ? `Deleted “${it.title}” · ${n} item${n === 1 ? '' : 's'} moved to Archive` : `Deleted “${it.title}”`, (d) => void deleteFolder(d, id, now()));
}

/** After a Space change, make sure its selected page is loaded. */
function afterSpaceChange() {
  const id = activeId();
  if (id) selectItem(id, { keepSettings: true });
}

export function switchSpaceCmd(id: ID) {
  act((d) => switchSpace(d, id));
  afterSpaceChange();
}

// Holding a dragged tab over a Space switches to it, with its page.
onSpringSpace((id) => switchSpaceCmd(id));

/** Archive stale Today tabs now (also runs every minute). */
export function autoArchiveNow() {
  const n = act((d) => runAutoArchive(d, now()));
  if (n > 0) {
    setUi((u) => ({ loaded: u.loaded.filter((id) => getS().items[id]) }));
    toast(`Auto-archived ${n} tab${n === 1 ? '' : 's'}`, 'View', () => setUi({ panel: 'archive' }));
  }
  return n;
}

export function reopen(itemId?: ID) {
  const id = act((d) => ops.reopenClosed(d, now(), itemId));
  if (id) selectItem(id);
  else toast('Nothing to reopen');
}

export function activeId(): ID | null {
  return ops.activeItemId(getS());
}

function activeTabId(): ID | null {
  return ops.activeTab(getS())?.id ?? null;
}

/** Copy the current page as a Markdown link: [Title](https://…). */
export async function copyActiveMarkdown(id?: ID) {
  const t = id ? getS().items[id] : ops.activeTab(getS());
  if (!t || t.kind !== 'tab') return;
  const title = ops.displayTitle(t).replace(/([\[\]])/g, '\\$1');
  const url = t.url.replace(/\)/g, '%29');
  try {
    await navigator.clipboard.writeText(`[${title}](${url})`);
  } catch {
    /* clipboard may be unavailable in tests */
  }
  toast('Copied as Markdown link');
}

/** Arc's "Reset all tabs in this Space": every pinned tab back to its pinned page; pages you can't see unload. */
export function resetSpaceTabsCmd() {
  const spaceId = getS().activeSpaceId;
  const moved = act((d) => ops.resetSpaceTabs(d, spaceId));
  if (!moved.length) return toast('Every pinned tab is already on its pinned page');
  const seen = new Set(visibleTabs());
  for (const id of moved) {
    const t = getS().items[id];
    if (seen.has(id) && t?.kind === 'tab') surface(id)?.load(t.url);
    else unload(id);
  }
  toast(`${moved.length} tab${moved.length === 1 ? '' : 's'} back on ${moved.length === 1 ? 'its' : 'their'} pinned page`);
}

/** Arc's "Clear Cookies and Refresh" / "Clear Cache and Refresh" for the site you are on. */
export async function clearSiteAndRefresh(what: 'cookies' | 'cache') {
  const t = ops.activeTab(getS());
  const host = t ? hostOf(t.url) : '';
  if (!t || !host) return toast('Open a website first');
  await bridge.clearData(what === 'cookies' ? { cookies: true, storage: true, cache: false } : { cookies: false, storage: false, cache: true }, host);
  if (what === 'cache') surface(t.id)?.hardReload();
  else surface(t.id)?.reload();
  toast(what === 'cookies' ? `Cookies and site data for ${host} cleared` : 'Cache cleared');
}

/** Arc's Capture: the page as a picture, on the clipboard and in Downloads. */
export async function captureCmd(full: boolean) {
  const t = ops.activeTab(getS());
  if (!t || !/^https?:/i.test(t.url)) return toast('Open a website first');
  const r = await bridge.capturePage(surface(t.id)?.webContentsId() ?? -1, full);
  if (r.error !== undefined) return toast(r.error);
  toast(full ? 'Full page captured · copied, saved to Downloads' : 'Captured · copied, saved to Downloads', 'Show', () => bridge.revealCapture(r.value.path), 7000);
}

/** Tabs you can see right now (the active tab, or every page of a split). */
function visibleTabs(): ID[] {
  const id = activeId();
  const it = id ? getS().items[id] : null;
  return !it ? [] : it.kind === 'split' ? it.panes : it.kind === 'tab' ? [it.id] : [];
}

/** Unload a tab's page to free memory. It reloads when you open it again. */
export function sleepTab(id: ID) {
  const u = getUi();
  if (visibleTabs().includes(id) || u.playing[id] || u.pipped.includes(id)) return toast('This tab is in use, so it stays awake');
  unload(id);
  toast('Tab is asleep. It wakes when you open it');
}

/** Put every tab to sleep except what you are looking at and anything playing. */
export function sleepOtherTabs() {
  const u = getUi();
  const keep = new Set([...visibleTabs(), ...u.pipped, ...Object.keys(u.playing).filter((k) => u.playing[k])]);
  const n = u.loaded.filter((x) => !keep.has(x) && !inClaudeSpace(getS(), x)).length;
  const s = getS();
  setUi({ loaded: sleepAllBut(u.loaded, (x) => keep.has(x) || inClaudeSpace(s, x)) });
  toast(n ? `Put ${n} tab${n === 1 ? '' : 's'} to sleep` : 'No other tabs are awake');
}

/** Mute or unmute every tab that is playing sound. */
export function muteAll(mute: boolean) {
  const u = getUi();
  const ids = [...new Set([...u.loaded, ...Object.keys(u.playing)])];
  for (const id of ids) surface(id)?.setMuted(mute);
  const muted = { ...u.muted };
  for (const id of ids) muted[id] = mute;
  setUi({ muted });
  toast(mute ? 'All tabs muted' : 'All tabs unmuted');
}

/**
 * "Always open <site> in this Space": a link-routing rule for a tab's site, made in one
 * step from where the tab already lives. A rule the site already has is pointed here
 * instead of adding a second one that would never be reached.
 */
export function routeSiteToSpace(tabId?: ID) {
  const s = getS();
  const t = tabId ? s.items[tabId] : ops.activeTab(s);
  const host = t?.kind === 'tab' && /^https?:/i.test(t.url) ? hostOf(t.url) : '';
  if (!t || !host) return toast('Open a website first');
  const sp = s.spaces.find((x) => x.id === (locate(s, t.id)?.spaceId ?? s.activeSpaceId));
  if (!sp) return;
  const target = { type: 'space' as const, spaceId: sp.id };
  undoable(`Links to ${host} now open in ${sp.name}`, (d) => {
    const rule = d.routes.find((r) => r.matchType === 'host' && r.value.trim().toLowerCase().replace(/^www\./, '') === host);
    if (rule) updateRoute(d, rule.id, { target, enabled: true });
    else addRoute(d, { matchType: 'host', value: host, target });
  });
}

/** Ask now whether a newer Kite exists, and say what was found. */
export async function checkUpdatesCmd() {
  const { text, update } = await checkForUpdateNow();
  if (update && !update.inPlace) toast(text, 'Download Update', () => openUpdate(update), 12_000);
  else toast(text);
}

export async function copyActiveUrl() {
  const t = ops.activeTab(getS());
  if (!t) return;
  try {
    await navigator.clipboard.writeText(t.url);
  } catch {
    /* clipboard may be unavailable in tests */
  }
  toast('Copied link');
}

/** Actions reachable by name (keyboard shortcuts and the command bar use these ids). */
export const actions: Record<string, () => void> = {
  commandBar: () => setUi({ commandBar: { mode: 'new', initial: '' } }),
  editUrl: () => {
    const t = ops.activeTab(getS());
    // On the start page, the address bar is its own big box.
    if (t && isNewTabUrl(t.url)) return focusStartPage();
    setUi({ commandBar: { mode: t ? 'edit' : 'new', initial: t?.url ?? '' } });
  },
  newTabPage: () => newTabPage(),
  closeTab: () => {
    const ui = getUi();
    if (ui.peek) return closePeekHook();
    if (ui.commandBar) return setUi({ commandBar: null });
    const id = activeId();
    if (id) closeItemCmd(id);
  },
  reopenClosed: () => reopen(),
  togglePin: () => {
    const id = activeId();
    if (!id) return;
    const pinned = act((d) => (ops.togglePin(d, id) ? ops.isPinnedOrFavorite(d, id) : null));
    if (pinned !== null) toast(pinned ? 'Pinned' : 'Unpinned');
  },
  toggleSidebar: () => act((d) => void (d.settings.sidebarCollapsed = !d.settings.sidebarCollapsed)),
  copyUrl: () => void copyActiveUrl(),
  copyMarkdown: () => void copyActiveMarkdown(),
  sleepOthers: () => sleepOtherTabs(),
  muteAll: () => muteAll(true),
  unmuteAll: () => muteAll(false),
  reload: () => surface(activeTabId())?.reload(),
  hardReload: () => surface(activeTabId())?.hardReload(),
  stopLoading: () => surface(activeTabId())?.stop(),
  renameCurrent: () => {
    const id = activeId();
    const it = id ? getS().items[id] : null;
    if (it && it.kind !== 'split') setUi({ renaming: id });
  },
  resetToHome: () => {
    const t = ops.activeTab(getS());
    if (!t?.homeUrl) return toast('This tab has no pinned page to go back to');
    navigateTab(t.id, t.homeUrl);
  },
  resetSpaceTabs: () => resetSpaceTabsCmd(),
  togglePinnedSection: () => act((d) => ops.togglePinnedSection(d, d.activeSpaceId)),
  clearCookiesRefresh: () => void clearSiteAndRefresh('cookies'),
  clearCacheRefresh: () => void clearSiteAndRefresh('cache'),
  capture: () => void captureCmd(false),
  captureFull: () => void captureCmd(true),
  setDefaultBrowser: () => {
    void bridge.setDefaultBrowser().then((ok) => toast(ok ? 'Kite is now your default browser' : 'Your system didn’t let Kite become the default browser. You can set it in System Settings.'));
  },
  back: () => {
    const id = activeTabId();
    // A tab with no page to go back to returns to the tab whose link opened it, closing itself if it's an ordinary Today tab.
    const to = id && !getUi().nav[id]?.back ? ops.openerToReturnTo(getS(), id) : null;
    if (!id || !to) return surface(id)?.back();
    selectItem(to.openerId);
    if (to.close) closeItemCmd(id);
  },
  forward: () => surface(activeTabId())?.forward(),
  nextTab: () => {
    act((d) => ops.cycleTab(d, 1, now()));
    const id = activeId();
    if (id) selectItem(id);
  },
  prevTab: () => {
    act((d) => ops.cycleTab(d, -1, now()));
    const id = activeId();
    if (id) selectItem(id);
  },
  settings: () => setUi({ panel: 'settings', panelArg: undefined }),
  shortcutsPanel: () => setUi({ panel: 'shortcuts' }),
  newFolder: () => void newFolderCmd(),
  newSplit: () => {
    if (!activeId()) return setUi({ commandBar: { mode: 'new', initial: '' } });
    setUi({ commandBar: { mode: 'new', initial: '', target: 'split' } });
  },
  unsplit: () => {
    const id = activeId();
    if (id && getS().items[id]?.kind === 'split') act((d) => void ops.unsplit(d, id, now()));
  },
  flipSplit: () => {
    const it = getS().items[activeId() ?? ''];
    if (it?.kind !== 'split') return toast('Open a Split View first');
    act((d) => split.setOrientation(d, it.id, it.orientation === 'row' ? 'column' : 'row'));
  },
  duplicateTab: () => {
    const t = ops.activeTab(getS());
    const copy = t ? act((d) => ops.duplicateTab(d, t.id, now())) : null;
    if (copy) selectItem(copy);
  },
  newSpace: () => {
    const id = act((d) => createSpace(d, {}));
    setUi({ panel: 'space', panelArg: id });
  },
  addFavorite: () => {
    const t = ops.activeTab(getS());
    if (t && act((d) => ops.addFavorite(d, t.id))) toast('Added to Favorites');
  },
  removeFavorite: () => {
    const t = ops.activeTab(getS());
    toast(t && act((d) => ops.removeFavorite(d, t.id)) ? 'Removed from Favorites' : 'This tab is not in Favorites');
  },
  setHomeHere: () => {
    const t = ops.activeTab(getS());
    if (!t?.homeUrl) return toast('Pin this tab first');
    act((d) => ops.setHomeHere(d, t.id));
    toast('This page is now the pinned page');
  },
  routeSiteHere: () => routeSiteToSpace(),
  checkUpdates: () => void checkUpdatesCmd(),
  renameSpace: () => setUi({ renamingSpace: getS().activeSpaceId }),
  editSpace: () => setUi({ panel: 'space', panelArg: getS().activeSpaceId }),
  toggleStyle: () => {
    const next = getS().settings.uiStyle === 'halo' ? 'studio' : 'halo';
    act((d) => updateSettings(d, { uiStyle: next }));
    toast(next === 'halo' ? 'Style: Halo' : 'Style: Studio');
  },
  toggleTheme: () =>
    act((d) => {
      const sp = d.spaces.find((x) => x.id === d.activeSpaceId)!;
      const dark = sp.theme.mode === 'dark' || (sp.theme.mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      sp.theme.mode = dark ? 'light' : 'dark';
    }),
  archivePage: () => setUi({ panel: 'archive' }),
  historyPage: () => setUi({ panel: 'history' }),
  print: () => {
    const t = ops.activeTab(getS());
    if (!t || isNewTabUrl(t.url)) return toast('Nothing to print on this page');
    surface(t.id)?.print();
  },
  savePage: () => {
    const t = ops.activeTab(getS());
    const id = t ? surface(t.id)?.webContentsId() : null;
    if (!t || isNewTabUrl(t.url)) return toast('Nothing to save on this page');
    void bridge.savePage(id ?? -1).then((problem) => problem && toast(problem));
  },
  viewSource: () => {
    const t = ops.activeTab(getS());
    if (!t || !/^https?:/i.test(t.url)) return toast('Only web pages have source to show');
    act((d) => ops.newTab(d, { url: sourceUrlFor(t.url), title: `Source of ${hostOf(t.url) || t.url}`, now: now() }));
  },
  clearToday: () => {
    const sp = getS().activeSpaceId;
    // The blank New Tab is not a page: it is not counted and stays where it is.
    const ids = (getS().spaces.find((x) => x.id === sp)?.today ?? []).filter((id) => !isBlankTab(getS().items[id]));
    const n = ids.length;
    if (!n) return;
    const loaded = getUi().loaded;
    undoable(`Archived ${n} tab${n === 1 ? '' : 's'}`, (d) => ids.forEach((id) => archiveItem(d, id, now(), 'cleared')));
    setUi({ loaded: loaded.filter((id) => getS().items[id]) });
  },
  runAutoArchive: () => autoArchiveNow(),
  closePeek: () => closePeekHook(),
  littleWindow: () => bridge.openLittle('kite://new'),
  boostEditor: () => boostHook(),
  popOutVideo: () => void pipHooks.toggle(),
  toggleMute: () => pipHooks.mute(),
  newNote: () => void act((d) => createNote(d, { now: now() })),
  boostsPanel: () => setUi({ panel: 'boosts' }),
  routingPanel: () => setUi({ panel: 'routing' }),
  importArc: () => setUi({ panel: 'import' }),
  importBrowser: () => setUi({ panel: 'import-browser' }),
  welcome: () => setUi({ panel: 'welcome' }),
  customize: () => setUi({ panel: 'customize' }),
  claudeSetup: () => setUi({ panel: 'settings', panelArg: 'claude' }),
  downloadsPanel: () => setUi({ panel: 'downloads' }),
  extensionsPanel: () => setUi({ panel: 'extensions' }),
  privacyPanel: () => setUi({ panel: 'settings', panelArg: 'privacy' }),
  siteInfo: () => setUi((u) => ({ siteInfo: !u.siteInfo })),
  toggleShields: () => {
    const on = act((d) => {
      d.settings.shields = { ...d.settings.shields, enabled: !d.settings.shields.enabled };
      return d.settings.shields.enabled;
    });
    surface(activeTabId())?.reload();
    toast(on ? 'Shields are on' : 'Shields are off everywhere');
  },
  nextSpace: () => {
    act((d) => stepSpace(d, 1));
    afterSpaceChange();
  },
  prevSpace: () => {
    act((d) => stepSpace(d, -1));
    afterSpaceChange();
  },
  collapseFolders: () => act((d) => setAllFolders(d, d.activeSpaceId, true)),
  expandFolders: () => act((d) => setAllFolders(d, d.activeSpaceId, false)),
  // A Peek would cover the bar, which sits in the page card behind it: close it first.
  findInPage: () => setUi({ peek: null, findOpen: true, findResult: null }),
  zoomIn: () => surface(activeTabId())?.zoom(1),
  zoomOut: () => surface(activeTabId())?.zoom(-1),
  zoomReset: () => surface(activeTabId())?.zoom('reset'),
};

export function runAction(name: string) {
  const fn = actions[name];
  if (fn) fn();
}

for (let n = 1; n <= 9; n++) {
  actions[`space${n}`] = () => {
    act((d) => nthSpace(d, n));
    afterSpaceChange();
  };
  actions[`tab${n}`] = () => {
    act((d) => ops.selectNth(d, n, now()));
    const id = activeId();
    if (id) selectItem(id);
  };
}
