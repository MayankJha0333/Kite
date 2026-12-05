// What the screens that deal with extensions share: the installed list, and the install flow (ask, review, confirm).

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as ops from '@shared/ops';
import { locate } from '@shared/tree';
import type { ID, TabItem } from '@shared/types';
import { extensionUrlOwner, type ExtensionInfo, type ExtensionPreview } from '@shared/extensions';
import type { ExtensionAction, Result } from '@shared/ipc';
import { bridge, now } from './platform';
import { act, getS, markLoaded, setUi, toast, unload } from './store';
import { selectItem } from './commands';
import { surface } from './surfaces';

/** The installed extensions, kept current; null until the first answer. */
export function useExtensions(): ExtensionInfo[] | null {
  const [list, setList] = useState<ExtensionInfo[] | null>(null);
  useEffect(() => {
    void bridge.extensions().then(setList);
    return bridge.onExtensions(setList);
  }, []);
  return list;
}

/** What each extension's toolbar button shows for the tab on screen (badge, title, icon, side panel), by extension id; kept current. */
let actions: ReadonlyMap<string, ExtensionAction> = new Map();
const actionWatchers = new Set<() => void>();
let actionsStarted = false;
function startActions() {
  if (actionsStarted) return;
  actionsStarted = true;
  const take = (list: ExtensionAction[]) => {
    actions = new Map(list.map((a) => [a.extensionId, a]));
    actionWatchers.forEach((w) => w());
  };
  void bridge.extensionActions().then(take);
  bridge.onExtensionActions(take);
}
export function useExtensionActions(): ReadonlyMap<string, ExtensionAction> {
  return useSyncExternalStore(
    (notify) => {
      startActions();
      actionWatchers.add(notify);
      return () => void actionWatchers.delete(notify);
    },
    () => actions,
  );
}

/** Nothing is installed until the review is agreed to: `offer` fetches one, `install` confirms it. */
export function useExtensionInstall(onInstalled?: () => void) {
  const [preview, setPreview] = useState<ExtensionPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const last = useRef<(() => Promise<Result<ExtensionPreview | null>>) | null>(null);
  /** Told how the ask ended: '' installed, 'user_cancelled', or the error. For the store page's own button. */
  const settle = useRef<((outcome: string) => void) | null>(null);
  const finish = (outcome: string) => {
    const f = settle.current;
    settle.current = null;
    f?.(outcome);
  };

  const offer = async (get: () => Promise<Result<ExtensionPreview | null>>, onSettled?: (outcome: string) => void) => {
    last.current = get;
    settle.current = onSettled ?? null;
    setBusy(true);
    setError('');
    const r = await get().catch((e: Error) => ({ error: e.message }) as Result<ExtensionPreview | null>);
    setBusy(false);
    if (r.error) {
      setError(r.error);
      return finish(r.error);
    }
    if (r.value) setPreview(r.value);
    else finish('user_cancelled');
  };
  const cancel = () => {
    if (preview) bridge.extensionCancel(preview.token);
    setPreview(null);
    finish('user_cancelled');
  };
  const install = async () => {
    if (!preview) return;
    setBusy(true);
    const r = await bridge.extensionConfirm(preview.token);
    setBusy(false);
    setPreview(null);
    if (r.error) {
      setError(r.error);
      return finish(r.error);
    }
    onInstalled?.();
    toast(`“${preview.name}” installed`);
    finish('');
  };
  /** Ask again the way the last ask was made (a failed install starts over from a fresh review). */
  const retry = () => last.current && void offer(last.current);
  return { preview, error, busy, offer, cancel, install, retry, clearError: () => setError('') };
}

/** The same page of the same extension, ignoring what follows ? or #. */
const pageKey = (url: string) => url.replace(/[?#].*$/, '');

/** What the app knows of the pages extensions show as tabs; one subscription feeds every screen. */
interface PageIndex {
  /** Popup pages (no query or hash) of the extensions that are on. */
  popups: ReadonlySet<string>;
  /** Who owns an address, by the id the engine puts in the extension's addresses. */
  byEngineId: ReadonlyMap<string, { id: string; name: string; icon?: string; storeId?: string }>;
  /** Every installed extension, as last told; null until the first answer. */
  installed: ExtensionInfo[] | null;
  /** Start-up loading is over: an extension page without an owner now means its extension is off or gone. */
  ready: boolean;
}

let index: PageIndex = { popups: new Set(), byEngineId: new Map(), installed: null, ready: false };
let ready = false;
let round = 0;
let started = false;
const watchers = new Set<() => void>();

async function refreshIndex(list: ExtensionInfo[]) {
  const mine = ++round;
  const popups = new Set<string>();
  const byEngineId = new Map<string, { id: string; name: string; icon?: string; storeId?: string }>();
  await Promise.all(
    list
      .filter((x) => x.enabled && (x.hasPopup || x.hasOptions))
      .map(async (x) => {
        const [popup, options] = await Promise.all([x.hasPopup ? bridge.extensionPageUrl(x.id, 'popup') : null, x.hasOptions ? bridge.extensionPageUrl(x.id, 'options') : null]);
        if (popup) popups.add(pageKey(popup));
        for (const url of [popup, options]) {
          const eid = url && extensionUrlOwner(url);
          if (eid) byEngineId.set(eid, { id: x.id, name: x.name, icon: x.icon, storeId: x.storeId });
        }
      }),
  );
  if (mine !== round) return;
  index = { popups, byEngineId, installed: list, ready };
  watchers.forEach((w) => w());
}

/** Popups are transient, as in Chrome: one restored from the last session has nothing to show, so it goes. Quietly: no undo, no reopening it. */
function closeRestoredPopups(restored: ReadonlySet<ID>) {
  const gone = [...restored].filter((id) => {
    const it = getS().items[id];
    return it?.kind === 'tab' && (index.popups.has(pageKey(it.url)) || (!!it.extension?.popup && !!extensionUrlOwner(it.url)));
  });
  if (!gone.length) return;
  const was = ops.activeItemId(getS());
  act((d) => {
    for (const id of gone) {
      ops.closeItem(d, id, now());
      d.closed = d.closed.filter((c) => c.item.id !== id);
    }
  });
  gone.forEach(unload);
  const next = ops.activeItemId(getS());
  if (next && was && gone.includes(was)) selectItem(next);
}

let latest: ExtensionInfo[] = [];
function startIndex() {
  if (started) return;
  started = true;
  const take = (list: ExtensionInfo[]) => {
    latest = list;
    void refreshIndex(list);
  };
  // Only what was restored: a popup you open yourself while this is still loading stays.
  const restored = new Set(Object.values(getS().items).filter((it) => it.kind === 'tab' && extensionUrlOwner(it.url)).map((it) => it.id));
  const first = bridge.extensions().then(take);
  bridge.onExtensions(take);
  void first
    .then(() => bridge.extensionsReady())
    .then(async () => {
      ready = true;
      await refreshIndex(latest);
      closeRestoredPopups(restored);
    });
}

/** The extension pages the app knows about, kept current. */
export function useExtensionPages(): PageIndex {
  return useSyncExternalStore(
    (notify) => {
      startIndex();
      watchers.add(notify);
      return () => void watchers.delete(notify);
    },
    () => index,
  );
}

/** For an extension page: which extension owns it. Null for anything else. */
export function extensionPageOf(pages: PageIndex, url: string | undefined | null, remembered?: TabItem['extension']) {
  const eid = url ? extensionUrlOwner(url) : '';
  if (!eid || !url) return null;
  const who = pages.byEngineId.get(eid);
  return { engineId: eid, known: !!who, who, name: who?.name ?? remembered?.name, icon: who?.icon ?? remembered?.icon };
}

/** The extension a tab shows a page of when it is not running: still starting, turned off, removed, or failed. Null while it runs, or for any other tab. */
export function stoppedExtensionOf(pages: PageIndex, tab: TabItem) {
  const ext = extensionPageOf(pages, tab.url, tab.extension);
  if (!ext || ext.known) return null;
  if (!pages.ready || !pages.installed) return { state: 'starting' as const, name: ext.name ?? tab.title };
  const r = tab.extension;
  // A tab saved before tabs remembered their extension: its title is the extension's name.
  const found = pages.installed.find((x) => (r ? x.id === r.id : x.name === tab.title));
  const name = found?.name ?? r?.name ?? tab.title;
  if (!found) return { state: 'removed' as const, name, icon: r?.icon, storeId: r?.storeId };
  const base = { name, icon: found.icon, id: found.id };
  if (!found.enabled) return { ...base, state: 'off' as const };
  return found.error ? { ...base, state: 'failed' as const, error: found.error } : { ...base, state: 'starting' as const };
}

/** An extension's options page, as a tab: right after the current one, with the extension's name and icon. If that page is already open, that tab is shown and reloaded. Without an address for it (the extension isn't running) the old small window is used. */
export async function openExtensionPage(x: ExtensionInfo, which: 'options') {
  const url = await bridge.extensionPageUrl(x.id, which);
  if (!url) return void bridge.extensionOpen(x.id, which);
  setUi({ panel: null, panelArg: undefined });
  const s = getS();
  const open = Object.values(s.items).find((it) => it.kind === 'tab' && pageKey(it.url) === pageKey(url));
  if (open) {
    act((d) => ops.select(d, open.id, now()));
    markLoaded(open.id);
    // Opened again: it starts fresh.
    return surface(open.id)?.reload();
  }
  const at = ops.activeItemId(s);
  const loc = at ? locate(s, at) : null;
  const beside = loc && loc.list === 'today' ? { list: 'today' as const, spaceId: loc.spaceId ?? undefined, parentId: loc.parentId, index: loc.index + 1 } : {};
  const id = act((d) => {
    const tab = ops.newTab(d, { url, title: x.name, now: now(), ...beside });
    ops.updateTab(d, tab, { favicon: x.icon, extension: { id: x.id, name: x.name, icon: x.icon, storeId: x.storeId } }, now());
    return tab;
  });
  markLoaded(id);
}


/**
 * An extension's popup as a bubble under `from` (the clicked button; its box in the window's
 * coordinates, which is what the CSS pixels of Kite's own UI are: text size scales through a CSS
 * variable, not a page zoom). Clicking the same button again closes it.
 */
export function showExtensionPopup(x: ExtensionInfo, from: Element) {
  const r = from.getBoundingClientRect();
  void bridge.extensionPopup(x.id, { x: r.x, y: r.y, w: r.width, h: r.height });
}

/** An extension's side panel, docked beside the page; closes the one that was open. */
export function openSidePanel(extensionId: string, url: string) {
  setUi({ sidePanel: { extensionId, url } });
}

/** What an extension's toolbar button does: its pop-up, its side panel or chrome.action.onClicked (the engine decides); else its options page, else the Extensions page. */
export async function clickExtension(x: ExtensionInfo, from: Element | null) {
  if (from) {
    const r = from.getBoundingClientRect();
    const result = await bridge.extensionClick(x.id, { x: r.x, y: r.y, w: r.width, h: r.height });
    if (result !== 'none') return;
  }
  if (x.hasPopup && from) showExtensionPopup(x, from);
  else if (x.hasOptions) void openExtensionPage(x, 'options');
  else setUi({ panel: 'extensions' });
}

/** An extension asked for its pop-up: show it under its pinned icon, or the puzzle button. */
export async function showRequestedPopup(id: string) {
  const x = (await bridge.extensions()).find((e) => e.id === id);
  const from = document.querySelector(`[data-testid="ext-pinned-${id}"]`) ?? document.querySelector('[data-testid="btn-extensions"]');
  if (x && from) showExtensionPopup(x, from);
}
