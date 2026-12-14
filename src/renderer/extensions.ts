// What the screens that deal with extensions share: the installed list, and the install flow (ask, review, confirm).

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as ops from '@shared/ops';
import { locate } from '@shared/tree';
import type { AppState, ID, TabItem } from '@shared/types';
import { extensionUrlOwner, type ExtensionInfo, type ExtensionPreview } from '@shared/extensions';
import type { ExtensionAction, Result } from '@shared/ipc';
import { bridge, now } from './platform';
import { act, getS, getUi, markLoaded, setUi, toast, unload } from './store';
import { closeItemCmd, navigateTab, newTabHooks, openUrl, reopen, selectItem } from './commands';
import { applyTabAction, tabModel, type TabAction } from '@shared/extensionTabs';
import { READ_CALLS, hostEvents, readCall, writeCall } from '@shared/extensionHost';
import { searchUrl } from '@shared/url';
import type { OmniboxInput, OmniboxSuggestion } from '@shared/omnibox';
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

export function useOmnibox(input: OmniboxInput | null) {
  const [rows, setRows] = useState<{ defaultDescription: string; suggestions: OmniboxSuggestion[] }>({ defaultDescription: '', suggestions: [] });
  const entered = useRef(false);
  const id = input?.id ?? null;
  useEffect(() => {
    if (!id) return;
    let live = true;
    entered.current = false;
    setRows({ defaultDescription: '', suggestions: [] });
    void bridge.extensionOmnibox(id, { type: 'start' }).then((r) => live && setRows((x) => ({ ...x, defaultDescription: r.defaultDescription })));
    const off = bridge.onExtensionOmnibox((u) => {
      if (u.id === id) setRows((x) => ({ defaultDescription: u.defaultDescription ?? x.defaultDescription, suggestions: u.suggestions ?? x.suggestions }));
    });
    return () => {
      live = false;
      off();
      if (!entered.current) void bridge.extensionOmnibox(id, { type: 'cancel' });
    };
  }, [id]);
  const text = input?.text;
  useEffect(() => {
    if (id && text !== undefined) void bridge.extensionOmnibox(id, { type: 'change', text });
  }, [id, text]);
  const enter = (content: string, disposition: 'currentTab' | 'newForegroundTab') => {
    if (!id) return;
    entered.current = true;
    void bridge.extensionOmnibox(id, { type: 'enter', text: content, disposition });
  };
  return id ? { ...rows, enter } : null;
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
  /** The page an extension puts in place of the new tab (the latest installed one wins, as in Chrome); null for Kite's own. */
  newTab: string | null;
}

let index: PageIndex = { popups: new Set(), byEngineId: new Map(), installed: null, ready: false, newTab: null };
let ready = false;
let round = 0;
let started = false;
const watchers = new Set<() => void>();

async function refreshIndex(list: ExtensionInfo[]) {
  const mine = ++round;
  const popups = new Set<string>();
  const byEngineId = new Map<string, { id: string; name: string; icon?: string; storeId?: string }>();
  const newTabs = await Promise.all(
    list
      .filter((x) => x.enabled)
      .map(async (x) => {
        const [popup, options, newtab] = await Promise.all([
          x.hasPopup ? bridge.extensionPageUrl(x.id, 'popup') : null,
          x.hasOptions ? bridge.extensionPageUrl(x.id, 'options') : null,
          bridge.extensionPageUrl(x.id, 'newtab'),
        ]);
        if (popup) popups.add(pageKey(popup));
        for (const url of [popup, options, newtab]) {
          const eid = url && extensionUrlOwner(url);
          if (eid) byEngineId.set(eid, { id: x.id, name: x.name, icon: x.icon, storeId: x.storeId });
        }
        return newtab;
      }),
  );
  if (mine !== round) return;
  index = { popups, byEngineId, installed: list, ready, newTab: newTabs.filter(Boolean).pop() ?? null };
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

newTabHooks.page = () => {
  startIndex();
  return index.newTab;
};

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
  const beside = loc && loc.list === 'today' ? { list: 'today' as const, spaceId: loc.spaceId, parentId: loc.parentId, index: loc.index + 1 } : {};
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


let sentTabs = '';
export function sendExtensionTabs(force = false) {
  const model = tabModel(getS());
  const json = JSON.stringify(model);
  if (json === sentTabs && !force) return;
  sentTabs = json;
  bridge.extensionTabs(model);
}
export function extensionStateChanged(prev: AppState) {
  if (changedFrom) return;
  changedFrom = prev;
  queueMicrotask(() => {
    const was = changedFrom!;
    changedFrom = null;
    sendExtensionTabs();
    const events = hostEvents(was, getS());
    if (events.length) bridge.extensionEvents(events);
  });
}
let changedFrom: AppState | null = null;

function speech(method: string, args: unknown[]): unknown {
  const synth = window.speechSynthesis;
  switch (method) {
    case 'speak': {
      const o = (args[1] ?? {}) as { enqueue?: unknown; lang?: unknown; rate?: unknown; pitch?: unknown; volume?: unknown; voiceName?: unknown };
      if (o.enqueue !== true) synth.cancel();
      const u = new SpeechSynthesisUtterance(String(args[0] ?? ''));
      if (typeof o.lang === 'string') u.lang = o.lang;
      if (typeof o.rate === 'number') u.rate = o.rate;
      if (typeof o.pitch === 'number') u.pitch = o.pitch;
      if (typeof o.volume === 'number') u.volume = o.volume;
      if (typeof o.voiceName === 'string') u.voice = synth.getVoices().find((v) => v.name === o.voiceName) ?? null;
      synth.speak(u);
      return undefined;
    }
    case 'stop':
      return synth.cancel();
    case 'pause':
      return synth.pause();
    case 'resume':
      return synth.resume();
    case 'isSpeaking':
      return synth.speaking;
    case 'getVoices':
      return synth.getVoices().map((v) => ({ voiceName: v.name, lang: v.lang, remote: !v.localService, eventTypes: ['start', 'end', 'interrupted', 'cancelled', 'error', 'pause', 'resume'] }));
    default:
      throw new Error(`Kite has no tts.${method}.`);
  }
}

export function answerHostCall({ seq, name, args }: { seq: number; name: string; args: unknown[] }) {
  try {
    let value: unknown;
    if (name === 'search.query') {
      const q = (args[0] ?? {}) as { text?: unknown; disposition?: unknown };
      if (typeof q.text !== 'string' || !q.text.trim()) throw new Error('Missing text to search for.');
      openUrl(searchUrl(getS().settings.searchEngine, q.text), q.disposition === 'CURRENT_TAB' ? 'current' : 'new');
    } else if (name.startsWith('tts.')) value = speech(name.slice(4), args);
    else if (name === 'fontSettings.getFontList') value = fontList();
    else if (READ_CALLS.includes(name)) value = readCall(getS(), name, args);
    else if (name === 'sessions.restore') {
      const closed = getS().closed;
      const rec = typeof args[0] === 'string' ? closed.find((r) => r.item.id === args[0]) : closed[0];
      if (!rec) throw new Error('Could not find the session to restore.');
      reopen(rec.item.id);
      value = { lastModified: Math.floor(Date.now() / 1000), tab: { sessionId: rec.item.id, url: (rec.item as TabItem).url, title: ops.displayTitle(rec.item) } };
    } else {
      value = act((d) => writeCall(d, name, args, now()));
      for (const id of getUi().loaded) if (!getS().items[id]) unload(id);
    }
    void Promise.resolve(value).then(
      (v) => bridge.extensionHostReply(seq, { value: v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }),
      (err: Error) => bridge.extensionHostReply(seq, { error: err.message }),
    );
  } catch (err) {
    bridge.extensionHostReply(seq, { error: (err as Error).message });
  }
}

async function fontList() {
  const fonts = await (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts?.().catch(() => []) ?? [];
  return [...new Set(fonts.map((f) => f.family))].sort((a, b) => a.localeCompare(b)).map((family) => ({ fontId: family, displayName: family }));
}

export function runTabAction(a: TabAction) {
  const items = getS().items;
  switch (a.kind) {
    case 'activate':
      if (items[a.id]) selectItem(a.id);
      break;
    case 'close':
      a.ids.filter((id) => items[id]).forEach(closeItemCmd);
      break;
    case 'discard':
      unload(a.id);
      break;
    case 'navigate':
      if (items[a.id]) navigateTab(a.id, a.url);
      break;
    default: {
      const made = act((d) => applyTabAction(d, a, now()));
      if (a.kind === 'duplicate' && made) selectItem(made);
    }
  }
  sendExtensionTabs(true);
}
