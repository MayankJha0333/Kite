// The app's live state. `s` is the saved AppState; `ui` is short-lived screen state.

import { create } from 'zustand';
import { applyPatches, enablePatches, produce, produceWithPatches } from 'immer';
import { createInitialState } from '@shared/defaults';
import { serialize } from '@shared/persistence';
import type { Patch } from 'immer';
import type { AppState, ID } from '@shared/types';
import { bridge } from './platform';
import { keepAwake } from '@shared/sleep';
import { inClaudeSpace } from '@shared/spaces';

enablePatches();

/** What the sidebar shows beside the rail: your tabs, or one of the tools. */
export type SidebarView = 'tabs' | 'extensions' | 'downloads' | 'history' | 'archive' | 'notes' | 'boosts';

export type Panel = 'settings' | 'archive' | 'history' | 'boosts' | 'boost' | 'routing' | 'import' | 'import-browser' | 'space' | 'shortcuts' | 'downloads' | 'extensions' | 'welcome' | 'customize' | null;

export interface Toast {
  id: number;
  text: string;
  actionLabel?: string;
  action?: () => void;
  /** How long it stays, not counting time under the pointer or with the window hidden (Toasts.tsx keeps the clock). */
  ms: number;
  /** Goes up each time the same message is shown again: the clock starts over. */
  shown: number;
  /** Playing its exit animation; removed a moment later. */
  leaving?: boolean;
}

export interface ContextMenuItem {
  label: string;
  hint?: string;
  /** One of a set of choices: drawn with a check column, and as a radio item. True marks the current one. */
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  submenu?: ContextMenuItem[];
  separator?: boolean;
  testId?: string;
}

export interface UiState {
  ready: boolean;
  /** Where the update stands (see shared/updates.ts); the sidebar banner and Settings read it. */
  update: import('@shared/updates').UpdateStatus;
  /** The version whose banner was closed: it stays away until the next launch. */
  updateDismissed: string | null;
  commandBar: null | { mode: 'new' | 'edit'; initial: string; target?: 'split' };
  peek: null | { url: string; sourceTabId: string | null; title?: string };
  panel: Panel;
  panelArg?: string;
  /** The rail's choice: what the sidebar shows (not saved; a new window starts on your tabs). */
  sidebarView: SidebarView;
  /** A sheet opened from a Settings row (Link routing, Boosts) sits over Settings: the tab to go back to. Cleared whenever the sheet closes. */
  under?: string;
  /** A panel that was just closed, kept on screen while its exit animation plays. */
  leaving: null | { panel: Panel; panelArg?: string };
  toasts: Toast[];
  /** Tabs whose page is kept alive, most recent last. */
  loaded: ID[];
  loading: Record<ID, boolean>;
  nav: Record<ID, { back: boolean; forward: boolean }>;
  renaming: ID | null;
  /** Rows picked with ⌘-click / ⇧-click, moved, foldered or closed together (Arc's multi-select). */
  selected: ID[];
  /** Where a ⇧-click range starts. */
  selAnchor: ID | null;
  /** The Space name being edited in place. */
  renamingSpace: ID | null;
  menu: null | { x: number; y: number; items: ContextMenuItem[] };
  sidebarPeek: boolean; // hidden sidebar temporarily shown by hovering the edge
  findOpen: boolean;
  /** Matches for the find bar's text on the visible page (null until the page answers). */
  findResult: null | { active: number; total: number };
  /** Zoom per tab, as a percentage (100 = normal). Missing = 100. */
  zoom: Record<ID, number>;
  zapping: boolean;
  /** Tabs with a video or sound playing right now. */
  playing: Record<ID, boolean>;
  muted: Record<ID, boolean>;
  /** Tabs whose video Kite popped out automatically. */
  pipped: ID[];
  downloads: import('@shared/downloads').DownloadEntry[];
  /** Ads and trackers blocked on each tab's current page. */
  blocked: Record<ID, number>;
  /** Tabs whose page failed to load, and why. */
  loadError: Record<ID, { code: number; desc: string; url: string } | undefined>;
  /** The "about this site" popover under the address bar. */
  siteInfo: boolean;
  /** Asks the home page on screen to open its "add a Favorite" popover (set by Customize, read once). */
  addingFavorite: boolean;
  fullscreen: boolean;
  /** An extension's side panel, docked beside the page (one at a time). */
  sidePanel: null | { extensionId: string; url: string };
}

interface Store {
  s: AppState;
  ui: UiState;
  /** Change saved state. Returns whatever the function returns. */
  act<R>(fn: (d: AppState) => R): R;
  /** Like `act`, and returns the patches that put back exactly what this change touched. */
  actWithPatches(fn: (d: AppState) => void): Patch[];
  setUi(patch: Partial<UiState> | ((u: UiState) => Partial<UiState>)): void;
  load(state: AppState): void;
}

const MAX_LOADED = 10;

export const useKite = create<Store>((set, get) => ({
  s: createInitialState(),
  ui: {
    ready: false,
    update: { kind: 'none' },
    updateDismissed: null,
    commandBar: null,
    peek: null,
    panel: null,
    sidebarView: 'tabs',
    leaving: null,
    toasts: [],
    loaded: [],
    loading: {},
    nav: {},
    renaming: null,
    selected: [],
    selAnchor: null,
    renamingSpace: null,
    menu: null,
    sidebarPeek: false,
    findOpen: false,
    findResult: null,
    zoom: {},
    zapping: false,
    playing: {},
    muted: {},
    pipped: [],
    downloads: [],
    blocked: {},
    loadError: {},
    siteInfo: false,
    addingFavorite: false,
    fullscreen: false,
    sidePanel: null,
  },
  act(fn) {
    let out: ReturnType<typeof fn> | undefined;
    const next = produce(get().s, (d) => {
      out = fn(d as AppState);
    });
    if (next !== get().s) set({ s: next });
    return out as ReturnType<typeof fn>;
  },
  actWithPatches(fn) {
    const [next, , inverse] = produceWithPatches(get().s, (d) => {
      fn(d as AppState);
    });
    if (next !== get().s) set({ s: next });
    return inverse;
  },
  setUi(patch) {
    set((st) => {
      const p = typeof patch === 'function' ? patch(st.ui) : patch;
      // Opening a panel ends any exit still playing, so the new one is never mistaken for the old.
      const leaving = 'panel' in p && p.panel ? null : st.ui.leaving;
      return { ui: { ...st.ui, leaving, ...p } };
    });
  },
  load(state) {
    set((st) => ({ s: state, ui: { ...st.ui, ready: true } }));
  },
}));

export const act = <R,>(fn: (d: AppState) => R): R => useKite.getState().act(fn);
export const actWithPatches = (fn: (d: AppState) => void) => useKite.getState().actWithPatches(fn);
/** Put back what `inverse` records, leaving every later change alone. False when a later change got in the way. */
export function applyInverse(inverse: Patch[]): boolean {
  try {
    useKite.setState((st) => ({ s: applyPatches(st.s, inverse) }));
    return true;
  } catch {
    return false;
  }
}
export const setUi = (patch: Partial<UiState> | ((u: UiState) => Partial<UiState>)) => useKite.getState().setUi(patch);
export const getS = () => useKite.getState().s;
export const getUi = () => useKite.getState().ui;

let toastSeq = 1;
export function toast(text: string, actionLabel?: string, action?: () => void, ms = 4200) {
  const shown = toastSeq++;
  setUi((u) => {
    // The same message again takes over the one on screen, where it is, instead of stacking a copy of it.
    if (u.toasts.some((t) => t.text === text)) return { toasts: u.toasts.map((t) => (t.text === text ? { ...t, actionLabel, action, ms, shown, leaving: false } : t)) };
    return { toasts: [...u.toasts.slice(-3), { id: shown, text, actionLabel, action, ms, shown }] };
  });
}

/** Keep a tab's page alive (least-recently-used ones get unloaded). */
export function markLoaded(id: ID) {
  setUi((u) => {
    const limit = getS().settings.awakeTabs ?? MAX_LOADED;
    // Never put to sleep a tab that is playing, whose video is floating, or that is in Claude's Space.
    const s = getS();
    const shown = s.items[s.activeBySpace[s.activeSpaceId] ?? ''];
    const visible = shown?.kind === 'split' ? shown.panes : [];
    return { loaded: keepAwake(u.loaded, id, limit, (x) => !!u.playing[x] || u.pipped.includes(x) || visible.includes(x) || inClaudeSpace(s, x)) };
  });
}

export function unload(id: ID) {
  setUi((u) => ({ loaded: u.loaded.filter((x) => x !== id) }));
}

// ---- autosave --------------------------------------------------------------

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lastSaved: AppState | null = null;

let failures = 0;

export function flushSave(sync = false) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const s = getS();
  if (s === lastSaved) return;
  const json = serialize(s);
  if (sync) {
    if (bridge.saveStateSync(json)) lastSaved = s;
    return;
  }
  bridge
    .saveState(json)
    .then(() => {
      if (getS() === s) lastSaved = s;
      failures = 0;
    })
    .catch(() => {
      // Keep the change marked unsaved and try again shortly.
      failures++;
      if (failures === 3) toast('Kite couldn’t save your changes. Your disk may be full. It will keep trying.');
      saveTimer = setTimeout(() => flushSave(), Math.min(30_000, 1000 * failures));
    });
}

export function startAutosave() {
  lastSaved = getS();
  useKite.subscribe((st, prev) => {
    if (st.s === prev.s || !st.ui.ready) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 350);
  });
  window.addEventListener('beforeunload', () => flushSave(true));
}
