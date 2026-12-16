// The bridge between the app UI (renderer) and Electron's main process.

import type { BrowserData, BrowserId, FoundProfile, ImportExtensionsResult, ImportKind, ImportSecretsResult } from './browserImport';

export type LinkDisposition = 'navigate' | 'peek' | 'new-tab' | 'background-tab' | 'little';

export interface OpenRequest {
  url: string;
  disposition: LinkDisposition;
  sourceTabId: string | null;
  /** Claude's tool opens the tab in this Space, in the background (the UI marks its page loaded). */
  spaceId?: string;
}

/**
 * Shortcut and menu actions a Little window handles itself. Any other action reaches the main window
 * (Settings, History, a new tab…), which comes forward to show it.
 */
export const LITTLE_ACTIONS: ReadonlySet<string> = new Set([
  'closeTab', 'commandBar', 'editUrl', 'reload', 'hardReload', 'stopLoading', 'back', 'forward',
  'findInPage', 'zoomIn', 'zoomOut', 'zoomReset', 'print', 'copyUrl', 'savePage',
]);

/** A site (or proxy) asking for a name and password: HTTP Basic, Digest or NTLM sign-in. */
export interface AuthRequest {
  id: string;
  /** The site, or the proxy, asking. */
  host: string;
  realm: string;
  isProxy: boolean;
  /** False when the name and password would cross the network unprotected (http). */
  secure: boolean;
  /** An earlier try was refused. */
  retry: boolean;
}

export interface LittleInit {
  url: string;
  windowId: number;
}

/** The settings the main process needs to know about. */
export interface Prefs {
  shields: import('./shields').Shields;
  httpsOnly: boolean;
  sendGpc: boolean;
  askWhereToSave: boolean;
  /** Connections per download; 1 = no acceleration. */
  downloadConnections: number;
  /** Settings → Search suggestions: the main process asks the engine only when this is on. */
  searchSuggestions: boolean;
  /** The search engine's address template (with %s). */
  searchEngine: string;
  /** Settings → Download button on videos. */
  videoDownloadBar: boolean;
}

export interface ListStatus {
  /** When it was last downloaded (0 = never). */
  updatedAt: number;
  rules: number;
  title?: string;
  /** Why the last update failed (an older copy may still be in use). */
  error?: string;
}

export interface ShieldsStatus {
  /** 'builtin' = the small list inside Kite; 'full' = the downloaded lists. */
  source: 'builtin' | 'full';
  updatedAt: number;
  /** Downloading lists. */
  updating: boolean;
  /** Turning the lists into a working filter (takes a second or two). */
  building?: boolean;
  error?: string;
  /** Each list in use, by id. */
  lists?: Record<string, ListStatus>;
  /** Rules in use, in total. */
  rules?: number;
  /** Your own rules: how many work, and lines that couldn't be read. */
  userRules?: { count: number; invalid: string[] };
  /** Ads and trackers blocked since `since`. */
  blocked?: { total: number; since: number };
  /** The page-fix library (scriptlets) is loaded. */
  scriptlets?: boolean;
  /** Languages used to pick language lists automatically. */
  languages?: string[];
}

/** What was blocked on one page, by host. */
export interface PageLog {
  total: number;
  hosts: { host: string; count: number }[];
}

export interface SitePermission {
  site: string;
  permission: string;
  /** e.g. "use your camera or microphone". */
  label: string;
  allowed: boolean;
}

/** What Kite is made of, for About and bug reports. */
export interface AppInfo {
  version: string;
  electron: string;
  chromium: string;
  node: string;
  platform: string;
  arch: string;
  /** Where Kite keeps its data on this computer. */
  dataDir: string;
  packaged: boolean;
}

/** An answer that may be a readable error instead. */
export type Result<T> = { value: T; error?: undefined } | { error: string; value?: undefined };

export type DownloadAction = 'pause' | 'resume' | 'cancel' | 'open' | 'reveal' | 'remove' | 'clear' | 'retry' | 'trash';
export interface ClearWhat {
  cookies: boolean;
  cache: boolean;
  storage: boolean;
}

type DownloadEntry = import('./downloads').DownloadEntry;
type ExtensionInfo = import('./extensions').ExtensionInfo;
type ExtensionPreview = import('./extensions').ExtensionPreview;

/** What one extension's toolbar button shows for the tab on screen, and what clicking it can open. */
export interface ExtensionAction {
  /** Kite's id for the extension (as in ExtensionInfo.id). */
  extensionId: string;
  /** The page (a webContents id) this is for; null when no tab is on screen. */
  tabId: number | null;
  title: string;
  badgeText: string;
  /** A CSS colour. */
  badgeColor: string;
  badgeTextColor?: string;
  enabled: boolean;
  /** A picture the extension set with chrome.action.setIcon (a data: address); otherwise its manifest icon. */
  icon?: string;
  /** It has a toolbar button at all (manifest `action` or `browser_action`). */
  hasAction: boolean;
  /** Clicking it opens a pop-up. */
  popup: boolean;
  /** The address of its side panel for this tab, or null. */
  sidePanel: string | null;
}

/** What clicking an extension's toolbar button did. */
export type ExtensionClick = 'popup' | 'clicked' | 'side-panel' | 'none';

export interface KiteBridge {
  isElectron: true;
  platform: string;
  loadState(): Promise<unknown>;
  saveState(json: string): Promise<void>;
  /** Blocking save, used while quitting. */
  saveStateSync(json: string): boolean;
  registerPage(webContentsId: number, tabId: string): void;
  unregisterPage(webContentsId: number): void;
  /** Make a page see prefers-color-scheme light or dark (a Space that is always light or dark), or follow the system again (null). */
  setPageScheme(webContentsId: number, scheme: 'light' | 'dark' | null): void;
  /** Run Kite's helper code in a page, in a world the page's own scripts can't see. */
  execIsolated(webContentsId: number, code: string): Promise<unknown>;
  /** Pop a page's playing video out into a floating window. Resolves true if one popped out. */
  pipEnter(webContentsId: number): Promise<boolean>;
  pipExit(webContentsId: number): Promise<void>;
  /** Is any video or audio in this page still playing (checks every frame)? */
  mediaPlaying(webContentsId: number): Promise<boolean>;
  /** An SF Symbol drawn by macOS (black on transparent, 2x PNG), or null off macOS or when it does not exist. */
  /** Pop a native macOS menu at a window point. Resolves the chosen item's id, null if dismissed, undefined when native menus are not in use (not macOS, or quiet test mode): the caller draws its own. */
  popupMenu(items: NativeMenuItem[], x: number, y: number): Promise<number | null | undefined>;
  sfSymbol(req: { name: string; size: number; weight: string; scale: string }): Promise<{ url: string; width: number; height: number } | null>;
  /** Write a line to kite-debug.log (only when running from source). */
  debugLog(msg: string): void;
  /** Floating-video controls: Back to tab / Minimize / Show video / Close. */
  pipFrameAction(action: import('./pipFrame').PipFrameAction): void;
  /** Floating-video controls: play/pause, seek, skip. */
  pipFrameMedia(cmd: import('./pip').PipMediaCommand): void;
  /** Floating-video controls: you started / stopped dragging the video (or one of its edges, to resize). */
  pipFrameDrag(phase: 'start' | 'end', edge?: import('./pipFrame').ResizeEdge): void;
  /** Floating-video controls: which layout, and where the video is. */
  onPipFrameState(cb: (v: import('./pipFrame').PipFrameState) => void): () => void;
  /** Main window: show this tab (from the floating video's "Back to tab"). */
  onFocusTab(cb: (tabId: string) => void): () => void;
  /** From the Download button's menu on a video: a download was started there, or "Open Downloads" was chosen. */
  onVideoSave(cb: (v: { webContentsId: number; action: 'started' | 'open'; at?: { x: number; y: number } | null }) => void): () => void;
  /** The floating video's speaker button unmuted its tab. */
  onTabMuted(cb: (v: { tabId: string; muted: boolean }) => void): () => void;
  /** A page (by its webContents id) whose only content turned out to be a download: its tab can close. */
  onDownloadOnlyPage(cb: (webContentsId: number) => void): () => void;
  /** Tabs to pop a video out of the moment you switch to another app (best first). */
  setPipTargets(tabIds: string[]): void;
  /**
   * The tab Kite is showing, and the last website tab it showed, so extensions asking for the active
   * tab get the site (while an extension's own page is the tab on screen, the site before it).
   */
  setActiveTab(tabId: string | null, siteTabId: string | null): void;
  /** The main process popped a video out (you left Kite) or put it back (you returned). */
  onPipState(cb: (v: { tabId: string; popped: boolean }) => void): () => void;
  setShortcuts(shortcuts: Record<string, string>, littleHotkey: string): void;
  onShortcut(cb: (action: string) => void): () => void;
  onOpen(cb: (req: OpenRequest) => void): () => void;
  onOpenSplit(cb: (v: { url: string; sourceTabId: string }) => void): () => void;
  onExternalUrl(cb: (url: string) => void): () => void;
  /** A saved page (file: address) opened with Kite from Finder; it opens as a tab. */
  onOpenFile(cb: (url: string) => void): () => void;
  onLittleToMain(cb: (v: { url: string; spaceId: string | null }) => void): () => void;
  openLittle(url: string): void;
  /** From a little window: hand the page to the main window. */
  moveLittleToMain(url: string, spaceId: string | null): void;
  onLittleInit(cb: (init: LittleInit) => void): () => void;
  /** A little window archived itself; the main window records it. */
  archiveFromLittle(url: string, title: string): void;
  onLittleArchived(cb: (v: { url: string; title: string }) => void): () => void;
  pickArcFile(): Promise<{ path: string; text: string } | null>;
  readDefaultArcFile(): Promise<{ path: string; text: string } | null>;
  /** Other browsers' profiles on this computer, with how much of each kind they hold. */
  findBrowsers(): Promise<FoundProfile[]>;
  /** What a profile holds that needs no secrets. */
  readBrowser(browser: BrowserId, profileDir: string, kinds: ImportKind[]): Promise<BrowserData>;
  /** Saved passwords and logins go straight into Kite's vault and cookie jar `partition`; only counts come back. */
  importBrowserSecrets(browser: BrowserId, profileDir: string, want: { passwords: boolean; cookies: boolean }, partition: string): Promise<ImportSecretsResult>;
  importBrowserExtensions(browser: BrowserId, profileDir: string): Promise<ImportExtensionsResult>;
  setDefaultBrowser(): Promise<boolean>;
  isDefaultBrowser(): Promise<boolean>;
  /** After a start where the saved tabs couldn't be read: the day of the newest backup that can be ('' if none), else null. */
  recoveredState(): Promise<string | null>;
  revealBackup(): void;
  exportFile(name: string, text: string): Promise<boolean>;
  appInfo(): Promise<AppInfo>;
  /** Ask GitHub whether a newer Kite exists: the update, null when up to date, or a readable problem. */
  checkForUpdate(): Promise<Result<import('./updates').UpdateInfo | null>>;
  /** Open an update's installer or its release page in the default browser (GitHub links only). */
  openUpdate(url: string): void;
  /** Where the update stands: Kite downloads one in the background and says when it is ready to install. */
  updateStatus(): Promise<import('./updates').UpdateStatus>;
  onUpdateStatus(cb: (v: import('./updates').UpdateStatus) => void): () => void;
  /** Quit and start the downloaded update (only when its status is ready). */
  restartToUpdate(): void;
  /** Show Kite's data folder in the system file manager. */
  revealData(): void;
  /** The system print dialog for a page. */
  printPage(webContentsId: number): void;
  /** Save a page as a complete web page (asks where). Resolves to a problem, or null. */
  savePage(webContentsId: number): Promise<string | null>;
  /** Arc's Capture: a PNG of the page (what you see, or the whole page), saved to Downloads and put on the clipboard. */
  capturePage(webContentsId: number, full: boolean): Promise<Result<{ path: string }>>;
  /** Show a capture from this session in the system file manager. */
  revealCapture(path: string): void;
  /** The HTML of a web page as the server sent it, fetched with this Space's cookies. */
  pageSource(url: string, partition: string): Promise<Result<{ text: string; status: number; contentType: string; truncated: boolean }>>;

  // ---- Window ----
  /** macOS: show, hide or move the window's close/minimise/zoom buttons so they sit in the sidebar. */
  setWindowButtons(v: { visible: boolean; x: number; y: number }): void;
  onWindowState(cb: (v: { fullscreen: boolean }) => void): () => void;
  /** The frame colour of the active Space, kept so the next launch opens on it before anything has painted. */
  setWindowShell(color: string): void;

  // ---- Shields, privacy and security ----
  setPrefs(p: Prefs): void;
  shieldsStatus(): Promise<ShieldsStatus>;
  /** Download the filter lists again now. */
  refreshShields(): Promise<ShieldsStatus>;
  /** What was blocked on one page (by its webview id). */
  shieldsPageLog(webviewId: number): Promise<PageLog>;
  clearShieldsStats(): void;
  onShieldsStatus(cb: (v: ShieldsStatus) => void): () => void;
  /** How many requests were blocked on a tab's page. */
  onShieldsCount(cb: (v: { tabId: string; count: number }) => void): () => void;
  /** Open this host over http although HTTPS-only is on (until Kite quits). */
  allowHttp(host: string): void;
  /** Warm the connection to a site you are about to open (DNS, TCP, TLS), in a Space's cookie jar. */
  preconnect(url: string, partition: string): void;
  /** The weather for a place (city name), from Open-Meteo; cached for half an hour. */
  weather(place: string): Promise<Result<import('./home').WeatherReport>>;
  /** The icon a site declares on its home page (or its /favicon.ico), for sites no page has reported yet. Only that site is contacted. */
  siteIcon(url: string): Promise<string | null>;
  /** The search engine's suggestions for these words; [] when Search suggestions is off or the engine has none. */
  searchSuggestions(query: string): Promise<string[]>;
  /** An icon as a small PNG (or SVG) data URL the UI may read pixels from; null when it can't be fetched. */
  iconPixels(url: string): Promise<string | null>;
  permissions(): Promise<SitePermission[]>;
  onPermissions(cb: (v: SitePermission[]) => void): () => void;
  /** Forget remembered answers: one, a whole site's, or (no arguments) all. */
  forgetPermission(site?: string, permission?: string): void;
  /** Erase cookies, cache and/or site storage: for one site, or everything. */
  clearData(what: ClearWhat, site?: string): Promise<void>;

  // ---- Downloads ----
  downloads(): Promise<DownloadEntry[]>;
  onDownloads(cb: (v: DownloadEntry[]) => void): () => void;
  onDownloadDone(cb: (v: DownloadEntry) => void): () => void;
  /** Resolves to a readable problem, or null. */
  downloadAction(action: DownloadAction, id?: string): Promise<string | null>;
  /** IDM's "Add URL": download a link you paste, with this Space's cookies. */
  downloadLink(url: string, partition: string): Promise<string | null>;
  /** Videos, sounds and streams the page has loaded. */
  pageMedia(webContentsId: number): Promise<import('./downloads').MediaItem[]>;
  downloadMedia(webContentsId: number, url: string): void;
  /** Quality levels of a stream (empty = just one). */
  hlsVariants(webContentsId: number, url: string): Promise<Result<import('./downloads').HlsVariant[]>>;
  downloadHls(webContentsId: number, url: string, title: string): void;

  // ---- Chrome extensions ----
  extensions(): Promise<ExtensionInfo[]>;
  onExtensions(cb: (v: ExtensionInfo[]) => void): () => void;
  /** Choose an unpacked folder or a .crx/.zip file. Null = cancelled. Nothing is installed until confirmed. */
  extensionPick(kind: 'folder' | 'file'): Promise<Result<ExtensionPreview | null>>;
  extensionFromStore(input: string): Promise<Result<ExtensionPreview>>;
  extensionConfirm(token: string): Promise<Result<true>>;
  extensionCancel(token: string): void;
  extensionEnable(id: string, enabled: boolean): Promise<void>;
  extensionSetShortcut(id: string, command: string, keys: string): Promise<Result<true>>;
  extensionRemove(id: string): Promise<void>;
  extensionOpen(id: string, which: 'popup' | 'options'): Promise<boolean>;
  /** The address of an extension's popup or options page, to show it as a page inside Kite; null when it has none or is off. */
  extensionPageUrl(id: string, which: 'popup' | 'options' | 'newtab'): Promise<string | null>;
  /** Opens an extension's pop-up as a bubble under the clicked icon (its box in the window's coordinates), or closes it when it is already open. True while one is showing. */
  extensionPopup(id: string, anchor: { x: number; y: number; w: number; h: number }): Promise<boolean>;
  /** The toolbar state of every extension for the tab on screen, and updates to it. */
  extensionActions(): Promise<ExtensionAction[]>;
  onExtensionActions(cb: (v: ExtensionAction[]) => void): () => void;
  /** Clicks an extension's toolbar button for the tab on screen: its pop-up as a bubble under `anchor`, its side panel, or chrome.action.onClicked. */
  extensionClick(id: string, anchor: { x: number; y: number; w: number; h: number }): Promise<ExtensionClick>;
  /** An extension asked for its pop-up (chrome.action.openPopup): show it under its icon. */
  onExtensionPopup(cb: (id: string) => void): () => void;
  /** An extension asked for its side panel (chrome.sidePanel.open). */
  onExtensionSidePanel(cb: (v: { extensionId: string; url: string }) => void): () => void;
  /** An extension closed one of the tabs (chrome.tabs.remove): the page with this webContents id. */
  onClosePage(cb: (webContentsId: number) => void): () => void;
  extensionTabs(model: import('./extensionTabs').TabModel): void;
  onExtensionTabAction(cb: (a: import('./extensionTabs').TabAction) => void): () => void;
  onExtensionHostCall(cb: (call: { seq: number; name: string; args: unknown[] }) => void): () => void;
  extensionHostReply(seq: number, reply: { value?: unknown; error?: string }): void;
  extensionEvents(events: import('./extensionHost').HostEvent[]): void;
  extensionOmnibox(id: string, e: import('./omnibox').OmniboxInputEvent): Promise<{ defaultDescription: string }>;
  onExtensionOmnibox(cb: (u: { id: string; defaultDescription?: string; suggestions?: import('./omnibox').OmniboxSuggestion[] }) => void): () => void;
  /** Resolves once the extensions that are on have finished loading at start-up (each one loaded, or failed to); from then on extensionPageUrl's answers are final. */
  extensionsReady(): Promise<void>;
  /** Checks the Chrome Web Store for newer versions now (Kite also does this a minute after starting, then daily). */
  extensionCheckUpdates(): Promise<Result<import('./extensions').UpdateSummary>>;
  /** Installs a waiting update that asks for more (its `pendingUpdate`). */
  extensionAcceptUpdate(id: string): Promise<Result<true>>;
  /** Keeps the installed version; the next check offers the update again. */
  extensionDismissUpdate(id: string): void;

  // ---- Claude ----
  claudeStatus(): Promise<import('./claude').ClaudeStatus>;
  onClaudeStatus(cb: (v: import('./claude').ClaudeStatus) => void): () => void;
  /** Set up Claude (or make a new key, or turn it off). Resolves to the status afterwards. */
  claudeAct(action: import('./claude').ClaudeAction): Promise<import('./claude').ClaudeStatus>;
  /** The tabs in Claude's Space, whenever they change (null = there is no such Space). */
  setClaudeSpace(view: import('./claude').ClaudeSpaceView): void;
  /** Claude's tools ask for a tab in its Space to be closed or loaded. */
  onClaudeRequest(cb: (v: import('./claude').ClaudeRequest) => void): () => void;

  // ---- Passwords ----
  passwordVaultState(): Promise<import('./passwords').VaultState>;
  onPasswordVaultState(cb: (v: import('./passwords').VaultState) => void): () => void;
  /** Touch ID, then the Passwords page is unlocked until it has been idle for 5 minutes. */
  unlockPasswords(): Promise<import('./passwords').PasswordResult>;
  listPasswords(query?: string): Promise<import('./passwords').PasswordResult<import('./passwords').PasswordAccount[]>>;
  updatePassword(id: string, patch: { username?: string; password?: string }): Promise<import('./passwords').PasswordResult>;
  deletePassword(id: string): Promise<import('./passwords').PasswordResult>;
  /** Touch ID every time. The only call that returns a saved password. */
  revealPassword(id: string): Promise<import('./passwords').PasswordResult<string>>;
  /** Touch ID, then the password goes on the clipboard (cleared after 60 seconds if still there). */
  copyPassword(id: string): Promise<import('./passwords').PasswordResult>;
  /** Fires after any saved login changes (a site saved one, an edit, an import…). */
  onPasswordsChanged(cb: () => void): () => void;
  listNeverSaveSites(): Promise<import('./passwords').PasswordResult<string[]>>;
  removeNeverSaveSite(origin: string): Promise<import('./passwords').PasswordResult>;
  importPasswords(): Promise<import('./passwords').PasswordResult<import('./passwords').ImportSummary>>;
  exportPasswords(): Promise<import('./passwords').PasswordResult<{ count: number }>>;
  // The sign-in offer and the fill suggestions (main/passwords/pages.ts).
  onPasswordOffer(cb: (v: import('./passwords').PasswordOffer) => void): () => void;
  onPasswordOfferClosed(cb: (offerId: string) => void): () => void;
  answerPasswordOffer(offerId: string, answer: 'save' | 'never' | 'dismiss'): void;
  /** A page needs an HTTP sign-in; answer with the name and password, or null to cancel. */
  onAuthRequest(cb: (req: AuthRequest) => void): () => void;
  /** The request went away by itself (its tab closed). */
  onAuthClosed(cb: (id: string) => void): () => void;
  answerAuth(id: string, answer: { user: string; pass: string } | null): void;
  onFillPrompt(cb: (v: import('./passwords').FillPrompt) => void): () => void;
  onFillPromptClosed(cb: (tabId: string) => void): () => void;
  onFillPromptKey(cb: (v: { tabId: string; key: import('./passwords').FillPromptKey }) => void): () => void;
  fillPassword(tabId: string, frameId: number, accountId: string): void;
  fillGeneratedPassword(tabId: string, frameId: number): void;
}

/** One entry of a native menu: a leaf has an id the choice comes back as. */
export interface NativeMenuItem {
  id?: number;
  label?: string;
  disabled?: boolean;
  separator?: boolean;
  submenu?: NativeMenuItem[];
}
