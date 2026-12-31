// Changing settings safely (values are kept within sensible limits).

import { DEFAULT_SHORTCUTS, defaultSettings } from './defaults';
import type { AppState, Settings } from './types';
import { feelOf, styleOf } from './customize';
import { sanitizeShields } from './shields';
import { loadState, serialize } from './persistence';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const LIMITS = {
  sidebarWidth: [200, 440],
  fontScale: [0.85, 1.25],
  radius: [0, 24],
  gap: [0, 20],
  favoritesColumns: [3, 6],
  awakeTabs: [3, 30],
  motionSpeed: [0.5, 2],
  soundVolume: [0, 1],
  downloadConnections: [1, 16],
} as const;

export function updateSettings(s: AppState, patch: Partial<Settings>): void {
  const next = { ...s.settings, ...patch };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    const key = k as keyof typeof LIMITS;
    const v = Number(next[key]);
    (next as Record<string, unknown>)[key] = Number.isFinite(v) ? clamp(key === 'fontScale' || key === 'motionSpeed' || key === 'soundVolume' ? v : Math.round(v), lo, hi) : defaultSettings()[key];
  }
  next.shields = sanitizeShields(next.shields);
  // Calm, Snappy or Bouncy: a feel an older version saved (smooth, springy) or a damaged value is Calm.
  next.motionFeel = feelOf(next.motionFeel);
  next.uiStyle = styleOf(next.uiStyle);
  for (const k of ['httpsOnly', 'sendGpc', 'askWhereToSave', 'sounds', 'searchSuggestions'] as const) next[k] = !!next[k];
  // On unless switched off: a browser that never hears about security fixes is the bigger risk.
  next.checkForUpdates = next.checkForUpdates !== false;
  next.videoDownloadBar = next.videoDownloadBar !== false;
  // On unless switched off, so a profile saved before they existed gets them.
  next.ambientMotion = next.ambientMotion !== false;
  next.tabPreviews = next.tabPreviews !== false;
  next.pinnedExtensions = Array.isArray(next.pinnedExtensions) ? [...new Set(next.pinnedExtensions.filter((x): x is string => typeof x === 'string'))] : [];
  if (typeof next.searchEngine !== 'string' || !next.searchEngine.includes('%s') || !/^https?:\/\//i.test(next.searchEngine)) next.searchEngine = s.settings.searchEngine;
  s.settings = next;
}

/** Layout, text size, motion and sound back to defaults (keeps shortcuts, archive and search choices). */
export function resetAppearance(s: AppState): void {
  const d = defaultSettings();
  const keys: (keyof Settings)[] = ['sidebarSide', 'sidebarWidth', 'density', 'fontScale', 'radius', 'gap', 'showUrlBar', 'showTabCloseOnHover', 'favoritesColumns', 'reduceMotion', 'ambientMotion', 'motionSpeed', 'motionFeel', 'uiStyle', 'sounds', 'soundVolume'];
  for (const k of keys) (s.settings as unknown as Record<string, unknown>)[k] = d[k];
}

/** Keys the system or Kite itself already uses, and what they do. The recorder refuses them. Off Mac, "mod" is Ctrl: Ctrl+1…9 are tabs and Alt+1…9 are Spaces. */
export function reservedShortcuts(isMac: boolean): Record<string, string> {
  return {
    'mod+c': 'Copy',
    'mod+v': 'Paste',
    'mod+x': 'Cut',
    'mod+z': 'Undo',
    'mod+shift+z': 'Redo',
    'mod+a': 'Select All',
    'mod+q': 'Quit Kite',
    ...(isMac ? { 'mod+h': 'Hide Kite', 'mod+m': 'Minimize' } : {}),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [[`mod+${n}`, `Tab ${n}`], [`${isMac ? 'ctrl' : 'alt'}+${n}`, `Space ${n}`]])),
  };
}

/** Which other action already uses this shortcut (or null). */
export function shortcutConflict(s: AppState, action: string, combo: string): string | null {
  if (!combo) return null;
  for (const [a, c] of Object.entries(s.settings.shortcuts)) if (a !== action && c === combo) return a;
  if (combo === s.settings.littleHotkey && action !== 'littleWindow') return 'littleHotkey';
  return null;
}

/**
 * Give an action a new shortcut. If another action had it, that one is
 * cleared (so two actions never share keys). Returns the cleared action.
 */
export function setShortcut(s: AppState, action: string, combo: string): string | null {
  const other = shortcutConflict(s, action, combo);
  if (other && other !== 'littleHotkey') s.settings.shortcuts[other] = '';
  s.settings.shortcuts[action] = combo;
  if (action === 'littleWindow') s.settings.littleHotkey = combo;
  return other;
}

export function resetShortcuts(s: AppState, action?: string): void {
  if (action) {
    const def = DEFAULT_SHORTCUTS[action] ?? '';
    const other = shortcutConflict(s, action, def);
    if (other && other !== 'littleHotkey') s.settings.shortcuts[other] = '';
    s.settings.shortcuts[action] = def;
    if (action === 'littleWindow') s.settings.littleHotkey = def;
  } else {
    s.settings.shortcuts = { ...DEFAULT_SHORTCUTS };
    s.settings.littleHotkey = DEFAULT_SHORTCUTS.littleWindow;
  }
}

export function clearHistory(s: AppState): void {
  s.history = [];
}

/** A full backup of Kite as a file. */
export function exportBackup(s: AppState): string {
  return JSON.stringify({ kind: 'kite-backup', exportedAt: new Date().toISOString(), state: JSON.parse(serialize(s)) }, null, 1);
}

export interface BackupInfo {
  state: AppState;
  spaces: number;
  tabs: number;
  notes: number;
  boosts: number;
  /** Boost scripts found in the file and left out for safety. */
  scriptsRemoved: number;
}

/**
 * Read a backup file. Throws with a readable message if it isn't one or is empty.
 * Boost scripts are removed: a backup from someone else could carry scripts
 * that run on sites like your bank.
 */
export function readBackup(text: string): BackupInfo {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('That file isn’t a Kite backup.');
  }
  const r = raw as { kind?: string; state?: unknown };
  if (r?.kind !== 'kite-backup' || typeof r.state !== 'object' || r.state === null || Array.isArray(r.state)) throw new Error('That file isn’t a Kite backup.');
  const rawState = r.state as { items?: unknown; spaces?: unknown };
  if (typeof rawState.items !== 'object' || !Array.isArray(rawState.spaces)) throw new Error('That backup is damaged or empty.');
  const state = loadState(r.state);
  state.settings.motionFeel = feelOf(state.settings.motionFeel);
  state.settings.uiStyle = styleOf(state.settings.uiStyle);
  let scriptsRemoved = 0;
  for (const b of state.boosts) {
    if (b.js?.trim()) scriptsRemoved++;
    b.js = '';
  }
  const items = Object.values(state.items);
  return {
    state,
    spaces: state.spaces.length,
    tabs: items.filter((x) => x.kind === 'tab').length,
    notes: items.filter((x) => x.kind === 'note').length,
    boosts: state.boosts.length,
    scriptsRemoved,
  };
}
