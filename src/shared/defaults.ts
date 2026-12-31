import { defaultTheme, THEME_VERSION } from './spaceTheme';
import { defaultShields } from './shields';
import type { AppState, Settings, Space } from './types';
import { newId } from './ids';
import { defaultHome } from './home';
import { ARC_PAGE_INSET, ARC_PAGE_RADIUS, ARC_SIDEBAR_WIDTH } from './arcLayout';

export const STATE_VERSION = 2;

/**
 * Bumped when the default page layout changes for everyone (see loadState). 2: the page margin default is
 * Floating (10), Arc's floating card. 3: Arc's measured layout, a 228 wide sidebar and a card with 5 corners.
 */
export const LAYOUT_VERSION = 3;

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

/** Choices offered in Settings for auto-archive. null = never. */
export const ARCHIVE_CHOICES: { label: string; ms: number | null }[] = [
  { label: '1 hour', ms: HOUR },
  { label: '6 hours', ms: 6 * HOUR },
  { label: '12 hours', ms: 12 * HOUR },
  { label: '24 hours', ms: DAY },
  { label: '7 days', ms: 7 * DAY },
  { label: '30 days', ms: 30 * DAY },
  { label: 'Never', ms: null },
];

/** Every action that can have a keyboard shortcut. "mod" = ⌘ on Mac, Ctrl elsewhere. */
export const DEFAULT_SHORTCUTS: Record<string, string> = {
  commandBar: 'mod+t',
  editUrl: 'mod+l',
  closeTab: 'mod+w',
  reopenClosed: 'mod+shift+t',
  togglePin: 'mod+d',
  toggleSidebar: 'mod+s',
  newNote: 'mod+shift+o',
  newFolder: 'mod+alt+f',
  newSplit: 'mod+shift+=',
  copyUrl: 'mod+shift+c',
  reload: 'mod+r',
  back: 'mod+[',
  forward: 'mod+]',
  nextSpace: 'mod+alt+arrowright',
  prevSpace: 'mod+alt+arrowleft',
  nextTab: 'ctrl+tab',
  prevTab: 'ctrl+shift+tab',
  settings: 'mod+,',
  archivePage: 'mod+y',
  boostEditor: 'mod+alt+b',
  littleWindow: 'mod+alt+n',
  findInPage: 'mod+f',
  zoomIn: 'mod+=',
  zoomOut: 'mod+-',
  popOutVideo: 'mod+shift+p',
  downloadsPanel: 'mod+shift+j',
  historyPage: 'mod+shift+h',
  zoomReset: 'mod+0',
  print: 'mod+p',
  savePage: 'mod+shift+s',
  hardReload: 'mod+shift+r',
  stopLoading: 'mod+.',
  renameCurrent: '',
  resetToHome: '',
  resetSpaceTabs: '',
  togglePinnedSection: '',
  clearCookiesRefresh: '',
  clearCacheRefresh: '',
  capture: 'mod+shift+2',
  captureFull: 'mod+shift+1',
};

export const SHORTCUT_LABELS: Record<string, string> = {
  commandBar: 'Open command bar / new tab',
  editUrl: 'Edit current URL',
  closeTab: 'Close tab',
  reopenClosed: 'Reopen closed tab',
  togglePin: 'Pin / unpin tab',
  toggleSidebar: 'Show / hide sidebar',
  newNote: 'New note',
  newFolder: 'New folder',
  newSplit: 'Add page to Split View',
  copyUrl: 'Copy Link',
  reload: 'Reload page',
  back: 'Go back',
  forward: 'Go forward',
  nextSpace: 'Next Space',
  prevSpace: 'Previous Space',
  nextTab: 'Next tab',
  prevTab: 'Previous tab',
  settings: 'Open settings',
  archivePage: 'Open Archive',
  boostEditor: 'Boost this site',
  littleWindow: 'New Little window',
  findInPage: 'Find in page',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  popOutVideo: 'Pop out / bring back video',
  downloadsPanel: 'Open Downloads',
  historyPage: 'Open History',
  zoomReset: 'Reset zoom',
  print: 'Print page',
  savePage: 'Save page as…',
  hardReload: 'Reload page ignoring cache',
  stopLoading: 'Stop loading',
  renameCurrent: 'Rename current item',
  resetToHome: 'Reset tab to its pinned page',
  resetSpaceTabs: 'Reset all tabs in this Space',
  togglePinnedSection: 'Collapse or expand Pinned',
  clearCookiesRefresh: 'Clear cookies and refresh',
  clearCacheRefresh: 'Clear cache and refresh',
  capture: 'Capture page',
  captureFull: 'Capture full page',
};

export const SEARCH_ENGINES: { label: string; template: string }[] = [
  { label: 'Google', template: 'https://www.google.com/search?q=%s' },
  { label: 'DuckDuckGo', template: 'https://duckduckgo.com/?q=%s' },
  { label: 'Bing', template: 'https://www.bing.com/search?q=%s' },
  { label: 'Brave Search', template: 'https://search.brave.com/search?q=%s' },
  { label: 'Kagi', template: 'https://kagi.com/search?q=%s' },
];

export function defaultSettings(): Settings {
  return {
    sidebarSide: 'left',
    sidebarWidth: ARC_SIDEBAR_WIDTH,
    sidebarCollapsed: false,
    density: 'comfortable',
    fontScale: 1,
    radius: ARC_PAGE_RADIUS,
    gap: ARC_PAGE_INSET,
    showUrlBar: true,
    showTabCloseOnHover: true,
    favoritesColumns: 4,
    awakeTabs: 10,
    archiveAfterMs: 12 * HOUR,
    littleArchiveAfterMs: 12 * HOUR,
    searchEngine: SEARCH_ENGINES[0].template,
    searchSuggestions: false,
    peekOnExternalLinksFromPinned: true,
    peekOnShiftClick: true,
    externalLinksTarget: 'little',
    littleHotkey: 'mod+alt+n',
    boostsEnabled: true,
    autoPip: true,
    autoPipOnAppSwitch: true,
    videoDownloadBar: true,
    shortcuts: { ...DEFAULT_SHORTCUTS },
    reduceMotion: false,
    ambientMotion: true,
    tabPreviews: true,
    tidyTitles: true,
    sounds: true,
    soundVolume: 0.4,
    motionSpeed: 1,
    motionFeel: 'style',
    uiStyle: 'studio',
    themeVersion: THEME_VERSION,
    layoutVersion: LAYOUT_VERSION,
    shields: defaultShields(),
    httpsOnly: true,
    sendGpc: true,
    askWhereToSave: false,
    downloadConnections: 8,
    checkForUpdates: true,
    pinnedExtensions: [],
  };
}

export { defaultTheme };

export function makeSpace(name: string, icon: string, themeIndex = 0): Space {
  return { id: newId('space'), name, icon, theme: defaultTheme(themeIndex), favorites: [], pinned: [], today: [], archiveAfterMs: undefined };
}

export function createInitialState(): AppState {
  const home = makeSpace('Home', '🪁', 0);
  return {
    version: STATE_VERSION,
    items: {},
    spaces: [home],
    activeSpaceId: home.id,
    activeBySpace: { [home.id]: null },
    archive: [],
    history: [],
    boosts: [],
    routes: [],
    settings: defaultSettings(),
    home: defaultHome(),
    closed: [],
  };
}
