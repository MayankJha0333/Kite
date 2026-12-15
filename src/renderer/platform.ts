// One interface for both the real Electron app and the plain-browser test mode.
// In test mode (no Electron), saving uses localStorage and web pages are simulated.

import type { KiteBridge, OpenRequest } from '@shared/ipc';
import { surface } from './surfaces';
import { fakeFavicon } from './fakePage';
import { listSources, ruleLines, sanitizeShields } from '@shared/shields';
import { webStoreId } from '@shared/extensions';

declare global {
  interface Window {
    kite?: KiteBridge;
    __kiteTest?: TestHooks;
  }
}

type Listener<T> = (v: T) => void;

class Emitter<T> {
  private ls = new Set<Listener<T>>();
  on(fn: Listener<T>) {
    this.ls.add(fn);
    return () => this.ls.delete(fn);
  }
  emit(v: T) {
    this.ls.forEach((fn) => fn(v));
  }
}

/** Hooks that end-to-end tests use to simulate things only Electron can do. */
export interface TestHooks {
  externalUrl(url: string): void;
  shortcut(action: string): void;
  /** A site asks for a name and password (the sign-in sheet), and what the sheet answered. */
  authRequest(req: import('@shared/ipc').AuthRequest): void;
  authAnswers: { id: string; answer: { user: string; pass: string } | null }[];
  /** A saved page opened with Kite from Finder. */
  openFile(url: string): void;
  openRequest(req: OpenRequest): void;
  littleOpened: string[];
  /** Stand in for macOS's native menus: `enabled` makes row menus "pop up" (recorded in `shown`) and pick the leaf labelled `pick`. */
  nativeMenu: { enabled: boolean; shown: import('@shared/ipc').NativeMenuItem[][]; pick: string | null };
  littleMoved: { url: string; spaceId: string | null }[];
  littleArchived(url: string, title: string): void;
  handOver(url: string, spaceId: string | null): void;
  exported: { name: string; text: string }[];
  arcFileText: string | null;
  now: number | null;
  /** How long a simulated page takes to load (ms), so a test can see a page snapshot cover it. */
  loadDelayMs: number;
  /** Simulate switching to another app (false) and back (true). */
  windowFocus(focused: boolean): void;
  /** Floating-video controls: buttons clicked, media commands, drags, and pushing its state. */
  pipFrameActions: string[];
  pipFrameMedia: unknown[];
  pipFrameDrags: string[];
  pipFrameState(v: import('@shared/pipFrame').PipFrameState): void;
  /** Simulate the floating video's "Back to tab". */
  focusTab(tabId: string): void;
  tabMuted(v: { tabId: string; muted: boolean }): void;
  /** What the main process was told or asked (Shields, downloads, extensions, privacy). */
  prefs: import('@shared/ipc').Prefs | null;
  windowButtons: { visible: boolean; x: number; y: number }[];
  windowState(v: { fullscreen: boolean }): void;
  /** Push where the update stands, as the main process would. */
  updateStatus(v: import('@shared/updates').UpdateStatus): void;
  calls: string[];
  /** The box each extension pop-up was asked to open under, in order. */
  popupAnchors: { x: number; y: number; w: number; h: number }[];
  /** Toolbar state of the extensions (badge, title, side panel), as the engine would push it. */
  setExtensionActions(list: import('@shared/ipc').ExtensionAction[]): void;
  /** What a click on an extension's toolbar button answers (default: 'popup' for extensions with a popup, else 'none'). */
  extensionClickAnswer: import('@shared/ipc').ExtensionClick | null;
  /** The extension side panel was asked for (chrome.sidePanel.open). */
  openSidePanel(v: { extensionId: string; url: string }): void;
  /** A newer Kite to pretend exists (see shared/updates.ts). */
  update?: import('@shared/updates').UpdateInfo | null;
  shieldsCount(tabId: string, count: number): void;
  setDownloads(list: import('@shared/downloads').DownloadEntry[]): void;
  downloadDone(entry: import('@shared/downloads').DownloadEntry): void;
  media: import('@shared/downloads').MediaItem[];
  hlsVariants: import('@shared/downloads').HlsVariant[];
  /** What "choose a folder/file" or the store returns next (an error text makes it fail). */
  extensionPreview: import('@shared/extensions').ExtensionPreview | string | null;
  /** The installed extensions, replaced. */
  setExtensions(list: import('@shared/extensions').ExtensionInfo[]): void;
  /** What the next "Check for updates" reports. */
  extensionUpdate: import('@shared/extensions').UpdateSummary;
  /** Page addresses the fake bridge hands out, per extension id. */
  extensionPages: Record<string, { popup?: string; options?: string; newtab?: string }>;
  permissions: import('@shared/ipc').SitePermission[];
}

const STORAGE_KEY = 'kite-state';

function makeWebBridge(): KiteBridge {
  const shortcut = new Emitter<string>();
  const open = new Emitter<OpenRequest>();
  const external = new Emitter<string>();
  const openFile = new Emitter<string>();
  const authAsk = new Emitter<import('@shared/ipc').AuthRequest>();
  const split = new Emitter<{ url: string; sourceTabId: string }>();
  const littleToMain = new Emitter<{ url: string; spaceId: string | null }>();
  const littleArchived = new Emitter<{ url: string; title: string }>();
  const pipState = new Emitter<{ tabId: string; popped: boolean }>();
  const pipFrameState = new Emitter<import('@shared/pipFrame').PipFrameState>();
  const focusTab = new Emitter<string>();
  const tabMuted = new Emitter<{ tabId: string; muted: boolean }>();
  const windowState = new Emitter<{ fullscreen: boolean }>();
  const updateStatus = new Emitter<import('@shared/updates').UpdateStatus>();
  let lastUpdateStatus: import('@shared/updates').UpdateStatus = { kind: 'none' };
  const shieldsCount = new Emitter<{ tabId: string; count: number }>();
  const shieldsStatus = new Emitter<import('@shared/ipc').ShieldsStatus>();
  const downloadsState = new Emitter<import('@shared/downloads').DownloadEntry[]>();
  const downloadDone = new Emitter<import('@shared/downloads').DownloadEntry>();
  const extState = new Emitter<import('@shared/extensions').ExtensionInfo[]>();
  const actionState = new Emitter<import('@shared/ipc').ExtensionAction[]>();
  const sidePanelAsked = new Emitter<{ extensionId: string; url: string }>();
  let actions: import('@shared/ipc').ExtensionAction[] = [];
  const claudeState = new Emitter<import('@shared/claude').ClaudeStatus>();
  let claude: import('@shared/claude').ClaudeStatus = { state: 'off' };
  const permState = new Emitter<import('@shared/ipc').SitePermission[]>();
  let dl: import('@shared/downloads').DownloadEntry[] = [];
  let exts: import('@shared/extensions').ExtensionInfo[] = [];
  const pendingExt = new Map<string, import('@shared/extensions').ExtensionPreview & { storeId?: string }>();
  // Mirrors the main process: on leaving the app, pop out the first target that has a playing video.
  let pipTargets: string[] = [];
  let pipLeft: string | null = null;
  const windowFocus = async (focused: boolean) => {
    if (!focused) {
      if (pipLeft) return;
      for (const id of pipTargets) {
        if (await surface(id)?.popOutVideo()) {
          pipLeft = id;
          pipState.emit({ tabId: id, popped: true });
          return;
        }
      }
    } else if (pipLeft) {
      const id = pipLeft;
      pipLeft = null;
      await surface(id)?.returnVideo();
      pipState.emit({ tabId: id, popped: false });
    }
  };
  const hooks: TestHooks = {
    externalUrl: (u) => external.emit(u),
    shortcut: (a) => shortcut.emit(a),
    authRequest: (r) => authAsk.emit(r),
    authAnswers: [],
    openFile: (u) => openFile.emit(u),
    openRequest: (r) => open.emit(r),
    littleOpened: [],
    nativeMenu: { enabled: false, shown: [], pick: null },
    littleMoved: [],
    littleArchived: (url, title) => littleArchived.emit({ url, title }),
    handOver: (url, spaceId) => littleToMain.emit({ url, spaceId }),
    exported: [],
    arcFileText: null,
    now: null,
    loadDelayMs: 0,
    windowFocus: (f) => void windowFocus(f),
    pipFrameActions: [],
    pipFrameMedia: [],
    pipFrameDrags: [],
    pipFrameState: (v) => pipFrameState.emit(v),
    focusTab: (id) => focusTab.emit(id),
    tabMuted: (v) => tabMuted.emit(v),
    prefs: null,
    windowButtons: [],
    windowState: (v) => windowState.emit(v),
    updateStatus: (v) => {
      lastUpdateStatus = v;
      updateStatus.emit(v);
    },
    calls: [],
    popupAnchors: [],
    setExtensionActions: (list) => {
      actions = list;
      actionState.emit(list);
    },
    extensionClickAnswer: null,
    openSidePanel: (v) => sidePanelAsked.emit(v),
    shieldsCount: (tabId, count) => shieldsCount.emit({ tabId, count }),
    setDownloads: (list) => {
      dl = list;
      downloadsState.emit(dl);
    },
    downloadDone: (e) => downloadDone.emit(e),
    media: [],
    hlsVariants: [],
    extensionPreview: null,
    setExtensions: (list) => {
      exts = list;
      pushExt();
    },
    extensionUpdate: { updated: 0, waiting: 0, failed: 0 },
    extensionPages: {},
    permissions: [],
  };
  const preview = (): import('@shared/ipc').Result<import('@shared/extensions').ExtensionPreview> => {
    const p = hooks.extensionPreview;
    return typeof p === 'string' ? { error: p } : p ? { value: p } : { error: 'Nothing chosen' };
  };
  const pushExt = () => extState.emit([...exts]);
  window.__kiteTest = hooks;
  const platformName = /Mac/i.test(navigator.platform) ? 'darwin' : 'linux';
  return {
    isElectron: true as const, // shape-compatible; check `isElectron` below instead
    platform: new URLSearchParams(location.search).get('platform') ?? platformName,
    async loadState() {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    },
    async saveState(json) {
      localStorage.setItem(STORAGE_KEY, json);
    },
    saveStateSync(json) {
      localStorage.setItem(STORAGE_KEY, json);
      return true;
    },
    execIsolated: async () => null,
    pipEnter: async () => false,
    pipExit: async () => undefined,
    mediaPlaying: async () => false,
    popupMenu: async (items) => {
      const nm = hooks.nativeMenu;
      if (!nm.enabled) return undefined;
      nm.shown.push(items);
      const leaves = (list: import('@shared/ipc').NativeMenuItem[]): import('@shared/ipc').NativeMenuItem[] => list.flatMap((i) => (i.submenu ? leaves(i.submenu) : i.separator ? [] : [i]));
      return leaves(items).find((i) => i.label === nm.pick)?.id ?? null;
    },
    sfSymbol: async () => null,
    debugLog() {},
    pipFrameAction: (a) => void hooks.pipFrameActions.push(a),
    pipFrameMedia: (cmd) => void hooks.pipFrameMedia.push(cmd),
    pipFrameDrag: (phase, edge) => void hooks.pipFrameDrags.push(edge ? `${phase}:${edge}` : phase),
    onPipFrameState: (cb) => pipFrameState.on(cb),
    onFocusTab: (cb) => focusTab.on(cb),
    onVideoSave: () => () => undefined,
    onTabMuted: (cb) => tabMuted.on(cb),
    onDownloadOnlyPage: () => () => undefined,
    setActiveTab: () => undefined,
    setPipTargets: (ids) => {
      pipTargets = [...ids];
    },
    onPipState: (cb) => pipState.on(cb),
    registerPage() {},
    unregisterPage() {},
    setPageScheme() {},
    setShortcuts() {},
    onShortcut: (cb) => shortcut.on(cb),
    onOpen: (cb) => open.on(cb),
    onOpenSplit: (cb) => split.on(cb),
    onExternalUrl: (cb) => external.on(cb),
    onOpenFile: (cb) => openFile.on(cb),
    onLittleToMain: (cb) => littleToMain.on(cb),
    openLittle: (url) => {
      hooks.littleOpened.push(url);
    },
    moveLittleToMain: (url, spaceId) => {
      hooks.littleMoved.push({ url, spaceId });
      littleToMain.emit({ url, spaceId });
    },
    archiveFromLittle: (url, title) => littleArchived.emit({ url, title }),
    onLittleArchived: (cb) => littleArchived.on(cb),
    onLittleInit: () => () => undefined,
    findBrowsers: async () => [],
    readBrowser: async () => ({ bookmarks: [], tabs: { pinned: [], open: [] }, history: [], search: null }),
    importBrowserSecrets: async () => ({ error: 'unavailable' }),
    importBrowserExtensions: async () => ({ installed: 0, failed: 0 }),
    pickArcFile: async () => (hooks.arcFileText ? { path: 'StorableSidebar.json', text: hooks.arcFileText } : null),
    readDefaultArcFile: async () => (hooks.arcFileText ? { path: '~/Library/Application Support/Arc/StorableSidebar.json', text: hooks.arcFileText } : null),
    setDefaultBrowser: async () => true,
    isDefaultBrowser: async () => false,
    recoveredState: async () => null,
    revealBackup() {},
    exportFile: async (name, text) => {
      hooks.exported.push({ name, text });
      return true;
    },
    appInfo: async () => ({ version: __KITE_VERSION__, electron: '', chromium: navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] ?? '', node: '', platform: platformName, arch: '', dataDir: '(browser test mode)', packaged: false }),
    // In the browser test mode there is nothing to update; tests set `hooks.update` to pretend there is.
    checkForUpdate: async () => ({ value: hooks.update ?? null }),
    openUpdate: (url) => void hooks.calls.push(`openUpdate:${url}`),
    updateStatus: async () => lastUpdateStatus,
    onUpdateStatus: (cb) => updateStatus.on(cb),
    restartToUpdate: () => void hooks.calls.push('restartToUpdate'),
    revealData: () => void hooks.calls.push('revealData'),
    printPage: () => void hooks.calls.push('print'),
    capturePage: async (_id, full) => {
      hooks.calls.push(full ? 'captureFull' : 'capture');
      return { value: { path: `/tmp/Capture ${full ? 'full' : 'visible'}.png` } };
    },
    revealCapture: (path) => void hooks.calls.push(`reveal:${path}`),
    savePage: async () => {
      hooks.calls.push('savePage');
      return null;
    },
    pageSource: async (url) => ({ value: { text: `<!doctype html>\n<html>\n  <head><title>${url}</title></head>\n  <body><h1>Simulated source of ${url}</h1></body>\n</html>\n`, status: 200, contentType: 'text/html', truncated: false } }),
    setWindowButtons: (v) => void hooks.windowButtons.push(v),
    onWindowState: (cb) => windowState.on(cb),
    setWindowShell: () => undefined,
    setPrefs: (p) => {
      hooks.prefs = p;
    },
    // In the browser there is no main process: a stand-in that behaves like it.
    shieldsStatus: async () => fakeShieldsStatus(hooks.prefs, 0),
    refreshShields: async () => {
      hooks.calls.push('refreshShields');
      const st = fakeShieldsStatus(hooks.prefs, Date.now());
      shieldsStatus.emit(st);
      return st;
    },
    shieldsPageLog: async () => ({ total: 2, hosts: [{ host: 'stats.doubleclick.net', count: 1 }, { host: 'www.google-analytics.com', count: 1 }] }),
    clearShieldsStats: () => void hooks.calls.push('clearShieldsStats'),
    onShieldsStatus: (cb) => shieldsStatus.on(cb),
    onShieldsCount: (cb) => shieldsCount.on(cb),
    allowHttp: (host) => void hooks.calls.push(`allowHttp:${host}`),
    preconnect: (url) => void hooks.calls.push(`preconnect:${url}`),
    // Browser test mode: a made-up forecast for any place, so the widget can be exercised offline.
    weather: async (place) => {
      const q = place.trim();
      if (!q) return { error: 'Type a place.' };
      if (/^nowhere/i.test(q)) return { error: `Couldn’t find “${q}”.` };
      const day = (i: number) => ({ date: new Date(Date.UTC(2026, 10, 22 + i)).toISOString().slice(0, 10), max: 14 - i, min: 6 - i, code: [1, 3, 61, 0, 2][i] });
      return { value: { place: q.replace(/\b\w/g, (c) => c.toUpperCase()), current: { temp: 12, code: 2, wind: 14 }, daily: [0, 1, 2, 3, 4].map(day), fetchedAt: Date.now() } };
    },
    // Browser test mode: every site has an icon, like real ones do.
    siteIcon: async (url) => {
      hooks.calls.push(`siteIcon:${url}`);
      return /^https?:/.test(url) ? fakeFavicon(url) : null;
    },
    // Browser test mode: the same six phrases for anything, the first being what was typed (which the list drops).
    searchSuggestions: async (query) => {
      hooks.calls.push(`suggest:${query}`);
      return [query.toUpperCase(), ...['near me', 'meaning', 'today', 'news', 'app', 'online'].map((w) => `${query} ${w}`)];
    },
    // Test mode has no network: icons are already inline or not there at all.
    iconPixels: async () => null,
    permissions: async () => hooks.permissions,
    onPermissions: (cb) => permState.on(cb),
    forgetPermission: (site, permission) => {
      hooks.calls.push(`forget:${site ?? '*'}:${permission ?? '*'}`);
      hooks.permissions = hooks.permissions.filter((p) => !((!site || p.site === site) && (!permission || p.permission === permission)));
      permState.emit(hooks.permissions);
    },
    clearData: async (what, site) => void hooks.calls.push(`clear:${site ?? '*'}:${Object.entries(what).filter(([, v]) => v).map(([k]) => k).join('+')}`),
    downloads: async () => dl,
    onDownloads: (cb) => downloadsState.on(cb),
    onDownloadDone: (cb) => downloadDone.on(cb),
    downloadLink: async (url) => {
      hooks.calls.push(`downloadLink:${url}`);
      return /^https?:\/\//i.test(url) ? null : 'That isn’t a web address.';
    },
    downloadAction: async (action, id) => {
      hooks.calls.push(`download:${action}:${id ?? ''}`);
      if (action === 'clear') dl = dl.filter((d) => d.state === 'progressing' || d.state === 'paused');
      else if (action === 'remove' || action === 'trash') dl = dl.filter((d) => d.id !== id);
      else dl = dl.map((d) => (d.id !== id ? d : action === 'pause' ? { ...d, state: 'paused' as const } : action === 'resume' ? { ...d, state: 'progressing' as const } : action === 'cancel' ? { ...d, state: 'cancelled' as const } : d));
      downloadsState.emit(dl);
      return null;
    },
    pageMedia: async () => hooks.media,
    downloadMedia: (_id, url) => void hooks.calls.push(`media:${url}`),
    hlsVariants: async () => ({ value: hooks.hlsVariants }),
    downloadHls: (_id, url) => void hooks.calls.push(`hls:${url}`),
    extensions: async () => exts,
    onExtensions: (cb) => extState.on(cb),
    extensionPick: async () => {
      const r = preview();
      if (r.value) pendingExt.set(r.value.token, r.value);
      return hooks.extensionPreview === null ? { value: null } : r;
    },
    extensionFromStore: async (input) => {
      const r = preview();
      if (r.value) pendingExt.set(r.value.token, { ...r.value, storeId: webStoreId(input) || undefined });
      return r;
    },
    extensionConfirm: async (token) => {
      const p = pendingExt.get(token);
      if (!p) return { error: 'That install is no longer waiting.' };
      pendingExt.delete(token);
      const { token: _t, ...rest } = p;
      exts = [...exts, { ...rest, id: `x-${exts.length + 1}`, enabled: true, installedAt: Date.now() }];
      pushExt();
      return { value: true };
    },
    extensionCancel: (token) => void pendingExt.delete(token),
    extensionEnable: async (id, enabled) => {
      exts = exts.map((x) => (x.id === id ? { ...x, enabled } : x));
      pushExt();
    },
    extensionRemove: async (id) => {
      exts = exts.filter((x) => x.id !== id);
      pushExt();
    },
    extensionOpen: async (id, which) => {
      hooks.calls.push(`extOpen:${id}:${which}`);
      return true;
    },
    extensionsReady: async () => undefined,
    extensionActions: async () => actions,
    onExtensionActions: (cb) => actionState.on(cb),
    extensionClick: async (id, anchor) => {
      const answer = hooks.extensionClickAnswer ?? (exts.find((x) => x.id === id)?.hasPopup ? 'popup' : 'none');
      // A click that opens a pop-up is recorded as one, the same as extensionPopup below.
      hooks.calls.push(answer === 'popup' ? `extPopup:${id}` : `extClick:${id}`);
      if (answer === 'popup') hooks.popupAnchors.push(anchor);
      return answer;
    },
    onExtensionPopup: () => () => undefined,
    onExtensionSidePanel: (cb) => sidePanelAsked.on(cb),
    onClosePage: () => () => undefined,
    extensionTabs: () => undefined,
    onExtensionTabAction: () => () => undefined,
    onExtensionHostCall: () => () => undefined,
    extensionHostReply: () => undefined,
    extensionEvents: () => undefined,
    extensionOmnibox: async () => ({ defaultDescription: '' }),
    onExtensionOmnibox: () => () => undefined,
    extensionPopup: async (id, anchor) => {
      hooks.calls.push(`extPopup:${id}`);
      hooks.popupAnchors.push(anchor);
      return true;
    },
    extensionPageUrl: async (id, which) => (exts.find((x) => x.id === id)?.enabled ? hooks.extensionPages[id]?.[which] ?? null : null),
    extensionCheckUpdates: async () => ({ value: hooks.extensionUpdate }),
    extensionSetShortcut: async (id, command, keys) => {
      exts = exts.map((x) => (x.id === id ? { ...x, shortcuts: (x.shortcuts ?? []).map((c) => (c.name === command ? { ...c, keys } : c)) } : x));
      pushExt();
      return { value: true };
    },
    extensionAcceptUpdate: async (id) => {
      const p = exts.find((x) => x.id === id)?.pendingUpdate;
      if (!p) return { error: 'That update is no longer waiting.' };
      exts = exts.map((x) => (x.id === id ? { ...x, version: p.version, pendingUpdate: undefined, updatedAt: Date.now() } : x));
      pushExt();
      return { value: true };
    },
    extensionDismissUpdate: (id) => {
      exts = exts.map((x) => (x.id === id ? { ...x, pendingUpdate: undefined } : x));
      pushExt();
    },
    // The plain-browser build has no vault.
    passwordVaultState: async () => 'unavailable',
    onPasswordVaultState: () => () => undefined,
    unlockPasswords: noPasswords,
    listPasswords: noPasswords,
    updatePassword: noPasswords,
    deletePassword: noPasswords,
    revealPassword: noPasswords,
    copyPassword: noPasswords,
    onPasswordsChanged: () => () => undefined,
    listNeverSaveSites: noPasswords,
    removeNeverSaveSite: noPasswords,
    importPasswords: noPasswords,
    exportPasswords: noPasswords,
    onPasswordOffer: () => () => undefined,
    onPasswordOfferClosed: () => () => undefined,
    answerPasswordOffer() {},
    onAuthRequest: (cb) => authAsk.on(cb),
    onAuthClosed: () => () => undefined,
    answerAuth: (id, answer) => void hooks.authAnswers.push({ id, answer }),
    onFillPrompt: () => () => undefined,
    onFillPromptClosed: () => () => undefined,
    onFillPromptKey: () => () => undefined,
    fillPassword() {},
    fillGeneratedPassword() {},
    claudeStatus: async () => claude,
    onClaudeStatus: (cb) => claudeState.on(cb),
    claudeAct: async (action) => {
      claude = action === 'off' ? { state: 'off' } : { state: 'on', url: 'http://127.0.0.1:4777/mcp', addCommand: 'claude mcp add --transport http --scope user kite http://127.0.0.1:4777/mcp --header "Authorization: Bearer 0"', cli: 'missing', lastCallAt: null };
      claudeState.emit(claude);
      return claude;
    },
    setClaudeSpace() {},
    onClaudeRequest: () => () => undefined,
  };
}

const noPasswords = async (): Promise<{ ok: false; code: 'unavailable' }> => ({ ok: false, code: 'unavailable' });

export const isElectron = typeof window !== 'undefined' && !!window.kite;
/** Tests in a plain browser can ask for the desktop app's layout with ?chrome=electron. */
export const desktopChrome = isElectron || new URLSearchParams(location.search).get('chrome') === 'electron';
export const bridge: KiteBridge = window.kite ?? makeWebBridge();
export const isMac = bridge.platform === 'darwin';
const modeParam = new URLSearchParams(location.search).get('mode');
export const mode: 'main' | 'little' | 'pip' = modeParam === 'little' ? 'little' : modeParam === 'pip' ? 'pip' : 'main';

/** Current time; tests can freeze/advance it. */
export function now(): number {
  return window.__kiteTest?.now ?? Date.now();
}

/** Browser stand-in for the main process's Shields status. */
function fakeShieldsStatus(prefs: import('@shared/ipc').Prefs | null | undefined, updatedAt: number): import('@shared/ipc').ShieldsStatus {
  const sh = sanitizeShields(prefs?.shields);
  const sources = listSources(sh, ['en']);
  const lists = Object.fromEntries(sources.map((s, i) => [s.id, { updatedAt, rules: updatedAt ? 1000 * (i + 1) : 0 }]));
  const user = ruleLines(sh.userRules);
  const invalid = user.filter((l) => /^\s*\$\$|^[^#|@/a-z0-9*.$-]/i.test(l));
  return {
    source: updatedAt ? 'full' : 'builtin',
    updatedAt,
    updating: false,
    lists,
    rules: Object.values(lists).reduce((a, l) => a + l.rules, 0) + user.length - invalid.length,
    userRules: { count: user.length - invalid.length, invalid },
    blocked: { total: 1234, since: Date.UTC(2026, 10, 1) },
    scriptlets: !!updatedAt,
    languages: ['en'],
  };
}
