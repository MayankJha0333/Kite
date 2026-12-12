import { migrateTheme, sanitizeTheme, THEME_VERSION } from './spaceTheme';
import { backdropPatch, isBackdrop } from './backdrops';
import { sanitizeShields } from './shields';
import { sanitizeHome } from './home';
// Loading saved state safely: fill in anything missing, drop anything broken.

import { ARC_PAGE_RADIUS, ARC_SIDEBAR_WIDTH } from './arcLayout';
import { feelOf, styleOf } from './customize';
import { createInitialState, defaultSettings, DEFAULT_SHORTCUTS, defaultTheme, LAYOUT_VERSION, STATE_VERSION } from './defaults';
import type { AppState, ID, Item } from './types';

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Turn whatever was on disk into a valid AppState. Never throws. */
export function loadState(raw: unknown): AppState {
  const base = createInitialState();
  if (!isObj(raw)) return base;
  const s = raw as Partial<AppState>;
  const state: AppState = {
    version: STATE_VERSION,
    items: isObj(s.items) ? (s.items as Record<ID, Item>) : {},
    spaces: Array.isArray(s.spaces) && s.spaces.some((x) => isObj(x) && typeof (x as { id?: unknown }).id === 'string')
      ? s.spaces.filter((x) => isObj(x) && typeof (x as { id?: unknown }).id === 'string')
      : base.spaces,
    activeSpaceId: typeof s.activeSpaceId === 'string' ? s.activeSpaceId : base.activeSpaceId,
    activeBySpace: isObj(s.activeBySpace) ? (s.activeBySpace as AppState['activeBySpace']) : {},
    archive: Array.isArray(s.archive) ? s.archive : [],
    history: Array.isArray(s.history) ? s.history : [],
    boosts: Array.isArray(s.boosts) ? s.boosts : [],
    routes: Array.isArray(s.routes) ? s.routes : [],
    settings: { ...defaultSettings(), ...(isObj(s.settings) ? s.settings : {}) },
    home: sanitizeHome(s.home),
    closed: Array.isArray(s.closed) ? s.closed : [],
  };
  state.settings.shortcuts = { ...DEFAULT_SHORTCUTS, ...(state.settings.shortcuts ?? {}) };
  // Google is the default search. Data saved by earlier versions carried the old default
  // (DuckDuckGo) whether or not anyone chose it; an engine picked by hand is kept as is.
  if (state.settings.searchEngine === 'https://duckduckgo.com/?q=%s' && !(isObj(s.settings) && (s.settings as { searchEngineChosen?: boolean }).searchEngineChosen)) state.settings.searchEngine = defaultSettings().searchEngine;
  state.settings.shields = sanitizeShields(state.settings.shields);
  if (!(state.settings.soundVolume >= 0 && state.settings.soundVolume <= 1)) state.settings.soundVolume = 0.4;
  state.settings.sounds = state.settings.sounds !== false;
  if (!Array.isArray(state.settings.pinnedExtensions)) state.settings.pinnedExtensions = [];
  if (!(state.settings.motionSpeed >= 0.5 && state.settings.motionSpeed <= 2)) state.settings.motionSpeed = 1;
  // Older versions also offered Smooth and Springy, which ran like Calm: a saved one loads as Calm.
  state.settings.motionFeel = feelOf(state.settings.motionFeel);
  // Saved before there was a choice of style, or damaged: Studio.
  state.settings.uiStyle = styleOf(state.settings.uiStyle);
  state.spaces = state.spaces.map((sp, i) => ({
    ...sp,
    name: sp.name || `Space ${i + 1}`,
    icon: sp.icon || '•',
    // Saved files are checked like anything else: bad colours fall back; extras from older versions are dropped.
    theme: sanitizeTheme(sp.theme, defaultTheme(i)),
    favorites: Array.isArray(sp.favorites) ? sp.favorites : [],
    pinned: Array.isArray(sp.pinned) ? sp.pinned : [],
    today: Array.isArray(sp.today) ? sp.today : [],
    isolated: sp.isolated === true ? true : undefined,
    claude: sp.claude === true ? true : undefined,
    pinnedCollapsed: sp.pinnedCollapsed === true ? true : undefined,
  }));
  // Before Spaces had their own Favorites there was one list for all; it goes to the Space that was open.
  const legacyFavorites = (s as { favorites?: unknown }).favorites;
  if (Array.isArray(legacyFavorites) && legacyFavorites.length) {
    const home = state.spaces.find((x) => x.id === state.activeSpaceId) ?? state.spaces[0];
    const moved = legacyFavorites.filter((id): id is ID => typeof id === 'string');
    home.favorites.push(...moved);
    // Another Space that had one of them selected no longer holds it.
    for (const sp of state.spaces) if (sp !== home && moved.includes(state.activeBySpace[sp.id] as ID)) state.activeBySpace[sp.id] = null;
  }
  // A new default theme reaches everyone once: a Space still on the old default moves to it,
  // one you changed is left alone (see migrateTheme), and any can be changed after.
  const hadVersion = isObj(s.settings) ? (s.settings as { themeVersion?: unknown }).themeVersion : undefined;
  if (!(typeof hadVersion === 'number' && hadVersion >= THEME_VERSION)) {
    state.spaces.forEach((x, i) => (x.theme = migrateTheme(x.theme, typeof hadVersion === 'number' ? hadVersion : undefined, i)));
    state.settings.themeVersion = THEME_VERSION;
  }
  // The page margin default is Floating (10), like Arc's card. Once, a copy on an earlier default
  // (Edge 0 or the old Floating 8) moves to it; any other margin you chose is kept, and Edge can be picked again.
  const hadLayout = isObj(s.settings) ? (s.settings as { layoutVersion?: unknown }).layoutVersion : undefined;
  if (!(typeof hadLayout === 'number' && hadLayout >= LAYOUT_VERSION)) {
    if (!(typeof hadLayout === 'number' && hadLayout >= 2) && (state.settings.gap === 0 || state.settings.gap === 8)) state.settings.gap = 10;
    // Version 3 (Arc's measured layout): a copy still on the earlier defaults (264 wide, corners 12) moves to Arc's 228 and 5.
    if (state.settings.sidebarWidth === 264) state.settings.sidebarWidth = ARC_SIDEBAR_WIDTH;
    if (state.settings.radius === 12) state.settings.radius = ARC_PAGE_RADIUS;
    state.settings.layoutVersion = LAYOUT_VERSION;
  }
  // Earlier versions had home page "scenes"; the same pictures are now Space themes.
  const oldScene = isObj(s.home) ? (s.home as { scene?: unknown }).scene : undefined;
  const sp = state.spaces.find((x) => x.id === state.activeSpaceId) ?? state.spaces[0];
  if (isBackdrop(oldScene) && sp && !sp.theme.backdrop) sp.theme = sanitizeTheme({ ...sp.theme, ...backdropPatch(oldScene) }, sp.theme);
  // History is kept per Space: an entry for a Space that no longer exists is dropped.
  const spaceIds = new Set(state.spaces.map((x) => x.id));
  state.history = state.history.filter((h) => !h.spaceId || spaceIds.has(h.spaceId));
  repair(state);
  return state;
}

/**
 * Fix broken references: ids pointing to missing items, items listed twice,
 * items that belong nowhere, and a bad active Space.
 */
export function repair(s: AppState): void {
  const seen = new Set<ID>();
  const clean = (ids: ID[], allowFolder: boolean): ID[] => {
    const out: ID[] = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      const it = s.items[id];
      if (!it || typeof it !== 'object' || seen.has(id)) continue;
      if (it.kind === 'folder' && !allowFolder) continue;
      seen.add(id);
      if (it.kind === 'folder') it.children = clean(it.children, true);
      if (it.kind === 'split') {
        it.panes = (Array.isArray(it.panes) ? it.panes : []).filter((p) => s.items[p]?.kind === 'tab' && !seen.has(p));
        it.panes.forEach((p) => seen.add(p));
        if (it.sizes?.length !== it.panes.length) it.sizes = it.panes.map(() => 1 / Math.max(1, it.panes.length));
        it.focused = Math.min(Math.max(0, it.focused ?? 0), Math.max(0, it.panes.length - 1));
        // A split with one page left becomes that page again (never lose a tab).
        if (it.panes.length === 1) {
          out.push(it.panes[0]);
          seen.delete(id);
          continue;
        }
        if (it.panes.length === 0) continue;
      }
      out.push(id);
    }
    return out;
  };

  // Favorites are cleaned first, so an id listed in both Favorites and a Space's other lists stays a Favorite.
  for (const sp of s.spaces) sp.favorites = clean(sp.favorites, false).filter((id) => s.items[id].kind === 'tab');
  for (const sp of s.spaces) {
    sp.pinned = clean(sp.pinned, true);
    sp.today = clean(sp.today, false);
  }
  // Anything not reachable is dropped so the file doesn't grow forever.
  for (const id of Object.keys(s.items)) if (!seen.has(id)) delete s.items[id];

  if (!s.spaces.some((x) => x.id === s.activeSpaceId)) s.activeSpaceId = s.spaces[0].id;
  for (const sp of s.spaces) {
    const a = s.activeBySpace[sp.id];
    if (a === undefined || (a !== null && !s.items[a])) s.activeBySpace[sp.id] = null;
  }
  for (const k of Object.keys(s.activeBySpace)) if (!s.spaces.some((x) => x.id === k)) delete s.activeBySpace[k];
}

/** What gets written to disk. History is trimmed to keep the file small. */
export function serialize(s: AppState): string {
  return JSON.stringify({ ...s, history: s.history.slice(0, 5000) });
}
