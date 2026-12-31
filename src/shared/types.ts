// Kite's whole saved state. Everything here is plain JSON so it can be
// written to disk as-is and checked by tests without a browser.

export type ID = string;

export interface TabItem {
  id: ID;
  kind: 'tab';
  url: string;
  title: string;
  favicon?: string;
  /** Pinned/Favorite tabs remember their "home" URL so you can go back to it. */
  homeUrl?: string;
  /** Custom name the user gave this tab (wins over the page title). */
  customTitle?: string;
  /** For an extension's own page: which extension, remembered so the tab can still name it when it is off or removed. */
  extension?: { id: string; name: string; icon?: string; storeId?: string; popup?: boolean };
  /** The tab whose link opened this one, so Back can return to it when this tab has no page to go back to. */
  openerId?: ID;
  createdAt: number;
  lastActiveAt: number;
}

export interface FolderItem {
  id: ID;
  kind: 'folder';
  title: string;
  children: ID[];
  collapsed: boolean;
  createdAt: number;
}

export interface NoteItem {
  id: ID;
  kind: 'note';
  title: string;
  /** Rich text stored as HTML produced by the note editor. */
  html: string;
  createdAt: number;
  updatedAt: number;
  lastActiveAt: number;
}

export type SplitOrientation = 'row' | 'column';

export interface SplitItem {
  id: ID;
  kind: 'split';
  /** 2–4 tab ids shown side by side. These tabs are owned by the split. */
  panes: ID[];
  orientation: SplitOrientation;
  /** Fraction of space per pane; always sums to 1. */
  sizes: number[];
  /** Which pane has focus. */
  focused: number;
  createdAt: number;
  lastActiveAt: number;
}

export type Item = TabItem | FolderItem | NoteItem | SplitItem;
export type ItemKind = Item['kind'];

export type ThemeMode = 'light' | 'dark' | 'system';

export interface SpaceTheme {
  /** Two colors blended into the sidebar background. */
  colors: [string, string];
  mode: ThemeMode;
  /** 0–1, how strongly the colors tint the chrome. */
  intensity: number;
  grain: boolean;
  /** 0–1, how strongly grain shows. When not set, `grain` decides: on is a half, off is none. */
  grainAmount?: number;
  /** One of Kite's built-in pictures, painted behind the window and the home page (see backdrops.ts). */
  backdrop?: import('./backdrops').BackdropId;
  /** A picture you uploaded (stored on this computer), and whether it is light or dark. */
  photo?: { id: string; tone: 'light' | 'dark' };
  /** A gradient you made: 2–4 colours along an angle. */
  gradient?: { colors: string[]; angle: number };
  /** Arc's own default look (the "Arc" preset): the gradient is painted exactly as given in Display P3, with Arc's lavender ink, in dark mode (see theme.ts). */
  arc?: true;
}

export interface Space {
  id: ID;
  name: string;
  icon: string; // an emoji or single character
  theme: SpaceTheme;
  /** Favorite tabs: the icon grid at the top of the sidebar. Tabs only, no folders. */
  favorites: ID[];
  /** Top-level pinned items (tabs, folders, notes, splits). */
  pinned: ID[];
  /** Top-level unpinned items ("Today"), newest first. */
  today: ID[];
  /** Its own cookies, logins and site data, separate from other Spaces. */
  isolated?: boolean;
  /** Claude's Space (Settings › Claude): the only tabs Claude Code can use. At most one; its tabs never sleep. */
  claude?: true;
  /** Overrides the global auto-archive time for this Space. */
  archiveAfterMs?: number | null;
  /** The Pinned section folded away (Arc: Collapse Pinned Section); the open pinned tab still shows. */
  pinnedCollapsed?: boolean;
}

export interface ArchiveEntry {
  id: ID;
  title: string;
  url: string;
  kind: 'tab' | 'note';
  /** Kept for notes so they can be restored with content. */
  html?: string;
  spaceId: ID;
  archivedAt: number;
  reason: 'auto' | 'manual' | 'cleared';
}

export interface HistoryEntry {
  url: string;
  title: string;
  visits: number;
  lastVisitAt: number;
  /** The page's icon as it last reported it, so history, suggestions and tiles show the site, not a letter. */
  favicon?: string;
  /**
   * The Space it was visited in: each Space has its own history (see spaceHistory). Entries saved
   * before history was kept per Space, imported ones, and pages from a Little window have none,
   * and every Space sees them.
   */
  spaceId?: ID;
}

export interface Boost {
  id: ID;
  name: string;
  /** Host this Boost applies to, e.g. "news.ycombinator.com". Subdomains match too. */
  domain: string;
  enabled: boolean;
  css: string;
  js: string;
  /** CSS selectors of elements hidden with the zap tool. */
  zaps: string[];
  /** Optional font override for the whole page. */
  font?: string;
  createdAt: number;
  updatedAt: number;
}

export type RouteMatchType = 'host' | 'contains' | 'prefix';

export type RouteTarget =
  | { type: 'space'; spaceId: ID }
  | { type: 'little' }
  | { type: 'active' };

export interface RouteRule {
  id: ID;
  matchType: RouteMatchType;
  value: string;
  target: RouteTarget;
  enabled: boolean;
}

export type SidebarSide = 'left' | 'right';
export type Density = 'compact' | 'comfortable' | 'roomy';
export type MotionFeel = 'style' | 'smooth' | 'snappy' | 'bouncy' | 'spring';
/** The look of Kite's own surfaces: Studio (calm, raised paper) or Halo (deeper, rounder, with a soft glow). */
export type UiStyle = 'studio' | 'halo';

export interface Settings {
  sidebarSide: SidebarSide;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  density: Density;
  fontScale: number; // 0.85 – 1.25
  radius: number; // px corner radius of the page card
  gap: number; // px space around the page card
  showUrlBar: boolean;
  showTabCloseOnHover: boolean;
  favoritesColumns: number;
  /** How many tabs keep their page loaded; older ones sleep to save memory. */
  awakeTabs: number;
  /** null = never */
  archiveAfterMs: number | null;
  littleArchiveAfterMs: number | null;
  searchEngine: string; // template with %s
  /** Set once the user picks an engine themselves (so a changed default never overrides it). */
  searchEngineChosen?: boolean;
  /** Ask the search engine for phrases as you type in the address bar (sends what you type to it). Off unless turned on. */
  searchSuggestions: boolean;
  peekOnExternalLinksFromPinned: boolean;
  peekOnShiftClick: boolean;
  externalLinksTarget: 'little' | 'active';
  littleHotkey: string;
  boostsEnabled: boolean;
  /** Pop playing videos out into a floating window when you switch tabs. */
  autoPip: boolean;
  /** …and when you switch to another app. */
  autoPipOnAppSwitch: boolean;
  /** A small Download button on a video while the pointer is on it. */
  videoDownloadBar: boolean;
  shortcuts: Record<string, string>;
  reduceMotion: boolean;
  /** The home page's background drifts slowly and leans toward the pointer. */
  ambientMotion: boolean;
  /** Resting on a tab in the sidebar shows a small card with its page. */
  tabPreviews: boolean;
  tidyTitles: boolean;
  /** Soft interface sounds (tabs, Spaces, downloads). */
  sounds: boolean;
  /** 0–1. */
  soundVolume: number;
  /** How fast Kite's animations run: 1 = normal, 2 = twice as fast. */
  motionSpeed: number;
  /** The feel of animations: the style's own, or one you pick. */
  motionFeel: MotionFeel;
  /** Studio or Halo: how Kite's tabs, sheets, menus and pages are drawn (see looks.css). */
  uiStyle: UiStyle;
  /** Which default theme this copy of Kite has had applied (see THEME_VERSION). */
  themeVersion?: number;
  /** Which default page layout this copy of Kite has had applied (see LAYOUT_VERSION). */
  layoutVersion?: number;
  /** Ad and tracker blocking (see shared/shields.ts). */
  shields: import('./shields').Shields;
  /** Open sites over https whenever possible. */
  httpsOnly: boolean;
  /** Tell sites not to sell or share your data (Global Privacy Control). */
  sendGpc: boolean;
  /** Ask where to save each download. */
  askWhereToSave: boolean;
  /** Connections per download (IDM-style acceleration); 1 = off. */
  downloadConnections: number;
  /** Ask GitHub once a day whether a newer Kite exists (see shared/updates.ts). */
  checkForUpdates: boolean;
  /** Extensions with their own button in the sidebar (Kite's ids for them). */
  pinnedExtensions: string[];
}

export interface AppState {
  version: number;
  items: Record<ID, Item>;
  spaces: Space[];
  activeSpaceId: ID;
  /** Last selected item per Space. */
  activeBySpace: Record<ID, ID | null>;
  archive: ArchiveEntry[];
  history: HistoryEntry[];
  boosts: Boost[];
  routes: RouteRule[];
  settings: Settings;
  /** The home page: its widgets, scene and what it shows (see shared/home.ts). */
  home: import('./home').HomeState;
  /** Recently closed tabs (newest first) for "reopen closed tab". */
  closed: { item: Item; spaceId: ID; list: 'pinned' | 'today' | 'favorites'; parentId?: ID; index: number }[];
}

/** Where an item lives inside a Space. */
export type ListName = 'pinned' | 'today' | 'favorites';

export interface Location {
  list: ListName;
  spaceId: ID;
  parentId: ID | null; // folder id, or null for top-level
  index: number;
}
