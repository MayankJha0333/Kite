// What the screens that deal with extensions share: the installed list, and the install flow (ask, review, confirm).

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as ops from '@shared/ops';
import { locate } from '@shared/tree';
import { extensionUrlOwner, type ExtensionInfo, type ExtensionPreview } from '@shared/extensions';
import type { Result } from '@shared/ipc';
import { bridge, now } from './platform';
import { act, getS, markLoaded, setUi, toast } from './store';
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

/** Nothing is installed until the review is agreed to: `offer` fetches one, `install` confirms it. */
export function useExtensionInstall(onInstalled?: () => void) {
  const [preview, setPreview] = useState<ExtensionPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const last = useRef<(() => Promise<Result<ExtensionPreview | null>>) | null>(null);

  const offer = async (get: () => Promise<Result<ExtensionPreview | null>>) => {
    last.current = get;
    setBusy(true);
    setError('');
    const r = await get().catch((e: Error) => ({ error: e.message }) as Result<ExtensionPreview | null>);
    setBusy(false);
    if (r.error) return setError(r.error);
    if (r.value) setPreview(r.value);
  };
  const cancel = () => {
    if (preview) bridge.extensionCancel(preview.token);
    setPreview(null);
  };
  const install = async () => {
    if (!preview) return;
    setBusy(true);
    const r = await bridge.extensionConfirm(preview.token);
    setBusy(false);
    setPreview(null);
    if (r.error) return setError(r.error);
    onInstalled?.();
    toast(`“${preview.name}” installed`);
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
  /** Name and icon by the id the engine puts in the extension's addresses. */
  byEngineId: ReadonlyMap<string, { name: string; icon?: string }>;
  /** Every extension that is on has an address to show, or waiting any longer is pointless. */
  settled: boolean;
}

/** How long a restored extension tab waits for its extension to load before showing whatever it finds. */
const SETTLE_MS = 8000;

let index: PageIndex = { popups: new Set(), byEngineId: new Map(), settled: false };
let timedOut = false;
let round = 0;
let started = false;
const watchers = new Set<() => void>();

async function refreshIndex(list: ExtensionInfo[]) {
  const mine = ++round;
  const popups = new Set<string>();
  const byEngineId = new Map<string, { name: string; icon?: string }>();
  let pending = false;
  await Promise.all(
    list
      .filter((x) => x.enabled && (x.hasPopup || x.hasOptions))
      .map(async (x) => {
        const [popup, options] = await Promise.all([x.hasPopup ? bridge.extensionPageUrl(x.id, 'popup') : null, x.hasOptions ? bridge.extensionPageUrl(x.id, 'options') : null]);
        // Not running yet (still loading): no address to answer with.
        if ((x.hasPopup && !popup) || (x.hasOptions && !options)) pending = true;
        if (popup) popups.add(pageKey(popup));
        for (const url of [popup, options]) {
          const eid = url && extensionUrlOwner(url);
          if (eid) byEngineId.set(eid, { name: x.name, icon: x.icon });
        }
      }),
  );
  if (mine !== round) return;
  index = { popups, byEngineId, settled: !pending || timedOut };
  watchers.forEach((w) => w());
}

let latest: ExtensionInfo[] = [];
function startIndex() {
  if (started) return;
  started = true;
  const take = (list: ExtensionInfo[]) => {
    latest = list;
    void refreshIndex(list);
  };
  void bridge.extensions().then(take);
  bridge.onExtensions(take);
  setTimeout(() => {
    timedOut = true;
    void refreshIndex(latest);
  }, SETTLE_MS);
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

/** For an extension page: which extension, and whether it is the popup (the rest are full pages). Null for anything else. */
export function extensionPageOf(pages: PageIndex, url: string | undefined | null) {
  const eid = url ? extensionUrlOwner(url) : '';
  if (!eid || !url) return null;
  const who = pages.byEngineId.get(eid);
  return { engineId: eid, known: !!who, name: who?.name, icon: who?.icon, popup: pages.popups.has(pageKey(url)) };
}

/**
 * An extension's popup or options page, as a tab: right after the current one, with the
 * extension's name and icon. If that page is already open, that tab is shown and reloaded.
 * Without an address for it (the extension isn't running) the old small window is used.
 */
export async function openExtensionPage(x: ExtensionInfo, which: 'popup' | 'options') {
  const url = await bridge.extensionPageUrl(x.id, which);
  if (!url) return void bridge.extensionOpen(x.id, which);
  setUi({ panel: null, panelArg: undefined });
  const s = getS();
  const open = Object.values(s.items).find((it) => it.kind === 'tab' && pageKey(it.url) === pageKey(url));
  if (open) {
    act((d) => ops.select(d, open.id, now()));
    markLoaded(open.id);
    // Like a popup opened again: it starts fresh, for the site you are on now.
    return surface(open.id)?.reload();
  }
  const at = ops.activeItemId(s);
  const loc = at ? locate(s, at) : null;
  const beside = loc && loc.list === 'today' ? { list: 'today' as const, spaceId: loc.spaceId ?? undefined, parentId: loc.parentId, index: loc.index + 1 } : {};
  const id = act((d) => {
    const tab = ops.newTab(d, { url, title: x.name, now: now(), ...beside });
    if (x.icon) ops.updateTab(d, tab, { favicon: x.icon }, now());
    return tab;
  });
  markLoaded(id);
}

