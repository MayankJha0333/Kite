// Kite's Electron main process: windows, saving, and keeping web pages in check.

import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  components,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  screen,
  session,
  shell,
  webContents as allWebContents,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type WebContents,
  nativeImage,
} from 'electron';
import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchSuggestions } from './searchSuggestions';
import { findSiteIcon, type IconFetch } from './siteIcons';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Storage } from './storage';
import { extensionUrlOwner } from '../shared/extensions';
import { ARC_TRAFFIC_LIGHTS } from '../shared/arcLayout';
import { DEFAULT_SHELL, encodeShell, parseShell, pickShell, shellHex } from '../shared/shellColor';
import { sfSymbol, SYMBOL_SCALES, SYMBOL_WEIGHTS, type SymbolScale, type SymbolWeight } from './sfSymbols';
import { findAction, isTextEditingShortcut, toAccelerator, type KeyLike } from '../shared/shortcuts';
import { LITTLE_ACTIONS, type OpenRequest } from '../shared/ipc';
import { isHtmlFile, isLocalPage } from './localPage';
import { hostOf } from '../shared/url';
import { describePipWindows, findPipWindow, mouseButtonDown, ignoreMouseOnPipWindow, rejoinDesktops, inspectPipWindow, keepKiteInactiveOnClick, keepPipWindowIgnoringMouse, moveKeyboardOffPipWindow, poppingOut, roundPipWindowIfSafe, floatPipWindowsSoon, frameStep, installVideoPanelHooks, setPipWindowFrame } from './macWindows';
import { createPipFrame } from './pipFrame';
import { PIP_FRAME_ACTIONS, RESIZE_EDGES, savedMotion, type PipFrameAction, type ResizeEdge } from '../shared/pipFrame';
import { isPipMediaCommand, isThumb, MEDIA_STATE_SCRIPT, pipMediaScript, PIP_MUTE_VIDEO_SCRIPT, PIP_REENTER_SCRIPT, PIP_THUMB_SCRIPT, PIP_TO_MINI_SCRIPT, PIP_UNMUTE_VIDEO_SCRIPT } from '../shared/pip';
import { createNetwork } from './network';
import { createDownloads } from './downloads';
import { createExtensions } from './extensions';
import { createExtensionPopups, type ExtensionPopups } from './extensionPopup';
import { createExtensionEngine, type ExtensionEngine } from './extensionEngine';
import { createAlarms } from './extensionApis/alarms';
import { createNativeMessaging } from './extensionApis/nativeMessaging';
import { createTabs } from './extensionApis/tabs';
import { createWindowApis } from './extensionApis/window';
import { createDownloadsApi } from './extensionApis/downloads';
import { createDevice } from './extensionApis/device';
import { createOmnibox } from './extensionApis/omnibox';
import { omniboxEvent } from '@shared/omnibox';
import { createSettings } from './extensionApis/settings';
import { createDebugger } from './extensionApis/debugger';
import { createBrowsingData } from './extensionApis/browsingData';
import { createPermissions } from './permissions';
import { setupPasswords } from './passwords';
import { setupPagePasswords } from './passwords/pages';
import { createTestCipher } from './passwords/testCipher';
import { keychainCipher } from './passwords/keychain';
import { askMacOwner, cancelMacOwnerPrompt } from './passwords/macAuth';
import { Vault } from './passwords/vault';
import { checkForUpdate, downloadInPlace, restartToUpdate } from './updates';
import { pollUntil } from './poll';
import { isUpdateUrl, type UpdateInfo, type UpdateStatus } from '../shared/updates';
import { setupClaude } from './claude';
import { setupBrowserImport } from './browserImport';
import { clientHints } from './clientHints';
import { DEFAULT_PARTITION, isKitePartition, partitionForSpace } from '../shared/profiles';
import { defaultShields, sanitizeShields, siteKey } from '../shared/shields';
import { directVideoUrl, videoChoices, type VideoChoice } from '../shared/videoBar';
import type { AppInfo, ClearWhat, NativeMenuItem, Prefs, Result } from '../shared/ipc';
import type { TabModel } from '../shared/extensionTabs';
import type { HostEvent } from '../shared/extensionHost';
import { DEFAULT_SHORTCUTS } from '../shared/defaults';
import { reservedShortcuts } from '../shared/settings';
import { MEDIA_PLAYING_SCRIPT, MEDIA_TRACKER_SCRIPT, PIP_CLOSE_SCRIPT, PIP_ENTER_SCRIPT, PIP_EXIT_SCRIPT, pipPopped } from '../shared/pip';

const isMac = process.platform === 'darwin';
const devUrl = process.env.KITE_DEV_URL;
const userDataOverride = process.env.KITE_USER_DATA;
if (userDataOverride) app.setPath('userData', userDataOverride);
// Pages see Chrome's user agent with Kite named at the end, the way Edge adds Edg/. Not Electron:
// sites that refuse embedded browsers turn it away on that word. Not Chrome's alone either: Google's
// sign-in rejects a browser that claims to be Chrome and isn't ("This browser or app may not be secure").
app.userAgentFallback = `${app.userAgentFallback.replace(/\s(?:Kite|kite-browser|Electron)\/\S+/g, '')} Kite/${app.getVersion()}`;
// Tests save downloads into a throwaway folder instead of your real Downloads.
if (process.env.KITE_TEST && process.env.KITE_DOWNLOADS) app.setPath('downloads', process.env.KITE_DOWNLOADS);

// Chromium opens a floating video with its own title over a black shade: for 5 seconds on sites you watch
// a lot, for good on others. Kite's controls name the site, so the shade is never shown.
app.commandLine.appendSwitch('enable-features', [app.commandLine.getSwitchValue('enable-features'), 'VideoPipForceTrustedForMediaPlaybackForTesting'].filter(Boolean).join(','));

const PARTITION = DEFAULT_PARTITION;
/** Tests can run in the background: windows appear without taking focus from what you're doing. */
const quiet = !!process.env.KITE_TEST && !!process.env.KITE_TEST_QUIET;
const present = (win: BrowserWindow) => (quiet ? win.showInactive() : win.show());
const isWebUrl = (u: string) => /^https?:\/\//i.test(u);

let storage: Storage;
let claude: ReturnType<typeof setupClaude> | undefined;
let vault: Vault | null = null;
let passwords: ReturnType<typeof setupPasswords> | null = null;
let mainWindow: BrowserWindow | null = null;
const littleWindows = new Set<BrowserWindow>();
/** webContents id of a web page → the tab it belongs to + the window hosting it. */
const pages = new Map<number, { tabId: string; host: WebContents }>();
let shortcuts: Record<string, string> = {};
let littleHotkey = '';
const pendingExternal: string[] = [];

function rendererUrl(query = ''): string {
  // Tests start on new profiles all the time; they get the first run only when they ask for it.
  if (process.env.KITE_TEST) query += `${query ? '&' : '?'}firstrun=${process.env.KITE_FIRST_RUN ? 1 : 0}`;
  if (devUrl) return `${devUrl}${query}`;
  return `file://${join(__dirname, '../renderer/index.html')}${query}`;
}

// ---- Cookie jars, Shields, downloads, extensions, permissions --------------------

let prefs: Prefs = { shields: defaultShields(), httpsOnly: true, sendGpc: true, askWhereToSave: false, downloadConnections: 8, searchSuggestions: false, searchEngine: '', videoDownloadBar: true };
function readPrefs(raw: unknown): Prefs {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const bool = (k: keyof Prefs, d: boolean) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : d);
  const conns = Number(o.downloadConnections);
  const engine = typeof o.searchEngine === 'string' && o.searchEngine.length < 2048 ? o.searchEngine : '';
  return {
    shields: sanitizeShields(o.shields),
    httpsOnly: bool('httpsOnly', true),
    sendGpc: bool('sendGpc', true),
    askWhereToSave: bool('askWhereToSave', false),
    downloadConnections: Number.isInteger(conns) ? Math.max(1, Math.min(16, conns)) : 8,
    searchSuggestions: bool('searchSuggestions', false),
    searchEngine: engine,
    videoDownloadBar: bool('videoDownloadBar', true),
  };
}

/** The colour scheme a page was asked to show (see 'page:scheme'). */
const schemes = new Map<number, 'light' | 'dark' | null>();
async function applyScheme(wc: WebContents): Promise<void> {
  const want = schemes.get(wc.id) ?? null;
  const dbg = wc.debugger;
  try {
    if (!dbg.isAttached()) {
      if (!want) return;
      dbg.attach('1.3');
      // Whoever detaches it (Claude's tools finishing with the tab), the choice is put back.
      dbg.once('detach', () => setTimeout(() => !wc.isDestroyed() && void applyScheme(wc), 50));
    }
    await dbg.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: want ?? '' }] });
  } catch (err) {
    debugLog(`page scheme: ${(err as Error).message}`);
  }
}

/** Every web page Kite shows (webviews and the popups they open), by webContents id. */
const webPages = new Set<number>();
/**
 * Sites that refuse a browser naming Kite. Netflix stops playback with "Your Netflix session has
 * expired" (M7111-1957); they are told Kite is Chrome, in the user agent and the hints.
 */
const PLAIN_UA_SITES = ['netflix.com'];
const isPlainSite = (url: string) => {
  const host = hostOf(url);
  return !!host && PLAIN_UA_SITES.some((s) => host === s || host.endsWith(`.${s}`));
};
const userAgentFor = (url: string) => (isPlainSite(url) ? app.userAgentFallback.replace(/\sKite\/\S+/, '') : app.userAgentFallback);
/** Pages are told the browser is Kite, built on Chromium (navigator.userAgentData, Sec-CH-UA). */
const hints = clientHints(userAgentFor, isPlainSite, (m) => debugLog(m));
/** The tab the main window shows, and the last website tab shown (Kite's own tab ids), as its UI reports them. */
let shownTab: string | null = null;
let shownSite: string | null = null;
/** The live web page of one of the main window's tabs (a tab's earlier pages are skipped), or 0. */
const pageOfTab = (tabId: string | null) => {
  for (const [wcId, page] of pages) {
    if (!tabId || page.tabId !== tabId || page.host !== mainWindow?.webContents) continue;
    const wc = allWebContents.fromId(wcId);
    if (wc && !wc.isDestroyed()) return wc.getURL().startsWith('chrome-extension:') ? 0 : wcId;
  }
  return 0;
};
/**
 * The tab extensions are told is active, as a webContents id: the one on screen, or, while an
 * extension's own page is the tab on screen, the website you were on before it. 0 when there is none.
 */
const activeTabId = () => pageOfTab(shownTab) || pageOfTab(shownSite);
/** Kite's cookie jars that are in use: partition name → session. */
const jars = new Map<string, Electron.Session>();
const toMain = (channel: string, payload: unknown) => {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) mainWindow.webContents.send(channel, payload);
};
let network: ReturnType<typeof createNetwork>;
let downloads: ReturnType<typeof createDownloads>;
let extensions: ReturnType<typeof createExtensions>;
let extensionPopups: ExtensionPopups;
let engine: ExtensionEngine;
let nativeMessaging: ReturnType<typeof createNativeMessaging>;
let extensionTabs: ReturnType<typeof createTabs>;
let windowApis: ReturnType<typeof createWindowApis>;
let omnibox: ReturnType<typeof createOmnibox>;
let extensionDownloads: ReturnType<typeof createDownloadsApi>;
let extensionSettings: ReturnType<typeof createSettings>;
let permissions: ReturnType<typeof createPermissions>;

function setupFeatures() {
  const dir = app.getPath('userData');
  network = createNetwork({
    dir: join(dir, 'shields'),
    prefs: () => prefs,
    isPage: (id) => webPages.has(id),
    onCount: (wcId, count) => {
      const p = pages.get(wcId);
      if (p && !p.host.isDestroyed()) p.host.send('shields-count', { tabId: p.tabId, count });
    },
    onStatus: (st) => toMain('shields-status', st),
    log: debugLog,
    workerFile: join(__dirname, 'shieldsWorker.cjs'),
    // Tests serve the filter lists from a local site, so nothing touches the internet.
    rewriteListUrl: process.env.KITE_TEST && process.env.KITE_TEST_FILTERS ? (_url, id) => `${process.env.KITE_TEST_FILTERS}/${id}.txt` : undefined,
  });
  downloads = createDownloads({
    dir,
    ask: () => prefs.askWhereToSave,
    connections: () => prefs.downloadConnections,
    session: (partition) => ensureJar(partition),
    window: () => focusedAppWindow(),
    onChange: (list) => {
      toMain('downloads-state', list);
      extensionDownloads?.changed(list);
    },
    onDone: (entry) => {
      toMain('download-done', entry);
      const update = updateDownloads.get(entry.url);
      if (update && entry.state === 'completed') void updateDownloaded(update, entry.path);
    },
    trusted: (chain) => chain.some((u) => updateDownloads.has(u)),
    onDownloadOnlyPage: (wc) => {
      // A page that turned into a download never finished loading, so it isn't registered yet: its window finds the tab by page id.
      const host = pages.get(wc.id)?.host ?? wc.hostWebContents;
      if (host && !host.isDestroyed()) host.send('download-only-page', wc.id);
    },
    log: debugLog,
  });
  const openFromExtension = (url: string) => {
    const win = ensureMainWindow();
    sendOpen(win.webContents, { url, disposition: 'new-tab', sourceTabId: null });
    present(win);
  };
  engine = createExtensionEngine({
    quiet: () => quiet,
    pageOf: (wcId) => pages.get(wcId),
    activePage: activeTabId,
    openTab: openPageTab,
    closePage: (wc) => pages.get(wc.id)?.host.send('close-page', wc.id),
    focusPage: (wc) => {
      const page = pages.get(wc.id);
      if (page) page.host.send('focus-tab', page.tabId);
    },
    createWindow: (url) => createLittleWindow(url && isWebUrl(url) ? url : 'kite://new'),
    mainWindow: () => mainWindow,
    kiteId: (engineId) => extensions?.kiteIdOf(engineId),
    showPopup: (kiteId, url, engineId, anchor) => extensionPopups.toggle(kiteId, url, engineId, anchor),
    popupRequested: (kiteId) => toMain('ext-open-popup', kiteId),
    defaultSession: () => ensureJar(PARTITION),
    dnr: (eid, method, args) => network.dnr.handle(eid, method, args),
    push: toMain,
    log: debugLog,
  });
  engine.setLookup((id) => allWebContents.fromId(id) ?? null);
  const alarms = createAlarms({ file: join(dir, 'extension-alarms.json'), emit: engine.emit });
  engine.register(alarms.apis);
  nativeMessaging = createNativeMessaging({ emit: engine.emit, userData: () => dir, log: debugLog });
  engine.register(nativeMessaging.apis);
  engine.register({ 'commands.getAll': { run: ({ eid }) => extensions.commandsForEngine(eid) } });
  extensionTabs = createTabs({
    emit: engine.emit,
    pageOf: (kiteId) => {
      for (const [wcId, p] of pages) {
        const wc = p.tabId === kiteId ? allWebContents.fromId(wcId) : undefined;
        if (wc && !wc.isDestroyed()) return wc;
      }
      return null;
    },
    kiteIdOf: (wcId) => pages.get(wcId)?.tabId,
    details: engine.tabDetails,
    store: engine.tabStore,
    changed: engine.tabChanged,
    session: (partition) => jars.get(partition),
  });
  engine.register(extensionTabs.apis);
  engine.setTabDetails(extensionTabs.assign);
  extensionDownloads = createDownloadsApi({
    emit: engine.emit,
    list: () => downloads.list(),
    act: (action, id) => downloads.act(action, id),
    start: (from, url, opts) => downloads.downloadFor(from, url, opts),
    showFolder: () => void shell.openPath(app.getPath('downloads')),
    fileIcon: async (path, size) => (await app.getFileIcon(path, { size })).toDataURL(),
  });
  engine.register(extensionDownloads.apis);
  windowApis = createWindowApis({ window: () => ensureMainWindow().webContents, emit: engine.emit });
  engine.register(windowApis.apis);
  const withPermission = (permission: string) => [
    ...new Set(
      [...jars.values()]
        .flatMap((ses) => ses.extensions.getAllExtensions())
        .filter((e) => [e.manifest.permissions, e.manifest.optional_permissions].some((l) => Array.isArray(l) && l.includes(permission)))
        .map((e) => e.id),
    ),
  ];
  const device = createDevice({ emit: engine.emit, withPermission });
  engine.register(device.apis);
  extensionSettings = createSettings({ file: join(dir, 'extension-settings.json'), emit: engine.emit, withPermission, sessions: () => [...jars.values()], pages: () => allWebContents.getAllWebContents(), log: debugLog });
  engine.register(extensionSettings.apis);
  const extensionDebugger = createDebugger({ emit: engine.emit, pageFor: extensionTabs.pageFor, awake: extensionTabs.awake });
  engine.register(extensionDebugger.apis);
  engine.register(
    createBrowsingData({
      sessions: () => [...jars.values()],
      history: (since) => windowApis.ask('history.deleteRange', [{ startTime: since, endTime: Date.now() + 1 }]),
      downloads: async (since) => {
        for (const d of downloads.list()) if (d.startedAt >= since && d.state !== 'progressing' && d.state !== 'paused') await downloads.act('remove', d.id);
      },
    }).apis,
  );
  omnibox = createOmnibox({
    emit: engine.emit,
    show: ({ eid, ...rest }) => {
      const id = extensions.kiteIdOf(eid);
      if (id) toMain('ext-omnibox', { id, ...rest });
    },
  });
  engine.register(omnibox.apis);
  engine.register({
    'runtime.setUninstallURL': { run: ({ eid, args }) => extensions.setUninstallUrl(eid, typeof args[0] === 'string' ? args[0] : '') },
    'runtime.requestUpdateCheck': { run: ({ eid }) => extensions.updateStatus(eid) },
  });
  extensions = createExtensions({
    unpackerFile: join(__dirname, 'unpackWorker.cjs'),
    dir,
    isMac,
    kiteShortcuts: () => [...Object.values({ ...DEFAULT_SHORTCUTS, ...shortcuts }), ...Object.keys(reservedShortcuts(isMac))],
    sessions: () => [...jars.values()],
    defaultSession: () => ensureJar(PARTITION),
    quiet: () => quiet,
    openUrl: openFromExtension,
    loaded: (ses, eid, why) => {
      engine.loaded(ses, eid, why);
      alarms.started(eid);
      if (withPermission('idle').includes(eid)) device.watch();
      // Its declarativeNetRequest rules (static rulesets, and dynamic rules saved last time) start blocking.
      const ext = ses.extensions.getExtension(eid);
      if (ext) void network.dnr.load(ses, { id: eid, path: ext.path, version: ext.version, dataDir: join(dir, 'extension-rules', eid) }).catch((err) => debugLog(`dnr: ${eid}: ${(err as Error).message}`));
    },
    unloaded: (ses, eid) => {
      engine.unloaded(ses, eid);
      network.dnr.unload(ses, eid);
      nativeMessaging.unloaded(eid);
      extensionDebugger.unloaded(eid);
    },
    removed: (eid) => {
      alarms.forget(eid);
      extensionSettings.forget(eid);
    },
    onChange: (list) => {
      extensionPopups?.closeUnless((id) => list.some((x) => x.id === id && x.enabled));
      toMain('extensions-state', list);
    },
    log: debugLog,
  });
  extensionPopups = createExtensionPopups({ parent: () => mainWindow, session: () => ensureJar(PARTITION), quiet: () => quiet, openUrl: openFromExtension });
  // Store extensions update themselves: a minute after start (not while the window is still opening), then daily.
  if (!process.env.KITE_TEST) {
    const updateExtensions = () => void extensions.checkUpdates().catch((err) => debugLog(`extensions: update check failed: ${(err as Error).message}`));
    setTimeout(updateExtensions, 60_000).unref();
    setInterval(updateExtensions, 24 * 60 * 60 * 1000).unref();
  }
  permissions = createPermissions({
    dir,
    windowFor: (wc) => BrowserWindow.fromWebContents(pages.get(wc.id)?.host ?? wc) ?? mainWindow ?? undefined,
    onChange: (list) => toMain('permissions-state', list),
  });
}

/** Get a cookie jar ready the first time it is used: blocking, downloads, permissions, extensions. */
function ensureJar(partition: string): Electron.Session {
  let ses = jars.get(partition);
  if (ses) return ses;
  ses = session.fromPartition(partition);
  jars.set(partition, ses);
  network.attach(ses);
  // Shields' page fixes, in every frame at document start (see pagePreload.ts).
  ses.registerPreloadScript({ type: 'frame', id: 'kite-shields', filePath: join(__dirname, 'pagePreload.cjs') });
  // Extensions: the Chrome APIs Electron leaves out, in their pages and background workers.
  for (const type of ['frame', 'service-worker'] as const)
    ses.registerPreloadScript({ type, id: `kite-extensions-${type}`, filePath: join(__dirname, 'extensionPreload.cjs'), includeGlobs: ['chrome-extension://*'] });
  // The extension engine registers its own preloads after Kite's: the engine freezes `chrome` once it has
  // filled it in, so Kite's stand-ins (and what the engine builds on) must already be there.
  engine.attach(ses);
  extensionSettings.applyToSession(ses);
  for (const type of ['frame', 'service-worker'] as const)
    ses.registerPreloadScript({ type, id: `kite-extensions-late-${type}`, filePath: join(__dirname, 'extensionPreload-late.cjs'), includeGlobs: ['chrome-extension://*'] });
  // An extension's background worker asking Kite for something (see extensionPreload.ts).
  const workers = new WeakSet<Electron.ServiceWorkerMain>();
  ses.serviceWorkers.on('running-status-changed', ({ versionId }) => {
    const worker = ses!.serviceWorkers.getWorkerFromVersionID(versionId);
    // Any extension's worker in Kite's own sessions: it can start before Kite has noted the extension's id.
    if (!worker || workers.has(worker) || !worker.scope.startsWith('chrome-extension://')) return;
    workers.add(worker);
    const eid = extensionUrlOwner(worker.scope);
    worker.ipc.handle('ext:api', (_e, name: unknown, args: unknown) => engine.callApi(ses!, eid, String(name), Array.isArray(args) ? args : [], { worker }));
  });
  downloads.attach(ses, partition);
  permissions.attach(ses);
  const attached = extensions.attach(ses);
  if (partition === PARTITION) extensionsLoaded = attached.catch(() => undefined);
  return ses;
}
/** Settles once the extensions that are on have loaded (or failed to) in the shared cookie jar, at start-up. */
let extensionsLoaded: Promise<void> = Promise.resolve();
const partitionOf = (ses: Electron.Session) => [...jars].find(([, s]) => s === ses)?.[0] ?? PARTITION;

/** Erase the data of isolated Spaces that no longer exist (runs at startup, before any page loads). */
function removeOrphanJars(state: unknown) {
  try {
    const spaces = ((state as { spaces?: { id: string; isolated?: boolean }[] })?.spaces ?? []).filter((s) => s && typeof s.id === 'string');
    const used = new Set(spaces.map((s) => partitionForSpace(s).replace(/^persist:/, '').toLowerCase()));
    const dir = join(app.getPath('userData'), 'Partitions');
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (!/^kite-space-/i.test(name) || used.has(name.toLowerCase())) continue;
      rmSync(join(dir, name), { recursive: true, force: true });
      debugLog(`profiles: erased data of removed Space jar ${name}`);
    }
  } catch (err) {
    debugLog(`profiles: cleanup failed: ${(err as Error).message}`);
  }
}

async function clearData(what: ClearWhat, site?: string) {
  const host = site ? siteKey(site) : '';
  if (site && !host) return;
  for (const ses of jars.values()) {
    if (!host) {
      const storages = [...(what.cookies ? ['cookies' as const] : []), ...(what.storage ? (['localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'filesystem', 'shadercache'] as const) : [])];
      if (storages.length) await ses.clearStorageData({ storages: [...storages] });
      if (what.cache) await ses.clearCache();
      continue;
    }
    if (what.cookies) {
      for (const c of await ses.cookies.get({})) {
        const d = (c.domain ?? '').replace(/^\./, '');
        if (d !== host && !d.endsWith(`.${host}`) && !host.endsWith(`.${d}`)) continue;
        await ses.cookies.remove(`http${c.secure ? 's' : ''}://${d}${c.path ?? '/'}`, c.name).catch(() => undefined);
      }
    }
    if (what.storage) for (const origin of [`https://${host}`, `https://www.${host}`, `http://${host}`]) await ses.clearStorageData({ origin, storages: ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'filesystem'] }).catch(() => undefined);
    if (what.cache) await ses.clearCache();
  }
}

/** Only Kite's own UI may use Kite's private messages — never a web page. */
function fromKite(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url ?? '';
  if (devUrl) return url.startsWith(devUrl);
  return url.startsWith(`file://${join(__dirname, '../renderer/index.html')}`);
}

function baseWebPreferences(): Electron.WebPreferences {
  return {
    preload: join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webviewTag: true,
    spellcheck: true,
  };
}

/** Kite's own windows must never be navigated away from Kite (e.g. by dropping a link on them). */
function lockKiteWindow(win: BrowserWindow) {
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

/** Where the main window was left: its normal size and place, and whether it was maximized or full screen. */
interface SavedWindow {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
  fullscreen: boolean;
}
const windowFile = () => join(app.getPath('userData'), 'window.json');
/** Tests start at the default size, unless one asks to see the window remembered (KITE_TEST_WINDOW_STATE). */
const remembersWindow = !process.env.KITE_TEST || !!process.env.KITE_TEST_WINDOW_STATE;

/** The saved window, if it still fits on a screen that is connected (at least 100 x 100 of it showing). */
function readWindowState(): SavedWindow | null {
  if (!remembersWindow) return null;
  try {
    const raw = JSON.parse(readFileSync(windowFile(), 'utf8')) as Partial<SavedWindow>;
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
    const [x, y, width, height] = [n(raw.x), n(raw.y), n(raw.width), n(raw.height)];
    if (x === null || y === null || width === null || height === null || width < 720 || height < 480 || width > 20000 || height > 20000) return null;
    const area = screen.getDisplayMatching({ x, y, width, height }).workArea;
    const shownW = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const shownH = Math.min(y + height, area.y + area.height) - Math.max(y, area.y);
    if (shownW < 100 || shownH < 100) return null;
    return { x, y, width, height, maximized: raw.maximized === true, fullscreen: raw.fullscreen === true };
  } catch {
    return null;
  }
}

function keepWindowState(win: BrowserWindow) {
  if (!remembersWindow) return;
  const save = () => {
    if (win.isDestroyed()) return;
    const b = win.getNormalBounds();
    try {
      writeFileSync(windowFile(), JSON.stringify({ ...b, maximized: win.isMaximized(), fullscreen: win.isFullScreen() } satisfies SavedWindow));
    } catch {
      /* the window is only a convenience */
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const) win.on(ev as 'resize', soon);
  win.on('close', () => {
    clearTimeout(timer);
    save();
  });
}

const shellFile = () => join(app.getPath('userData'), 'shell.json');

/** The saved Space's frame colour: what the window is filled with before the page has painted. */
function readShell(): string {
  if (!remembersWindow) return DEFAULT_SHELL;
  try {
    const saved = parseShell(JSON.parse(readFileSync(shellFile(), 'utf8')));
    return (saved && shellHex(pickShell(saved, nativeTheme.shouldUseDarkColors))) ?? DEFAULT_SHELL;
  } catch {
    return DEFAULT_SHELL;
  }
}

function createMainWindow(): BrowserWindow {
  const saved = readWindowState();
  const win = new BrowserWindow({
    width: saved?.width ?? 1360,
    height: saved?.height ?? 880,
    ...(saved ? { x: saved.x, y: saved.y } : {}),
    minWidth: 720,
    minHeight: 480,
    title: 'Kite',
    show: false,
    backgroundColor: readShell(),
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: ARC_TRAFFIC_LIGHTS,
    autoHideMenuBar: !isMac,
    webPreferences: baseWebPreferences(),
  });
  lockKiteWindow(win);
  keepWindowState(win);
  win.once('ready-to-show', () => {
    if (saved?.fullscreen) win.setFullScreen(true);
    else if (saved?.maximized) win.maximize();
    present(win);
  });
  win.loadURL(rendererUrl());
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  // Read early, so the first tabs already name Kite.
  win.webContents.once('dom-ready', () => void hints.learn(win.webContents));
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || (!input.meta && !input.control && !input.alt)) return;
    const key = { key: input.key, code: input.code, metaKey: input.meta, ctrlKey: input.control, altKey: input.alt, shiftKey: input.shift };
    if (!findAction(key, shortcuts, isMac) && runExtensionCommand(key)) event.preventDefault();
  });
  win.webContents.on('did-finish-load', () => {
    while (pendingExternal.length) {
      const url = pendingExternal.shift()!;
      if (/^file:/i.test(url)) handleExternalUrl(url);
      else win.webContents.send('external-url', url);
    }
  });
  // Kite's own UI process died (it should never, but a page can't take it down either way):
  // reload it. Everything is saved to disk, so nothing is lost. Twice in a minute means
  // something is really wrong; say so instead of looping.
  let uiCrashes: number[] = [];
  win.webContents.on('render-process-gone', (_e, details) => {
    errorLog(`UI process gone: ${details.reason} (exit ${details.exitCode})`);
    if (details.reason === 'clean-exit' || win.isDestroyed()) return;
    const now = Date.now();
    uiCrashes = uiCrashes.filter((t) => now - t < 60_000);
    uiCrashes.push(now);
    if (uiCrashes.length > 2) {
      void dialog
        .showMessageBox(win, { type: 'error', message: 'Kite keeps quitting unexpectedly', detail: 'The window stopped working several times in a row. Your tabs are saved. If it happens again, choose Help → Show Error Log and send kite-errors.log with your report.', buttons: ['Reopen Kite', 'Quit'], defaultId: 0, cancelId: 1 })
        .then(({ response }) => {
          if (response === 0) app.relaunch();
          app.quit();
        });
      return;
    }
    win.webContents.reload();
  });
  win.webContents.on('unresponsive', () => errorLog('UI unresponsive'));
  win.webContents.on('responsive', () => debugLog('UI responsive again'));
  // Switching to another app pops the playing video out (see autoPipOnLeave).
  // On macOS the app-level "resign active" event is used instead: it fires
  // first, before macOS marks Kite's covered window as hidden.
  win.on('blur', () => {
    if (!isMac) void autoPipOnLeave('window blur');
  });
  win.on('focus', () => void autoPipReturn('window focus'));
  // The UI lays itself out differently in full screen (no window buttons to make room for).
  const tellState = () => !win.isDestroyed() && win.webContents.send('window-state', { fullscreen: win.isFullScreen() });
  win.on('enter-full-screen', tellState);
  win.on('leave-full-screen', tellState);
  win.webContents.on('did-finish-load', tellState);
  return win;
}

function isKiteWindow(w: BrowserWindow) {
  return w === mainWindow || littleWindows.has(w);
}

/** The focused Kite window for menus and dialogs: the floating video's controls take the keyboard, but never these. */
function focusedAppWindow(): BrowserWindow | null {
  const w = BrowserWindow.getFocusedWindow();
  return w && !pipFrame.isFrameWindow(w) ? w : mainWindow;
}

// ---- Picture-in-picture -------------------------------------------------------

/**
 * Problems worth keeping: crashes and unexpected errors go to kite-errors.log in Kite's
 * data folder, in every build, so a bug report can include them (Settings → About).
 */
function errorLog(msg: string) {
  try {
    appendFileSync(join(app.getPath('userData'), 'kite-errors.log'), `${new Date().toISOString()} ${msg}\n`);
  } catch {
    /* nowhere to write */
  }
  debugLog(`error: ${msg}`);
}

/** When running from source, every pop-out attempt is written to kite-debug.log. */
const debugLogOn = () => !app.isPackaged || !!process.env.KITE_DEBUG_LOG;
function debugLog(msg: string) {
  if (!debugLogOn()) return;
  try {
    appendFileSync(process.env.KITE_DEBUG_LOG || join(app.getAppPath(), 'kite-debug.log'), `${new Date().toISOString()} ${msg}\n`);
  } catch {
    /* read-only location */
  }
}

/**
 * What the floating video did and why, kept in every build (kite-pip.log in Kite's data folder): its faults show
 * up after hours of use, in the installed app. Tab ids and outcomes only, no addresses or titles.
 */
function pipLog(msg: string) {
  debugLog(msg);
  try {
    const file = join(app.getPath('userData'), 'kite-pip.log');
    if (existsSync(file) && statSync(file).size > 200_000) renameSync(file, `${file}.old`);
    appendFileSync(file, `${new Date().toISOString()} ${msg}\n`);
  } catch {
    /* nowhere to write */
  }
}

let pipMotion = { at: 0, v: { reduceMotion: false, motionSpeed: 1, motionScale: 1 } };
/** Kite's controls over the floating video, and its mini player (design D) — macOS. */
const pipFrame = createPipFrame({
  log: pipLog,
  report: (m) => {
    errorLog(m);
    pipLog(m);
  },
  url: () => rendererUrl('?mode=pip'),
  webPreferences: () => ({ ...baseWebPreferences(), webviewTag: false }),
  media: async () => {
    const pip = currentPip;
    if (!pip) return null;
    const wc = allWebContents.fromId(pip.wcId);
    if (!wc || wc.isDestroyed()) return null;
    const m = (await runInPipPage(MEDIA_STATE_SCRIPT, false)) as { t: number; d: number; paused: boolean; muted?: boolean; rate?: number; volume?: number; ended?: boolean; waiting?: boolean; pip: boolean } | null;
    if (!m) return null;
    let host = '';
    try {
      host = new URL(wc.getURL()).hostname.replace(/^www\./, '');
    } catch {
      /* not a web page */
    }
    return { ...m, muted: wc.isAudioMuted() || !!m.muted, title: wc.getTitle(), host };
  },
  motion: () => {
    // Read from the saved state, at most every 2 seconds (the controls are told on every poll).
    if (Date.now() - pipMotion.at > 2000) pipMotion = { at: Date.now(), v: savedMotion(storage.load()) };
    return pipMotion.v;
  },
  thumb: async () => {
    const t = await runInPipPage(PIP_THUMB_SCRIPT, false);
    return isThumb(t) ? t : null;
  },
  memory: {
    load: () => {
      try {
        return JSON.parse(readFileSync(join(app.getPath('userData'), 'pip-frame.json'), 'utf8')) as Record<string, unknown>;
      } catch {
        return {};
      }
    },
    save: (v) => {
      try {
        writeFileSync(join(app.getPath('userData'), 'pip-frame.json'), JSON.stringify(v));
      } catch {
        /* the spot just isn't remembered */
      }
    },
  },
  native: {
    find: () => findPipWindow(debugLog),
    setFrame: (addr, f, animate) => setPipWindowFrame(debugLog, addr, f, animate),
    step: (name, fn, fallback) => frameStep(debugLog, name, fn, fallback),
    ignoreMouse: (addr) => ignoreMouseOnPipWindow(debugLog, addr),
    keepIgnoringMouse: (addr) => keepPipWindowIgnoringMouse(debugLog, addr),
    keepKiteInactiveOnClick: (controls) => keepKiteInactiveOnClick(debugLog, controls),
    moveKeyboardOff: (addr, controls) => moveKeyboardOffPipWindow(debugLog, addr, controls),
    rejoinDesktops: (addr, controls) => rejoinDesktops(debugLog, addr, controls),
    round: (addr, r) => roundPipWindowIfSafe(debugLog, addr, r),
    describe: (addr, controls) => (debugLogOn() ? describePipWindows(debugLog, addr, controls) : null),
  },
});
/** Speed picked in the floating window this session (null: never changed). */
let pipSessionRate: number | null = null;
/** The page whose video is floating right now (however it got there). */
let currentPip: { wcId: number; tabId: string; host: WebContents } | null = null;

/**
 * The floating video's speaker button: mute or unmute the video itself, so the page's own player shows it too.
 * A tab you had muted is unmuted as well (otherwise nothing would be heard), and the main window's sidebar is told.
 */
async function toggleFloatingMute() {
  const pip = currentPip;
  const wc = pip ? allWebContents.fromId(pip.wcId) : undefined;
  if (!pip || !wc || wc.isDestroyed()) return;
  const m = (await runInPipPage(MEDIA_STATE_SCRIPT, false)) as { muted?: boolean } | null;
  const tabMuted = wc.isAudioMuted();
  if (!tabMuted && !m?.muted) return void (await runInPipPage(PIP_MUTE_VIDEO_SCRIPT, true));
  await runInPipPage(PIP_UNMUTE_VIDEO_SCRIPT, true);
  if (!tabMuted) return;
  wc.setAudioMuted(false);
  if (!pip.host.isDestroyed()) pip.host.send('tab-muted', { tabId: pip.tabId, muted: false });
}

/** Tab ids the main window wants popped out on an app switch, best first. */
let pipTargets: string[] = [];
let pipTargetsHost: WebContents | null = null;
/** The page whose video we popped out because you left Kite. */
let pipLeft: { wcId: number; tabId: string; host: WebContents } | null = null;
/** Pages whose floating video you closed, at the address they had: leaving Kite won't pop them out again until they move on. */
const pipClosed = new Map<number, string>();
const pipClosedHere = (wcId: number) => pipClosed.get(wcId) === allWebContents.fromId(wcId)?.getURL();

function pageForTab(tabId: string, host: WebContents) {
  let found: number | null = null;
  for (const [wcId, p] of pages) {
    if (p.tabId !== tabId || p.host !== host) continue;
    const wc = allWebContents.fromId(wcId);
    if (!wc || wc.isDestroyed()) pages.delete(wcId); // page was replaced
    else found = wcId;
  }
  return found;
}

/** Try to pop out a video in a page and each frame inside it. Returns a status for the log. */
async function enterPip(wcId: number): Promise<string> {
  const wc = allWebContents.fromId(wcId);
  if (!wc || wc.isDestroyed()) return 'no page';
  const statuses: string[] = [];
  for (const frame of wc.mainFrame.framesInSubtree) {
    try {
      // `true` = run as if you clicked: browsers only allow pop-out after a user action.
      const st = await poppingOut(() => frame.executeJavaScript(PIP_ENTER_SCRIPT, true));
      if (pipPopped(st)) {
        const page = pages.get(wcId);
        if (page) currentPip = { wcId, tabId: page.tabId, host: page.host };
        // The speed you chose in the floating window carries to the next video that floats this session.
        if (pipSessionRate !== null) void runInPipPage(pipMediaScript({ cmd: 'rate', rate: pipSessionRate }), true);
        if (isMac) {
          // Keep the video on top of every app and desktop, even full-screen ones,
          // and put Kite's frame (border + buttons) around it.
          floatPipWindowsSoon(debugLog, 'popped out');
          pipFrame.showSoon();
        }
        return String(st);
      }
      statuses.push(String(st));
    } catch (err) {
      statuses.push(`frame error ${(err as Error).message}`);
    }
  }
  return statuses.join(' | ') || 'no frames';
}

async function exitPip(wcId: number) {
  if (currentPip?.wcId === wcId) {
    currentPip = null;
    pipFrame.hide('video returned');
  }
  const wc = allWebContents.fromId(wcId);
  if (!wc || wc.isDestroyed()) return;
  for (const frame of wc.mainFrame.framesInSubtree) {
    try {
      await frame.executeJavaScript(PIP_EXIT_SCRIPT, true);
    } catch {
      /* frame went away */
    }
  }
}

/** You switched to another app: pop the visible playing video out right away. */
let leaving = false;
/** Counts your departures and returns, so a pop-out still under way when you come back knows it's too late. */
let leaveTurn = 0;
async function autoPipOnLeave(why: string) {
  const host = pipTargetsHost;
  if (!host || host.isDestroyed() || !pipTargets.length || pipLeft || leaving) {
    pipLog(`leave (${why}): nothing to do [targets=${pipTargets.length}, already=${!!pipLeft || leaving}]`);
    return;
  }
  leaving = true;
  const turn = ++leaveTurn;
  try {
    await leaveNow(host, why, turn);
  } finally {
    if (turn === leaveTurn) leaving = false;
  }
}

async function leaveNow(host: WebContents, why: string, turn: number) {
  const t0 = Date.now();
  for (const tabId of pipTargets) {
    const wcId = pageForTab(tabId, host);
    if (wcId === null) continue;
    if (pipClosedHere(wcId)) {
      pipLog(`leave (${why}): tab ${tabId} → skipped (you closed its floating video)`);
      continue;
    }
    const status = await enterPip(wcId);
    pipLog(`leave (${why}): tab ${tabId} → ${status} (${Date.now() - t0}ms)`);
    if (turn !== leaveTurn) {
      // You came back before the page answered. If you've left again since, that departure decides.
      if (pipPopped(status) && !leaving && !pipLeft) await exitPip(wcId);
      return;
    }
    if (pipPopped(status)) {
      // Switched to a little window or a Kite dialog after all? Then it wasn't an app switch.
      const f = BrowserWindow.getFocusedWindow();
      if (!isMac && f && isKiteWindow(f) && f !== mainWindow) {
        await exitPip(wcId);
        pipLog('leave: focus went to another Kite window, video returned');
        return;
      }
      pipLeft = { wcId, tabId, host };
      if (!host.isDestroyed()) host.send('pip-state', { tabId, popped: true });
      return;
    }
  }
}

/** Kite's main window is in front again: put the video back in its page. */
async function autoPipReturn(why: string) {
  if (leaving) {
    // A page that is stuck, or reloads meanwhile, never answers: don't let it block every later departure.
    pipLog(`return (${why}): a pop-out was still under way`);
    leaveTurn++;
    leaving = false;
  }
  const left = pipLeft;
  if (!left) return;
  pipLeft = null;
  await exitPip(left.wcId);
  pipLog(`return (${why}): tab ${left.tabId}`);
  if (!left.host.isDestroyed()) left.host.send('pip-state', { tabId: left.tabId, popped: false });
}

/** Run a script in each frame of the floating video's page; the first frame that has the video answers. */
async function runInPipPage(script: string, userGesture: boolean): Promise<unknown> {
  const pip = currentPip;
  const wc = pip ? allWebContents.fromId(pip.wcId) : null;
  if (!wc || wc.isDestroyed()) return null;
  for (const frame of wc.mainFrame.framesInSubtree) {
    try {
      const r = await frame.executeJavaScript(script, userGesture);
      if (r !== null && r !== false && r !== undefined && r !== 'none') return r;
    } catch {
      /* frame went away */
    }
  }
  return null;
}

/** Back to tab / Minimize / Show video / Close on the floating video and mini player. */
async function pipFrameAction(action: PipFrameAction) {
  testHooks?.frameActions.push(action);
  pipLog(`frame: ${action}`);
  const pip = currentPip;
  if (action === 'back') {
    const win = ensureMainWindow();
    win.show();
    win.focus();
    if (isMac) app.focus({ steal: true });
    if (pip && !pip.host.isDestroyed()) pip.host.send('focus-tab', pip.tabId);
    return;
  }
  if (action === 'minimize') {
    // The video leaves its floating window but keeps playing in its tab; the controls become the mini player.
    await runInPipPage(PIP_TO_MINI_SCRIPT, true);
    pipFrame.toMini();
    return;
  }
  if (action === 'show') {
    const st = await poppingOut(() => runInPipPage(PIP_REENTER_SCRIPT, true));
    pipLog(`frame: show video → ${String(st)}`);
    if (isMac) pipFrame.showSoon();
    return;
  }
  // close: the video goes back into its tab, paused
  pipFrame.hide('closed');
  if (!pip) return;
  const closedAt = allWebContents.fromId(pip.wcId)?.getURL();
  if (closedAt) pipClosed.set(pip.wcId, closedAt);
  await runInPipPage(PIP_CLOSE_SCRIPT, true);
  currentPip = null;
  if (pipLeft?.wcId === pip.wcId) pipLeft = null;
  if (!pip.host.isDestroyed()) pip.host.send('pip-state', { tabId: pip.tabId, popped: false });
}

/** Tests only: reach the frame window without a real floating video. */
const testHooks = process.env.KITE_TEST
  ? {
      frameActions: [] as string[],
      windowButtons: [] as { visible: boolean; x: number; y: number }[],
      pipFrame,
      /** macOS: the real floating video window, as macOS sees it. */
      inspectPip: () => inspectPipWindow(debugLog),
      /** Which tab's video is floating (or in the mini player). */
      currentPip: () => (currentPip ? { tabId: currentPip.tabId } : null),
      isMac,
      network: () => network,
      downloads: () => downloads,
      downloadUpdate: (u: UpdateInfo) => downloadInstaller(u),
      extensions: () => extensions,
      engine: () => engine,
      nativePorts: () => nativeMessaging.openPorts(),
      permissions: () => permissions,
      jars: () => [...jars.keys()],
      vault: () => vault,
    }
  : null;
if (testHooks) (globalThis as Record<string, unknown>).__kiteTest = testHooks;

// A page could try to open endless windows; allow a few per few seconds.
let littleTimes: number[] = [];
function createLittleWindow(url: string): BrowserWindow | null {
  const now = Date.now();
  littleTimes = littleTimes.filter((t) => now - t < 5000);
  if (littleTimes.length >= 4) return null;
  littleTimes.push(now);
  if (url !== 'kite://new' && !isWebUrl(url) && !isLocalPage(url)) return null;
  const blank = url === 'kite://new';
  const win = new BrowserWindow({
    // A blank window is Arc's search box (490 x 329); a page gets room to be read.
    width: blank ? 490 : 560,
    height: blank ? 329 : 700,
    minWidth: 360,
    minHeight: 320,
    title: 'Kite',
    show: false,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 12, y: 13 },
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141c22' : '#e9f0ee',
    webPreferences: baseWebPreferences(),
  });
  lockKiteWindow(win);
  littleWindows.add(win);
  win.once('ready-to-show', () => present(win));
  // Keys pressed in the window itself: what a Little window doesn't handle goes to the main window.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || (!input.meta && !input.control && !input.alt)) return;
    const action = findAction({ key: input.key, code: input.code, metaKey: input.meta, ctrlKey: input.control, altKey: input.alt, shiftKey: input.shift }, shortcuts, isMac);
    if (action && !LITTLE_ACTIONS.has(action)) {
      event.preventDefault();
      sendShortcut(win.webContents, action);
    }
  });
  win.loadURL(rendererUrl(`?mode=little&url=${encodeURIComponent(url)}`));
  win.on('closed', () => littleWindows.delete(win));
  return win;
}

/** Deliver a shortcut to the window that shows the page. A Little window passes on what it doesn't handle: the main window comes forward and takes it. */
/** Asked inside the page: is the focus in something you type in or step through with the arrow keys? A framed page it cannot see into counts as yes. */
const TYPING_PROBE = `(() => {
  let e = document.activeElement;
  while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement;
  if (!e) return false;
  if (e.tagName === 'IFRAME' || e.tagName === 'FRAME') return true;
  return e.isContentEditable || document.designMode === 'on' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT'
    || (e.tagName === 'INPUT' && !/^(button|checkbox|radio|range|color|file|image|reset|submit)$/i.test(e.type));
})()`;

/** Whether a text field on this page has the focus. When the page cannot be asked, it keeps the key. */
async function typingInPage(contents: WebContents): Promise<boolean> {
  try {
    const frame = contents.focusedFrame ?? contents.mainFrame;
    return !!(await frame.executeJavaScript(TYPING_PROBE));
  } catch {
    return true;
  }
}

function sendShortcut(host: WebContents, action: string) {
  const win = BrowserWindow.fromWebContents(host);
  if (win && littleWindows.has(win) && !LITTLE_ACTIONS.has(action)) {
    sendToMain('shortcut', action);
    const main = ensureMainWindow();
    present(main);
    if (!quiet) main.focus();
  } else if (!host.isDestroyed()) host.send('shortcut', action);
}

function ensureMainWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createMainWindow();
  return mainWindow;
}

/** Deliver a message to the main window, waiting for it to load if needed. */
function sendToMain(channel: string, payload: unknown) {
  const win = ensureMainWindow();
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => win.webContents.send(channel, payload));
  else win.webContents.send(channel, payload);
}

function runExtensionCommand(key: KeyLike): boolean {
  const command = extensions?.commandFor(key);
  if (!command) return false;
  engine.runCommand(command.id, command.engineId, command.name);
  return true;
}

/** Callbacks waiting for the next page a window registers (see openPageTab). */
const pageWaiters = new Set<(wc: WebContents) => void>();
/** Opens a tab in the main window (an extension asked) and answers with its page once it has one. */
function openPageTab(url: string, active: boolean): Promise<WebContents> {
  if (!isWebUrl(url) && !extensions.isOwnPage(url)) return Promise.reject(new Error('Kite opens only web pages and extension pages as tabs.'));
  const win = ensureMainWindow();
  return new Promise((resolve, reject) => {
    const waiter = (wc: WebContents) => {
      if (pages.get(wc.id)?.host !== win.webContents) return;
      clearTimeout(timer);
      pageWaiters.delete(waiter);
      resolve(wc);
    };
    const timer = setTimeout(() => {
      pageWaiters.delete(waiter);
      reject(new Error('The tab did not open.'));
    }, 8000);
    pageWaiters.add(waiter);
    sendToMain('open-request', { url, disposition: active ? 'new-tab' : 'background-tab', sourceTabId: null } satisfies OpenRequest);
  });
}

function sendOpen(host: WebContents, req: OpenRequest) {
  // Pages may only ask Kite to open web links (never file:, data:, kite: …).
  if (!isWebUrl(req.url) || host.isDestroyed()) return;
  host.send('open-request', req);
}

/** An alert over the window that shows the page, for a failure the person should hear about. */
function tellProblem(host: WebContents, message: string) {
  const win = BrowserWindow.fromWebContents(host) ?? mainWindow ?? undefined;
  const opts = { type: 'warning' as const, message, buttons: ['OK'] };
  void (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
}

/** Why a file couldn't be written, in words a person can act on (the system's own text goes to the error log). */
function plainWriteError(err: unknown): string {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'ENOSPC') return 'The disk is full.';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return 'Kite isn’t allowed to save there. Choose another folder.';
  return 'Choose another folder and try again.';
}

/** "Save Page As…": a complete web page (HTML plus the files it needs) where you choose. */
async function savePage(wc: WebContents): Promise<string | null> {
  if (wc.isDestroyed()) return 'That page is gone.';
  const url = wc.getURL();
  if (!isWebUrl(url)) return 'Only web pages can be saved.';
  const win = BrowserWindow.fromWebContents(pages.get(wc.id)?.host ?? wc) ?? mainWindow ?? undefined;
  const title = (wc.getTitle() || basename(new URL(url).pathname) || 'page').replace(/[/\\:*?"<>|]+/g, '-').trim().slice(0, 120) || 'page';
  const opts = { defaultPath: join(app.getPath('downloads'), `${title}.html`), filters: [{ name: 'Web page, complete', extensions: ['html'] }] };
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (res.canceled || !res.filePath) return null;
  try {
    await wc.savePage(res.filePath, 'HTMLComplete');
    return null;
  } catch (err) {
    errorLog(`save page failed: ${(err as Error).message}`);
    return `Couldn’t save the page. ${plainWriteError(err)}`;
  }
}

/** Put text on the clipboard. The write is asynchronous, so a failure is logged rather than left unhandled. */
function copyText(text: string) {
  void clipboard.writeText(text).catch((err) => errorLog(`copy failed: ${(err as Error).message}`));
}

/** Files Capture wrote this session: the only ones the renderer may ask to reveal. */
const captures = new Set<string>();

/**
 * Arc's Capture: a PNG of what you see, or of the whole page (taken through the page's
 * debugger so nothing has to scroll), saved to Downloads and put on the clipboard.
 */
async function capturePage(wc: WebContents, full: boolean): Promise<{ value: { path: string } } | { error: string }> {
  if (wc.isDestroyed()) return { error: 'That page is gone.' };
  if (!isWebUrl(wc.getURL())) return { error: 'Only web pages can be captured.' };
  let img: Electron.NativeImage;
  try {
    if (!full) img = await wc.capturePage();
    else {
      const dbg = wc.debugger;
      const attached = !dbg.isAttached();
      if (attached) dbg.attach('1.3');
      try {
        const m = (await dbg.sendCommand('Page.getLayoutMetrics')) as { cssContentSize?: { width: number; height: number }; contentSize?: { width: number; height: number } };
        const size = m.cssContentSize ?? m.contentSize ?? { width: 1280, height: 800 };
        // Very long pages are cut at 16k pixels: more than that and the PNG is unwieldy anyway.
        const clip = { x: 0, y: 0, width: Math.max(1, Math.ceil(size.width)), height: Math.max(1, Math.min(16384, Math.ceil(size.height))), scale: 1 };
        const r = (await dbg.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip })) as { data: string };
        img = nativeImage.createFromBuffer(Buffer.from(r.data, 'base64'));
      } finally {
        if (attached) {
          try {
            dbg.detach();
          } catch {
            /* already gone */
          }
        }
      }
    }
  } catch (err) {
    errorLog(`capture failed: ${(err as Error).message}`);
    return { error: 'Couldn’t capture the page. Try again.' };
  }
  if (img.isEmpty()) return { error: 'Nothing to capture yet. Let the page finish loading.' };
  const title = (wc.getTitle() || 'page').replace(/[/\\:*?"<>|]+/g, '-').trim().slice(0, 80) || 'page';
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} at ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
  let path = join(app.getPath('downloads'), `Capture ${title} ${stamp}.png`);
  for (let n = 2; existsSync(path); n++) path = join(app.getPath('downloads'), `Capture ${title} ${stamp} (${n}).png`);
  const png = img.toPNG();
  try {
    writeFileSync(path, png);
  } catch (err) {
    return { error: `Couldn’t save the capture. ${plainWriteError(err)}` };
  }
  // The picture is saved by now, so a clipboard that refuses it doesn’t make the capture fail.
  try {
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
  } catch (err) {
    errorLog(`capture: couldn’t copy the picture: ${(err as Error).message}`);
  }
  captures.add(path);
  return { value: { path } };
}

/** Links to other apps (mailto:, zoommtg: …): safe ones open, anything else asks first. */
const SAFE_SCHEMES = /^(mailto|tel|sms|facetime|facetime-audio|webcal|maps|zoommtg|zoomus|msteams|slack|spotify|tg|whatsapp):/i;
async function openOutside(url: string, from: WebContents) {
  const scheme = url.split(':')[0];
  const win = BrowserWindow.fromWebContents(from) ?? mainWindow ?? undefined;
  const say = (opts: Electron.MessageBoxOptions) => (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
  const cantOpen = () =>
    void say({ type: 'info', message: `Kite can’t open this “${scheme}:” link`, detail: 'No app on this Mac opens links like this. Install the app that made the link, then try again.', buttons: ['OK'] });
  // macOS can say which app would take the link; none means the click would otherwise do nothing.
  const appName = app.getApplicationNameForProtocol(url);
  if (isMac && !appName) return cantOpen();
  if (SAFE_SCHEMES.test(url)) return void shell.openExternal(url).catch(cantOpen);
  const name = appName || 'another app';
  const res = await say({
    type: 'question',
    buttons: ['Cancel', appName ? `Open ${appName}` : 'Open'],
    defaultId: 0,
    cancelId: 0,
    message: `Open this link in ${name}?`,
    detail: `A page wants to open:\n${url.slice(0, 300)}\n\nOnly continue if you trust it.`,
  });
  if (res.response === 1) shell.openExternal(url).catch(cantOpen);
}

/** A page that stops responding: like Chrome and Safari, ask whether to wait or reload it. */
function offerWaitOrReload(contents: WebContents) {
  let hung = false;
  let asking: AbortController | null = null;
  contents.on('unresponsive', () => {
    hung = true;
    if (asking) return;
    const host = pages.get(contents.id)?.host;
    const win = host && BrowserWindow.fromWebContents(host);
    if (!win || win.isDestroyed()) return;
    const site = hostOf(contents.getURL()) || 'This page';
    const stop = (asking = new AbortController());
    void dialog
      .showMessageBox(win, { type: 'warning', message: `${site} isn’t responding`, detail: 'You can wait for it to recover, or reload it. Anything you typed there that isn’t saved will be lost.', buttons: ['Wait', 'Reload Page'], defaultId: 0, cancelId: 0, signal: stop.signal })
      .then(({ response }) => {
        if (response !== 1 || contents.isDestroyed()) return;
        if (!hung) return contents.reload();
        // A stuck renderer can't take a reload: end it, then load the page again in a fresh one.
        contents.once('render-process-gone', () => setTimeout(() => !contents.isDestroyed() && contents.reload(), 0));
        contents.forcefullyCrashRenderer();
      })
      .catch(() => undefined)
      .finally(() => (asking = null));
  });
  contents.on('responsive', () => {
    hung = false;
    asking?.abort();
  });
}

/** Sign-ins (HTTP Basic, Digest, NTLM, proxy) waiting for an answer, by request id. */
const signIns = new Map<string, { answer: (v: { user: string; pass: string } | null) => void; host: WebContents }>();
let signInCount = 0;
/** When a name and password was last sent to a site's realm from a page (so a second ask means it was refused). */
const signInTried = new Map<string, number>();

/**
 * A site or proxy asked for a name and password. Only web pages are answered, through a sheet in the
 * window that shows the page; everything else (extension pages, Kite's own UI) is cancelled. The typed
 * password goes straight to Chromium's callback: it is never logged or stored.
 */
function askToSignIn(wc: WebContents | null | undefined, details: Electron.AuthenticationResponseDetails & { firstAuth?: boolean }, authInfo: Electron.AuthInfo, callback: (user?: string, pass?: string) => void) {
  const cancel = () => callback();
  if (!wc || wc.isDestroyed() || !webPages.has(wc.id)) return cancel();
  // The window that holds the page: known from the page's registration, or (a first load, before it registers) from the page itself.
  const host = pages.get(wc.id)?.host ?? wc.hostWebContents ?? (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null);
  if (!host || host.isDestroyed()) return cancel();
  const site = authInfo.host + (authInfo.port && ![80, 443].includes(authInfo.port) ? `:${authInfo.port}` : '');
  const id = `auth-${++signInCount}`;
  const tried = `${wc.id}|${site}|${authInfo.realm}`;
  const retry = details.firstAuth === false || Date.now() - (signInTried.get(tried) ?? 0) < 60_000;
  let done = false;
  const finish = (v: { user: string; pass: string } | null, tell: boolean) => {
    if (done) return;
    done = true;
    signIns.delete(id);
    wc.removeListener('destroyed', closed);
    host.removeListener('destroyed', closed);
    if (tell && !host.isDestroyed()) host.send('auth-closed', id);
    if (v) {
      signInTried.set(tried, Date.now());
      if (signInTried.size > 100) signInTried.delete(signInTried.keys().next().value!);
      callback(v.user, v.pass);
    } else {
      signInTried.delete(tried);
      callback();
    }
  };
  // The tab (or the window) went away while the sheet was open.
  const closed = () => finish(null, true);
  wc.once('destroyed', closed);
  host.once('destroyed', closed);
  signIns.set(id, { answer: (v) => finish(v, false), host });
  host.send('auth-request', { id, host: site, realm: String(authInfo.realm ?? '').slice(0, 200), isProxy: !!authInfo.isProxy, secure: /^https:/i.test(details.url ?? ''), retry });
}

let popupTimes: number[] = [];

/** Rules shared by web pages and the popups they open. */
function guardNavigation(contents: WebContents) {
  contents.on('will-navigate', (e, url) => {
    if (/^(https?|about|blob):/i.test(url)) return;
    if (extensions.isOwnPage(url) && extensionUrlOwner(url) === extensionUrlOwner(contents.getURL())) return; // within one extension's own pages
    if (/^file:/i.test(url) && /^file:/i.test(contents.getURL())) return; // a local file linking to another
    e.preventDefault();
    if (!/^(file|data|javascript|kite|chrome|devtools):/i.test(url)) void openOutside(url, contents);
  });
}

/** Lock down every web page shown inside a <webview>. */
function hardenWebview(contents: WebContents) {
  guardNavigation(contents);
  contents.setWindowOpenHandler((details) => {
    const page = pages.get(contents.id);
    const host = page?.host ?? mainWindow?.webContents;
    if (!isWebUrl(details.url) && details.url !== 'about:blank') return { action: 'deny' };
    // Real popups (sign-in windows etc.) need to stay popups — a few at a time.
    if (details.disposition === 'new-window' && details.features) {
      const now = Date.now();
      popupTimes = popupTimes.filter((t) => now - t < 5000);
      if (popupTimes.length >= 3) return { action: 'deny' };
      popupTimes.push(now);
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { width: 520, height: 680, autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: partitionOf(contents.session) } },
      };
    }
    if (host) {
      const disposition = details.disposition === 'background-tab' ? 'background-tab' : 'new-tab';
      sendOpen(host, { url: details.url, disposition, sourceTabId: page?.tabId ?? null });
    }
    return { action: 'deny' };
  });
  // Popups get the same rules, and can't open more popups themselves.
  contents.on('did-create-window', (popup) => {
    guardNavigation(popup.webContents);
    webPages.add(popup.webContents.id);
    hints.keep(popup.webContents);
    const popupId = popup.webContents.id;
    network.watchPage(popup.webContents);
    popup.webContents.once('destroyed', () => {
      webPages.delete(popupId);
      network.forget(popupId);
    });
    popup.webContents.setWindowOpenHandler((d) => {
      const host = pages.get(contents.id)?.host ?? mainWindow?.webContents;
      if (host) sendOpen(host, { url: d.url, disposition: 'new-tab', sourceTabId: null });
      return { action: 'deny' };
    });
  });

  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const page = pages.get(contents.id);
    if (input.key === 'Escape' && page?.tabId.startsWith('peek:') && !input.meta && !input.control && !input.alt) {
      event.preventDefault();
      page.host.send('shortcut', 'closePeek');
      return;
    }
    if (!input.meta && !input.control && !input.alt) return;
    const key = { key: input.key, code: input.code, metaKey: input.meta, ctrlKey: input.control, altKey: input.alt, shiftKey: input.shift };
    const action = findAction(key, shortcuts, isMac);
    if (!action && runExtensionCommand(key)) return void event.preventDefault();
    const host = pages.get(contents.id)?.host;
    if (action && host && !host.isDestroyed()) {
      // Let pages keep their own copy/paste/find etc. — only forward Kite actions.
      // A Little window has no menu bar of its own to find with: it takes ⌘F from the page too.
      if (action === 'findInPage' && !littleWindows.has(BrowserWindow.fromWebContents(host)!)) return;
      // ⌘← and its kind also move the caret. The page keeps the key, and Kite acts only when no text
      // field on it has the focus: Go Back on ⌘← must never take someone out of what they are typing.
      if (isTextEditingShortcut(shortcuts[action] ?? '', isMac)) {
        void typingInPage(contents).then((typing) => {
          if (!typing && !host.isDestroyed()) sendShortcut(host, action);
        });
        return;
      }
      event.preventDefault();
      sendShortcut(host, action);
    }
  });

  contents.on('context-menu', (_e, params) => {
    const page = pages.get(contents.id);
    const host = page?.host;
    if (!host) return;
    const items: Electron.MenuItemConstructorOptions[] = [];
    if (params.linkURL && isWebUrl(params.linkURL)) {
      const url = params.linkURL;
      items.push(
        { label: 'Open Link in New Tab', click: () => sendOpen(host, { url, disposition: 'new-tab', sourceTabId: page.tabId }) },
        { label: 'Open Link in Background', click: () => sendOpen(host, { url, disposition: 'background-tab', sourceTabId: page.tabId }) },
        { label: 'Open Link in Peek', click: () => sendOpen(host, { url, disposition: 'peek', sourceTabId: page.tabId }) },
        { label: 'Open Link in Split View', click: () => host.send('open-split', { url, sourceTabId: page.tabId }) },
        { label: 'Open Link in Little Window', click: () => createLittleWindow(url) },
        { type: 'separator' },
        { label: 'Copy Link', click: () => copyText(url) },
        { label: 'Download Linked File', click: () => downloads.downloadUrl(contents, url) },
        { type: 'separator' },
      );
    }
    if (params.selectionText) items.push({ role: 'copy' });
    if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    if (params.mediaType === 'image' && isWebUrl(params.srcURL)) {
      items.push({ label: 'Open Image in New Tab', click: () => sendOpen(host, { url: params.srcURL, disposition: 'new-tab', sourceTabId: page.tabId }) });
      items.push({ label: 'Copy Image', click: () => contents.copyImageAt(params.x, params.y) });
      items.push({ label: 'Copy Image Address', click: () => copyText(params.srcURL) });
      items.push({ label: 'Save Image', click: () => void downloads.saveImage(contents, params.srcURL, 'original') });
      items.push({
        label: 'Save Image As',
        submenu: [
          { label: 'Original Format…', click: () => void downloads.saveImage(contents, params.srcURL, 'original', true) },
          { label: 'PNG…', click: () => void downloads.saveImage(contents, params.srcURL, 'png', true) },
          { label: 'JPEG…', click: () => void downloads.saveImage(contents, params.srcURL, 'jpeg', true) },
        ],
      });
    }
    if ((params.mediaType === 'video' || params.mediaType === 'audio') && isWebUrl(params.srcURL)) {
      const what = params.mediaType === 'video' ? 'Video' : 'Audio';
      items.push({ label: `Save ${what}`, click: () => downloads.downloadUrl(contents, params.srcURL) });
      items.push({ label: `Save ${what} As…`, click: () => downloads.downloadUrl(contents, params.srcURL, { saveAs: true }) });
      items.push({ label: `Copy ${what} Address`, click: () => copyText(params.srcURL) });
    } else if (params.mediaType === 'video' || params.mediaType === 'audio') {
      // Streamed video (no plain file address): the Downloads panel lists what can be saved.
      items.push({ label: 'Find Downloadable Video…', click: () => sendShortcut(host, 'downloadsPanel') });
    }
    if (items.length && items[items.length - 1].type !== 'separator') items.push({ type: 'separator' });
    // What extensions added with chrome.contextMenus, just above the page's own commands.
    const fromExtensions = engine.contextItems(contents, params);
    if (fromExtensions.length) items.push(...(fromExtensions as unknown as Electron.MenuItemConstructorOptions[]), { type: 'separator' });
    items.push(
      { label: 'Back', enabled: contents.navigationHistory.canGoBack(), click: () => contents.navigationHistory.goBack() },
      { label: 'Forward', enabled: contents.navigationHistory.canGoForward(), click: () => contents.navigationHistory.goForward() },
      { label: 'Reload', click: () => contents.reload() },
      { type: 'separator' },
      { label: 'Boost This Site…', click: () => sendShortcut(host, 'boostEditor') },
      { label: 'Save Page As…', click: () => void savePage(contents).then((problem) => problem && tellProblem(host, problem)) },
      { label: 'Print…', click: () => contents.print() },
      { type: 'separator' },
      { label: 'View Page Source', enabled: isWebUrl(contents.getURL()), click: () => sendShortcut(host, 'viewSource') },
      { label: 'Inspect Element', click: () => contents.inspectElement(params.x, params.y) },
    );
    Menu.buildFromTemplate(items).popup();
  });
}

function registerGlobalHotkey() {
  globalShortcut.unregisterAll();
  const acc = littleHotkey ? toAccelerator(littleHotkey) : null;
  if (!acc) return;
  try {
    globalShortcut.register(acc, () => createLittleWindow('kite://new'));
  } catch {
    /* hotkey taken by another app */
  }
}

/** A web address, or a local page the person opened with Kite (see 'open-file'). */
function handleExternalUrl(url: string) {
  if (/^file:/i.test(url)) {
    // A local page always opens as a tab in the main window: Little windows only show web addresses.
    const win = ensureMainWindow();
    const open = () => {
      win.webContents.send('open-file', url);
      present(win);
    };
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', open);
    else open();
    return;
  }
  if (!isWebUrl(url)) return;
  const win = mainWindow;
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('external-url', url);
  else {
    pendingExternal.push(url);
    ensureMainWindow();
  }
}

function arcDefaultPath(): string {
  return join(homedir(), 'Library', 'Application Support', 'Arc', 'StorableSidebar.json');
}

/** Lets Kite's UI use the saved-password vault. Its messages are answered at once (as "unavailable" until the file is read). */
function setupVault() {
  // The throwaway key is for the test suite only: a released app keeps using the Keychain whatever its environment says.
  const testKey = !!process.env.KITE_TEST && !app.isPackaged;
  vault = new Vault({ storage: new Storage(app.getPath('userData'), 'passwords.json'), cipher: testKey ? createTestCipher() : keychainCipher });
  const parent = () => focusedAppWindow();
  passwords = setupPasswords({
    vault,
    authenticate: askMacOwner,
    clipboard,
    dialog: {
      showOpenDialog: (o) => (parent() ? dialog.showOpenDialog(parent()!, o) : dialog.showOpenDialog(o)),
      showSaveDialog: (o) => (parent() ? dialog.showSaveDialog(parent()!, o) : dialog.showSaveDialog(o)),
      showMessageBox: (o) => (parent() ? dialog.showMessageBox(parent()!, o) : dialog.showMessageBox(o)),
    },
    handle: handleFromKite,
    send: toMain,
    userDataDir: app.getPath('userData'),
    downloadsDir: app.getPath('downloads'),
    log: errorLog,
  });
  // Messages from web pages (never Kite's UI) and from Kite's UI about what a page showed.
  setupPagePasswords({
    vault,
    tabs: pages,
    wc: (id) => allWebContents.fromId(id),
    fromPage: (ch, fn) => ipcMain.on(ch, (e, payload: unknown) => webPages.has(e.sender.id) && e.senderFrame && fn(e, payload)),
    fromUi: (ch, fn) => ipcMain.on(ch, (e, ...a: unknown[]) => fromKite(e) && fn(e, ...a)),
    log: errorLog,
  });
  void vault.open();
}

/** An invoke handler that only answers Kite's own UI. */
function handleFromKite(ch: string, fn: (e: IpcMainInvokeEvent, ...a: never[]) => unknown) {
  ipcMain.handle(ch, (e, ...a) => {
    if (!fromKite(e)) throw new Error('Not allowed');
    return fn(e, ...(a as never[]));
  });
}

function setupIpc() {
  // Every handler checks the sender is Kite's own UI.
  const on = (ch: string, fn: (e: IpcMainEvent, ...a: never[]) => void) => ipcMain.on(ch, (e, ...a) => fromKite(e) && fn(e, ...(a as never[])));
  const handle = handleFromKite;

  handle('state:load', () => storage.load());
  handle('state:save', (_e, json: string) => storage.saveAsync(json));
  // The saved tabs couldn't be read: the day of the newest backup that can be, so the UI can say so.
  handle('state:recovered', () => (storage.unreadable ? (storage.newestSnapshot()?.date ?? '') : null));
  on('state:reveal-backup', () => {
    const snap = storage.unreadable ? storage.newestSnapshot() : null;
    if (snap) shell.showItemInFolder(snap.path);
  });
  // Used on quit, when there's no time to wait for an async reply.
  ipcMain.on('state:save-sync', (e, json: string) => {
    if (!fromKite(e)) return void (e.returnValue = false);
    try {
      storage.save(json);
      e.returnValue = true;
    } catch {
      e.returnValue = false;
    }
  });
  on('page:register', (e, id: number, tabId: string) => {
    pages.set(id, { tabId, host: e.sender });
    e.sender.send('shields-count', { tabId, count: network.count(id) });
    const wc = allWebContents.fromId(id);
    if (wc && !wc.isDestroyed()) {
      engine.addPage(wc);
      for (const waiter of [...pageWaiters]) waiter(wc);
    }
  });
  // Sidebar row menus are native menus on macOS (Arc's are NSMenus). Quiet test runs keep the in-window menu so nothing pops up over the user's apps.
  handle('menu:popup', (e, items: unknown, x: unknown, y: unknown) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!isMac || quiet || !win || !Array.isArray(items) || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    return new Promise<number | null>((resolve) => {
      const build = (list: NativeMenuItem[]): MenuItemConstructorOptions[] =>
        list.slice(0, 200).map((it) =>
          it.separator
            ? { type: 'separator' as const }
            : { label: String(it.label ?? '').slice(0, 200), enabled: !it.disabled, ...(Array.isArray(it.submenu) ? { submenu: build(it.submenu) } : { click: () => resolve(typeof it.id === 'number' ? it.id : null) }) },
        );
      Menu.buildFromTemplate(build(items as NativeMenuItem[])).popup({ window: win, x: Math.round(Number(x)), y: Math.round(Number(y)), callback: () => resolve(null) });
    });
  });
  // SF Symbols for Kite's own UI, drawn by macOS on request (see sfSymbols.ts).
  handle('sf:symbol', (_e, req: { name?: unknown; size?: unknown; weight?: unknown; scale?: unknown }) => {
    const size = Number(req?.size);
    if (typeof req?.name !== 'string' || !/^[a-z0-9.]{1,80}$/.test(req.name) || !(size >= 4 && size <= 128)) return null;
    if (!SYMBOL_WEIGHTS.includes(req.weight as SymbolWeight) || !SYMBOL_SCALES.includes(req.scale as SymbolScale)) return null;
    return sfSymbol({ name: req.name, size, weight: req.weight as SymbolWeight, scale: req.scale as SymbolScale });
  });
  // A Space that is always light or dark makes its pages see that in prefers-color-scheme (Arc shows
  // example.com dark in a dark Space). It is emulated on that one page, through its debugger, so the
  // other Spaces' pages and Kite's own window keep following the system. Claude's tools share the attachment.
  on('page:scheme', (e, id: number, scheme: unknown) => {
    const page = pages.get(id);
    const wc = allWebContents.fromId(id);
    if (!page || page.host !== e.sender || !wc || wc.isDestroyed()) return;
    const want = scheme === 'light' || scheme === 'dark' ? scheme : null;
    schemes.set(id, want);
    void applyScheme(wc);
  });
  on('ext:tabs', (e, model: TabModel) => extensionTabs.push(e.sender, model));
  on('ext:host-reply', (_e, seq: number, reply: { value?: unknown; error?: string }) => windowApis.reply(seq, reply));
  on('ext:events', (_e, list: HostEvent[]) => windowApis.events(Array.isArray(list) ? list : []));
  on('page:unregister', (_e, id: number) => {
    schemes.delete(id);
    const wc = allWebContents.fromId(id);
    if (wc) engine.removePage(wc);
    pages.delete(id);
  });
  // Run Kite's helper scripts in a separate "world" the page itself can't see or tamper with.
  handle('page:exec-isolated', async (e, id: number, code: string) => {
    const page = pages.get(id);
    if (!page || page.host !== e.sender) throw new Error('Unknown page');
    const wc = allWebContents.fromId(id);
    return wc ? wc.executeJavaScriptInIsolatedWorld(1999, [{ code }]) : null;
  });
  // Picture-in-picture by hand (⌘⇧P) and on tab switches.
  handle('pip:enter', async (e, id: number) => {
    const page = pages.get(id);
    if (!page || page.host !== e.sender) return false;
    const status = await enterPip(id);
    pipLog(`enter (switch or ⌘⇧P): tab ${page.tabId} → ${status}`);
    return pipPopped(status);
  });
  handle('pip:exit', async (e, id: number) => {
    const page = pages.get(id);
    if (!page || page.host !== e.sender) return;
    if (pipLeft?.wcId === id) pipLeft = null;
    await exitPip(id);
  });
  // A page said "media paused" — but one paused video (a preview, an ad) doesn't mean
  // nothing plays any more. Check every frame.
  handle('page:media-playing', async (e, id: number) => {
    const page = pages.get(id);
    const wc = allWebContents.fromId(id);
    if (!page || page.host !== e.sender || !wc || wc.isDestroyed()) return false;
    for (const frame of wc.mainFrame.framesInSubtree) {
      try {
        if ((await frame.executeJavaScript(MEDIA_PLAYING_SCRIPT)) === true) return true;
      } catch {
        /* frame went away */
      }
    }
    return false;
  });
  on('window:shell', (e, color: unknown) => {
    // The same string the page keeps for its own first paint: the frame for a light and a dark Mac, and a picture's average.
    const saved = parseShell(color);
    const hex = saved && shellHex(pickShell(saved, nativeTheme.shouldUseDarkColors));
    if (!saved || !hex || !mainWindow || e.sender !== mainWindow.webContents) return;
    mainWindow.setBackgroundColor(hex);
    if (!remembersWindow) return;
    try {
      writeFileSync(shellFile(), encodeShell(saved));
    } catch {
      /* the next launch just opens on the default frame */
    }
  });
  // macOS: the window buttons follow the sidebar (and hide with it) instead of needing an empty band above the page.
  on('window:buttons', (e, v: { visible?: unknown; x?: unknown; y?: unknown }) => {
    if (!isMac || !mainWindow || e.sender !== mainWindow.webContents || !v) return;
    const num = (n: unknown, max: number) => Math.round(Math.max(0, Math.min(max, Number(n) || 0)));
    testHooks?.windowButtons.push({ visible: !!v.visible, x: num(v.x, 10000), y: num(v.y, 200) });
    mainWindow.setWindowButtonVisibility(!!v.visible);
    if (v.visible) mainWindow.setWindowButtonPosition({ x: num(v.x, 10000), y: num(v.y, 200) });
  });

  // ---- Shields, privacy and security ----
  // These two come from Shields' page preload inside web pages (never from Kite's UI).
  // Pages can't reach them: the preload runs in an isolated world and exposes nothing.
  const frameUrlOf = (e: IpcMainEvent | IpcMainInvokeEvent, claimed: unknown) => {
    const actual = e.senderFrame?.url ?? '';
    const url = /^https?:/i.test(actual) ? actual : typeof claimed === 'string' ? claimed : '';
    return /^https?:/i.test(url) && url.length < 8192 ? url : '';
  };
  ipcMain.on('shields:frame', (e, claimed: unknown) => {
    const url = frameUrlOf(e, claimed);
    e.returnValue = webPages.has(e.sender.id) && url ? network.frameFixes(e.sender.id, url) : null;
  });
  // A link in a page is about to be followed: warm its site's connection (see pagePreload.ts).
  ipcMain.on('page:warm', (e, url: unknown) => {
    if (!webPages.has(e.sender.id) || typeof url !== 'string' || url.length > 2048 || !/^https?:\/\//i.test(url)) return;
    network.warmLink(e.sender.id, e.sender.session, url);
  });
  // The Download button on a video (see pagePreload.ts): whether to draw it, and its press. It is drawn only
  // when that video can be saved: a plain file, or a page with a stream that is neither protected nor live.
  // null: the button is switched off in Settings. Each stream is looked at once per page.
  const streamChecks = new WeakMap<WebContents, Map<string, Promise<boolean>>>();
  ipcMain.handle('page:video-bar', async (e, src: unknown): Promise<boolean | null> => {
    const wc = e.sender;
    if (!webPages.has(wc.id) || !prefs.videoDownloadBar) return null;
    if (directVideoUrl(typeof src === 'string' ? src : '')) return true;
    let checks = streamChecks.get(wc);
    if (!checks) streamChecks.set(wc, (checks = new Map()));
    for (const m of network.media(wc.id).filter((x) => x.kind === 'stream').slice(0, 3)) {
      let check = checks.get(m.url);
      if (!check) checks.set(m.url, (check = downloads.canSaveStream(wc.session, m.url, wc.getURL())));
      if (await check) return true;
    }
    return false;
  });
  // The menu: what this page has that can be saved. The page gets the lines to show, never the
  // addresses; it answers with a line's number.
  const videoMenus = new WeakMap<WebContents, VideoChoice[]>();
  ipcMain.handle('page:video-list', async (e, src: unknown) => {
    const wc = e.sender;
    if (!webPages.has(wc.id) || !prefs.videoDownloadBar) return [];
    const media = network.media(wc.id);
    const variants: Record<string, Awaited<ReturnType<typeof downloads.hlsVariants>>> = {};
    for (const m of media.filter((x) => x.kind === 'stream').slice(0, 3)) {
      try {
        variants[m.url] = await downloads.hlsVariants(wc.session, m.url, wc.getURL());
      } catch {
        // one line for the stream as it is
      }
    }
    if (wc.isDestroyed()) return [];
    const list = videoChoices(typeof src === 'string' ? src : '', media, variants);
    videoMenus.set(wc, list);
    return list.map((c) => ({ label: c.label, detail: c.detail }));
  });
  ipcMain.on('page:video-pick', (e, index: unknown, at: unknown) => {
    const wc = e.sender;
    if (!webPages.has(wc.id) || !prefs.videoDownloadBar) return;
    // -1 is the menu's last line, "Open Downloads".
    if (index === -1) return sendToMain('video-save', { webContentsId: wc.id, action: 'open' });
    const pick = typeof index === 'number' ? videoMenus.get(wc)?.[index] : undefined;
    if (!pick || !isWebUrl(pick.url)) return;
    if (pick.hls) void downloads.downloadHls(wc, pick.url, wc.getTitle().slice(0, 120));
    else downloads.downloadUrl(wc, pick.url);
    // Where the button was pressed (top frame only), so the UI can show the download leaving from there.
    const p = at as { x?: unknown; y?: unknown } | null;
    const point = e.senderFrame === wc.mainFrame && p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: Math.max(0, Math.min(10000, p.x)), y: Math.max(0, Math.min(10000, p.y)) } : null;
    sendToMain('video-save', { webContentsId: wc.id, action: 'started', at: point });
  });
  ipcMain.handle('shields:dom', (e, claimed: unknown, classes: unknown, ids: unknown, hrefs: unknown) => {
    const url = frameUrlOf(e, claimed);
    const strs = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 512).slice(0, max) : []);
    if (!webPages.has(e.sender.id) || !url) return '';
    return network.domFixes(e.sender.id, url, strs(classes, 5000), strs(ids, 3000), strs(hrefs, 2000));
  });
  on('prefs:set', (e, p: unknown) => {
    if (!mainWindow || e.sender !== mainWindow.webContents) return;
    prefs = readPrefs(p);
    network.prefsChanged();
  });
  handle('shields:status', () => network.status());
  handle('shields:page', (e, id: number) => (pageOf(e, id) ? network.pageLog(id) : { total: 0, hosts: [] }));
  on('shields:clear-stats', () => network.clearStats());
  handle('shields:refresh', async () => {
    await network.refresh();
    return network.status();
  });
  // Home page weather widget: Open-Meteo (no key, no account). Only the place name leaves the computer.
  const weatherCache = new Map<string, { at: number; value: unknown }>();
  handle('home:weather', async (_e, place: string): Promise<Result<unknown>> => {
    const q = String(place ?? '').trim().slice(0, 80);
    if (!q) return { error: 'Type a place.' };
    const key = q.toLowerCase();
    const hit = weatherCache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60_000) return { value: hit.value };
    try {
      const geo = (await (await net.fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=en&format=json`)).json()) as { results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number }[] };
      const g = geo.results?.[0];
      if (!g) return { error: `Couldn’t find “${q}”.` };
      const f = (await (
        await net.fetch(`https://api.open-meteo.com/v1/forecast?latitude=${g.latitude}&longitude=${g.longitude}&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,weather_code&forecast_days=5&timezone=auto`)
      ).json()) as { current: { temperature_2m: number; weather_code: number; wind_speed_10m: number }; daily: { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; weather_code: number[] } };
      const value = {
        place: [g.name, g.admin1 && g.admin1 !== g.name ? g.admin1 : '', g.country].filter(Boolean).join(', '),
        current: { temp: Math.round(f.current.temperature_2m), code: f.current.weather_code, wind: Math.round(f.current.wind_speed_10m) },
        daily: f.daily.time.map((date, i) => ({ date, max: Math.round(f.daily.temperature_2m_max[i]), min: Math.round(f.daily.temperature_2m_min[i]), code: f.daily.weather_code[i] })),
        fetchedAt: Date.now(),
      };
      weatherCache.set(key, { at: Date.now(), value });
      if (weatherCache.size > 50) weatherCache.delete(weatherCache.keys().next().value!);
      return { value };
    } catch (err) {
      return { error: `Couldn’t reach the weather service: ${(err as Error).message}` };
    }
  });
  // An icon's pixels, so the sidebar can tell whether it would vanish on the shell (a black
  // mark on a dark sidebar) and give it a plate. The page's own icon usually can't be read
  // from the UI (sites don't share it), so it is fetched here, small and bounded, through the
  // app's own session (no site cookies), and handed back as a 16px PNG.
  const iconPixelCache = new Map<string, Promise<string | null>>();
  handle('icon:pixels', (_e, url: string): Promise<string | null> => {
    if (typeof url !== 'string' || !isWebUrl(url) || url.length > 2048) return Promise.resolve(null);
    let p = iconPixelCache.get(url);
    if (!p) {
      p = (async () => {
        const stop = new AbortController();
        const timer = setTimeout(() => stop.abort(), 5000);
        try {
          const res = await net.fetch(url, { headers: browserHeaders('image'), signal: stop.signal, redirect: 'follow' });
          const type = res.headers.get('content-type') ?? '';
          if (!res.ok || !/^image\//i.test(type)) return null;
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length === 0 || buf.length > 512 * 1024) return null;
          // SVG: the UI draws it itself (it holds no scripts when used as an image).
          if (/svg/i.test(type)) return `data:image/svg+xml;base64,${buf.toString('base64')}`;
          const img = nativeImage.createFromBuffer(buf);
          return img.isEmpty() ? null : img.resize({ width: 16, height: 16, quality: 'good' }).toDataURL();
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      })();
      iconPixelCache.set(url, p);
      if (iconPixelCache.size > 500) iconPixelCache.delete(iconPixelCache.keys().next().value as string);
    }
    return p;
  });
  // A site's icon when no page has reported one (a shortcut typed by hand, a search engine):
  // read the <link rel="icon"> from its home page, else its /favicon.ico if that is an image.
  // Only the site itself is contacted, through the app's own session (no site cookies there).
  const siteIconCache = new Map<string, Promise<string | null>>();
  // Search suggestions: checked here too, not only in the UI. Asked from an in-memory session
  // of their own, so no site's cookies (a Google sign-in) go with the typed words.
  handle('search:suggest', (e, query: unknown): Promise<string[]> => {
    if (!prefs.searchSuggestions || !e.sender.session.isPersistent()) return Promise.resolve([]);
    const ses = session.fromPartition('kite-suggestions');
    return fetchSuggestions(prefs.searchEngine, query, (url, signal) => ses.fetch(url, { signal, credentials: 'omit', headers: { accept: 'application/json' } }));
  });
  handle('site:icon', (_e, url: string): Promise<string | null> => {
    if (typeof url !== 'string' || !isWebUrl(url) || url.length > 2048) return Promise.resolve(null);
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return Promise.resolve(null);
    }
    let p = siteIconCache.get(origin);
    if (!p) {
      p = findSiteIcon(origin, iconFetch);
      siteIconCache.set(origin, p);
      if (siteIconCache.size > 500) siteIconCache.delete(siteIconCache.keys().next().value!);
    }
    return p;
  });
  on('net:allow-http', (_e, host: string) => typeof host === 'string' && /^[a-z0-9.-]{1,253}$/i.test(host) && network.allowHttp(host));
  // While you type an address, its connection opens, so Enter has less to wait for.
  const preconnected = new Map<string, number>();
  on('net:preconnect', (_e, url: string, partition: string) => {
    if (typeof url !== 'string' || !isWebUrl(url) || url.length > 2048) return;
    const ses = ensureJar(isKitePartition(partition) ? partition : PARTITION);
    let origin = '';
    try {
      origin = new URL(url).origin;
    } catch {
      return;
    }
    // Once per origin per few seconds: typing letter by letter must not open a socket each keystroke.
    const now = Date.now();
    if ((preconnected.get(origin) ?? 0) > now - 10_000) return;
    preconnected.set(origin, now);
    if (preconnected.size > 200) preconnected.delete(preconnected.keys().next().value!);
    network.preconnect(ses, origin);
  });
  handle('permissions:list', () => permissions.list());
  on('permissions:forget', (_e, site?: string, permission?: string) => permissions.forget(typeof site === 'string' ? site : undefined, typeof permission === 'string' ? permission : undefined));
  handle('privacy:clear', (_e, what: ClearWhat, site?: string) => clearData({ cookies: !!what?.cookies, cache: !!what?.cache, storage: !!what?.storage }, typeof site === 'string' ? site : undefined));

  // ---- Downloads ----
  /** The page behind a webContents id, if it belongs to the window that asks. */
  const pageOf = (e: IpcMainEvent | IpcMainInvokeEvent, id: number) => {
    const page = pages.get(id);
    const wc = allWebContents.fromId(id);
    return page && page.host === e.sender && wc && !wc.isDestroyed() ? wc : null;
  };
  handle('downloads:list', () => downloads.list());
  handle('downloads:link', (_e, url: string, partition: string) => {
    if (typeof url !== 'string' || !isWebUrl(url) || url.length > 4096) return 'That isn’t a web address.';
    downloads.downloadLink(ensureJar(typeof partition === 'string' && jars.has(partition) ? partition : PARTITION), url);
    return null;
  });
  handle('downloads:act', (_e, action: string, id?: string) =>
    ['pause', 'resume', 'cancel', 'open', 'reveal', 'remove', 'clear', 'retry', 'trash'].includes(action) ? downloads.act(action as 'pause', typeof id === 'string' ? id : undefined) : null,
  );
  handle('media:list', async (e, id: number) => {
    const wc = pageOf(e, id);
    if (!wc) return [];
    const found = new Map(network.media(id).map((m) => [m.url, m]));
    // Plain video/audio files on the page that haven't started loading yet.
    for (const frame of wc.mainFrame.framesInSubtree) {
      try {
        const list = (await frame.executeJavaScript(
          `[...document.querySelectorAll('video,audio')].flatMap((m) => [m.currentSrc, ...[...m.querySelectorAll('source')].map((s) => s.src)].filter((u) => /^https?:/.test(u || '')).map((u) => ({ url: u, audio: m.tagName === 'AUDIO' }))).slice(0, 20)`,
        )) as { url: string; audio: boolean }[];
        for (const m of list) {
          if (found.has(m.url)) continue;
          const stream = /\.m3u8(\?|$)/i.test(m.url);
          found.set(m.url, { url: m.url, kind: stream ? 'stream' : m.audio ? 'audio' : 'video', mime: '', size: 0, label: m.url.split('/').pop()?.split('?')[0] || 'media' });
        }
      } catch {
        /* frame went away */
      }
    }
    return [...found.values()];
  });
  on('media:download', (e, id: number, url: string) => {
    const wc = pageOf(e, id);
    if (wc && isWebUrl(url)) downloads.downloadUrl(wc, url);
  });
  handle('media:hls-variants', async (e, id: number, url: string): Promise<Result<unknown>> => {
    const wc = pageOf(e, id);
    if (!wc || !isWebUrl(url)) return { error: 'That page is gone.' };
    try {
      return { value: await downloads.hlsVariants(wc.session, url, wc.getURL()) };
    } catch (err) {
      return { error: (err as Error).message };
    }
  });
  on('media:hls-download', (e, id: number, url: string, title: string) => {
    const wc = pageOf(e, id);
    if (wc && isWebUrl(url)) void downloads.downloadHls(wc, url, String(title ?? '').slice(0, 120));
  });

  // ---- Chrome extensions ----
  const attempt = async <T,>(fn: () => T | Promise<T>): Promise<Result<T>> => {
    try {
      return { value: await fn() };
    } catch (err) {
      return { error: (err as Error).message || 'Something went wrong.' };
    }
  };
  handle('ext:list', () => extensions.list());
  handle('ext:pick', async (e, kind: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const res = await dialog.showOpenDialog(
      win,
      kind === 'folder'
        ? { title: 'Choose an unpacked extension folder', properties: ['openDirectory'] }
        : { title: 'Choose an extension file', properties: ['openFile'], filters: [{ name: 'Chrome extension', extensions: ['crx', 'zip'] }] },
    );
    if (res.canceled || !res.filePaths[0]) return { value: null };
    return attempt(() => (kind === 'folder' ? extensions.previewFolder(res.filePaths[0]) : extensions.previewFile(res.filePaths[0])));
  });
  handle('ext:store', (_e, input: string) => attempt(() => extensions.previewStore(String(input ?? ''))));
  handle('ext:confirm', (_e, token: string) => attempt(async () => (await extensions.confirm(String(token)), true as const)));
  on('ext:cancel', (_e, token: string) => extensions.cancel(String(token)));
  handle('ext:enable', (_e, id: string, enabled: boolean) => extensions.setEnabled(String(id), !!enabled));
  handle('ext:shortcut', (_e, id: unknown, command: unknown, keys: unknown) => attempt(async () => (extensions.setShortcut(String(id), String(command), typeof keys === 'string' ? keys : ''), true as const)));
  handle('ext:remove', (_e, id: string) => extensions.remove(String(id)));
  handle('ext:open', (_e, id: string, which: string) => extensions.openPage(String(id), which === 'options' ? 'options' : 'popup'));
  handle('ext:check-updates', () => attempt(() => extensions.checkUpdates()));
  handle('ext:update-accept', (_e, id: string) => attempt(async () => (await extensions.acceptUpdate(String(id)), true as const)));
  on('ext:update-dismiss', (_e, id: string) => extensions.dismissUpdate(String(id)));
  handle('ext:ready', () => extensionsLoaded);
  // An extension's pop-up, as a bubble under the icon that was clicked (a second click closes it).
  handle('ext:popup', (e, id: unknown, anchor: unknown) => {
    if (!mainWindow || e.sender !== mainWindow.webContents || typeof id !== 'string' || !anchor || typeof anchor !== 'object') return false;
    const a = anchor as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 100000 ? v : null);
    const [x, y, w, h] = [num(a.x), num(a.y), num(a.w), num(a.h)];
    const url = extensions.pageUrl(id, 'popup');
    const engineId = url && extensionUrlOwner(url);
    if (x === null || y === null || w === null || h === null || !url || !engineId) return false;
    return extensionPopups.toggle(id, url, engineId, { x, y, w, h });
  });
  handle('ext:omnibox', (_e, id: unknown, v: unknown) => {
    const eid = extensions.engineIdOf(String(id));
    const e = omniboxEvent(v);
    return eid && e ? omnibox.input(eid, e) : { defaultDescription: '' };
  });
  handle('ext:page-url', (_e, id: string, which: string) => extensions.pageUrl(String(id), which === 'options' || which === 'newtab' ? which : 'popup'));
  // The toolbar buttons of the extensions: badge, title and icon for the tab on screen, and what a click does.
  handle('ext:actions', () => engine.actions());
  handle('ext:click', (e, id: unknown, anchor: unknown) => {
    if (!mainWindow || e.sender !== mainWindow.webContents || typeof id !== 'string' || !anchor || typeof anchor !== 'object') return 'none';
    const a = anchor as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 100000 ? v : 0);
    const eid = extensions.engineIdOf(id);
    return eid ? engine.click(id, eid, { x: num(a.x), y: num(a.y), w: num(a.w), h: num(a.h) }) : 'none';
  });
  // From an extension's own page (never a web page): a call only Kite can answer (offscreen documents, side panels, sign-in).
  ipcMain.handle('ext:api', (e, name: unknown, args: unknown) => {
    const url = e.senderFrame?.url ?? '';
    const eid = extensionUrlOwner(url);
    if (!eid || !extensions.isOwnPage(url)) throw new Error('Not an extension page.');
    return engine.callApi(e.sender.session, eid, String(name), Array.isArray(args) ? args : [], { page: e.sender });
  });
  on('debug:log', (_e, msg: string) => typeof msg === 'string' && debugLog(msg.slice(0, 500)));
  // Buttons on Kite's frame around the floating video.
  // Play/pause, seek (drag the slider), skip 10 seconds.
  on('pip-frame:media', (e, cmd: unknown) => {
    if (!pipFrame.isFrameWindow(BrowserWindow.fromWebContents(e.sender)) || !isPipMediaCommand(cmd)) return;
    if (cmd.cmd === 'mute') return void toggleFloatingMute().then(() => pipFrame.refresh());
    if (cmd.cmd === 'rate') pipSessionRate = cmd.rate;
    void runInPipPage(pipMediaScript(cmd), true).then(() => pipFrame.refresh());
  });
  // Drag on the video: move the floating window; drag an edge or corner: resize it.
  on('pip-frame:drag', (e, phase: unknown, edge: unknown) => {
    if (!pipFrame.isFrameWindow(BrowserWindow.fromWebContents(e.sender))) return;
    if (phase === 'start') pipFrame.startDrag(RESIZE_EDGES.includes(edge as ResizeEdge) ? (edge as ResizeEdge) : 'move');
    else pipFrame.releaseDrag();
  });
  on('pip-frame:action', (e, action: PipFrameAction) => {
    if (!pipFrame.isFrameWindow(BrowserWindow.fromWebContents(e.sender)) || !PIP_FRAME_ACTIONS.includes(action)) return;
    void pipFrameAction(action);
  });
  on('tab:active', (e, tabId: unknown, siteTabId: unknown) => {
    if (!mainWindow || e.sender !== mainWindow.webContents) return;
    const id = (v: unknown) => (typeof v === 'string' && v.length < 200 ? v : null);
    const next = id(tabId);
    if (next !== shownTab) extensionPopups.close(); // a pop-up belongs to the tab it was opened on
    shownTab = next;
    shownSite = id(siteTabId);
    engine.syncActive();
  });
  // Which tabs to pop out if you switch apps — kept up to date by the main window.
  on('pip:targets', (e, tabIds: string[]) => {
    if (!mainWindow || e.sender !== mainWindow.webContents || !Array.isArray(tabIds)) return;
    pipTargets = tabIds.filter((t) => typeof t === 'string').slice(0, 4);
    pipTargetsHost = e.sender;
  });
  on('shortcuts:set', (_e, map: Record<string, string>, hotkey: string) => {
    const changed = JSON.stringify(map) !== JSON.stringify(shortcuts);
    shortcuts = map;
    if (changed) buildAppMenu();
    if (hotkey !== littleHotkey) {
      littleHotkey = hotkey;
      registerGlobalHotkey();
    }
  });
  on('little:open', (_e, url: string) => void createLittleWindow(url));
  on('little:to-main', (e, url: string, spaceId: string | null) => {
    if (!isWebUrl(url) && !isLocalPage(url)) return;
    sendToMain('little-to-main', { url, spaceId });
    const win = ensureMainWindow();
    win.show();
    win.focus();
    BrowserWindow.fromWebContents(e.sender)?.close();
  });
  on('little:archive', (_e, url: string, title: string) => {
    if (isWebUrl(url) || isLocalPage(url)) sendToMain('little-archived', { url, title: String(title).slice(0, 300) });
  });
  handle('arc:pick', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const res = await dialog.showOpenDialog(win!, {
      title: 'Choose StorableSidebar.json',
      defaultPath: existsSync(arcDefaultPath()) ? arcDefaultPath() : homedir(),
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return { path: res.filePaths[0], text: readFileSync(res.filePaths[0], 'utf8') };
  });
  handle('arc:read-default', () => {
    const p = arcDefaultPath();
    if (!existsSync(p)) return null;
    return { path: p, text: readFileSync(p, 'utf8') };
  });
  setupBrowserImport(handle, { vault: () => vault, extensions: () => extensions, jar: ensureJar });
  on('auth:answer', (e, id: unknown, answer: unknown) => {
    const waiting = typeof id === 'string' ? signIns.get(id) : undefined;
    if (!waiting || waiting.host !== e.sender) return;
    const a = answer as { user?: unknown; pass?: unknown } | null;
    waiting.answer(a && typeof a.user === 'string' && typeof a.pass === 'string' && a.user.length < 1024 && a.pass.length < 4096 ? { user: a.user, pass: a.pass } : null);
  });
  handle('browser:set-default', async () => {
    if (!(app.setAsDefaultProtocolClient('http') && app.setAsDefaultProtocolClient('https'))) return false;
    // macOS answers at once but asks the person ("change your default web browser to Kite or keep Safari?"):
    // only report success once the system really says Kite is the default. No answer in 20 seconds means they kept the other one.
    if (!isMac || process.env.KITE_TEST) return true;
    return pollUntil(() => app.isDefaultProtocolClient('https'), 20_000);
  });
  handle('browser:is-default', () => app.isDefaultProtocolClient('https'));
  handle('app:info', (): AppInfo => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    dataDir: app.getPath('userData'),
    packaged: app.isPackaged,
  }));
  on('app:reveal-data', () => shell.showItemInFolder(storage.file));
  // Updates: the UI asks (once a day when the setting is on, or from "Check now"). A newer
  // Kite that can install itself downloads in the background and the sidebar says when it is
  // ready; any other opens the installer's page. Only links to a GitHub release are ever opened.
  // Test runs never call out to GitHub.
  handle('update:check', async () => {
    if (process.env.KITE_TEST && !process.env.KITE_TEST_UPDATE_SERVER) return { value: null };
    const found = await checkForUpdate();
    if (!found.error) {
      knownUpdate = found.value ?? null;
      if (found.value) offerUpdate(found.value);
    }
    return found;
  });
  handle('update:status', () => updateStatus);
  on('update:open', (_e, url: string) => {
    if (typeof url !== 'string' || !isUpdateUrl(url)) return;
    if (knownUpdate && (url === knownUpdate.downloadUrl || url === knownUpdate.pageUrl)) downloadInstaller(knownUpdate);
    else void shell.openExternal(url).catch(() => undefined);
  });
  on('update:restart', () => {
    if (updateStatus.kind === 'ready') restartToUpdate();
  });
  on('page:print', (e, id: number) => pageOf(e, id)?.print());
  // "View Page Source": the HTML as the server sent it (not the live DOM), through the Space's cookie jar.
  handle('page:source', async (_e, url: string, partition: string): Promise<Result<{ text: string; status: number; contentType: string; truncated: boolean }>> => {
    if (typeof url !== 'string' || !isWebUrl(url) || url.length > 8192) return { error: 'Only web pages have source to show.' };
    const ses = ensureJar(isKitePartition(partition) ? partition : PARTITION);
    const MAX = 4 * 1024 * 1024;
    try {
      const res = await ses.fetch(url, { headers: { Accept: 'text/html,*/*;q=0.8' }, redirect: 'follow' });
      const buf = Buffer.from(await res.arrayBuffer());
      const truncated = buf.length > MAX;
      return { value: { text: buf.subarray(0, MAX).toString('utf8'), status: res.status, contentType: res.headers.get('content-type') ?? '', truncated } };
    } catch (err) {
      return { error: `Couldn’t fetch the page: ${(err as Error).message}` };
    }
  });
  handle('page:save', (e, id: number) => {
    const wc = pageOf(e, id);
    return wc ? savePage(wc) : 'That page is gone.';
  });
  handle('page:capture', (e, id: number, full: boolean) => {
    const wc = pageOf(e, id);
    return wc ? capturePage(wc, !!full) : { error: 'That page is gone.' };
  });
  on('capture:reveal', (_e, path: string) => {
    if (typeof path === 'string' && captures.has(path)) shell.showItemInFolder(path);
  });
  // The user picks where the file goes in a Save dialog; the name is only a suggestion.
  handle('file:export', async (e, name: string, text: string) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const safeName = String(name).replace(/[/\\:*?"<>|]+/g, '-').slice(0, 120) || 'kite-export.txt';
    const res = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), safeName) });
    if (res.canceled || !res.filePath) return false;
    try {
      writeFileSync(res.filePath, String(text), 'utf8');
      return true;
    } catch (err) {
      // Say so here: the pages that ask only look at yes or no, and a missing backup must not go unnoticed.
      errorLog(`export failed: ${(err as Error).message}`);
      const code = (err as NodeJS.ErrnoException).code;
      const opts = {
        type: 'warning' as const,
        message: `Couldn’t save “${basename(res.filePath)}”`,
        detail: code === 'ENOSPC' ? 'The disk is full.' : code === 'EACCES' || code === 'EPERM' || code === 'EROFS' ? 'Kite isn’t allowed to write there. Choose another folder.' : 'Kite couldn’t write the file there. Choose another folder.',
        buttons: ['OK'],
      };
      await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
      return false;
    }
  });
}

/**
 * The menu bar: every Kite action, with its shortcut shown beside it.
 *
 * Keys are handled by Kite's own window (and forwarded from pages), so the menu shows
 * the shortcuts without registering them (macOS); elsewhere the menu bar is hidden
 * and only its items are used. Rebuilt whenever shortcuts change.
 */
function buildAppMenu() {
  const send = (action: string) => (_item?: unknown, _win?: unknown, event?: Electron.KeyboardEvent) => {
    // macOS still runs an item for a key the page left unused, registered or not. For ⌘← and its kind the
    // page has already been asked (see before-input-event), so acting here too would go back twice.
    if (event?.triggeredByAccelerator && isTextEditingShortcut(shortcuts[action] ?? '', isMac)) return;
    const w = focusedAppWindow();
    if (w) sendShortcut(w.webContents, action);
  };
  const keyOf = (action: string): Partial<Electron.MenuItemConstructorOptions> => {
    const combo = shortcuts[action] ?? DEFAULT_SHORTCUTS[action] ?? '';
    const acc = combo ? toAccelerator(combo) : null;
    // macOS: shown, not registered (the window handles keys). Other systems: no menu accelerators at all.
    return isMac && acc ? { accelerator: acc, registerAccelerator: false } : {};
  };
  const item = (label: string, action: string, extra: Partial<Electron.MenuItemConstructorOptions> = {}): Electron.MenuItemConstructorOptions => ({ label, click: send(action), ...keyOf(action), ...extra });
  const sep = (): Electron.MenuItemConstructorOptions => ({ type: 'separator' });
  /** Developer Tools for the page on screen (so a devtools extension's panels, like React's, load with it). */
  const pageDevTools = () => {
    const host = focusedAppWindow();
    const shown = host === mainWindow && activeTabId() ? allWebContents.fromId(activeTabId()) : null;
    // Failing that, the page shown in the focused window: the most recently focused webview it hosts.
    const inWindow = host ? [...pages].filter(([, p]) => p.host === host.webContents).map(([id]) => allWebContents.fromId(id)).filter((w): w is WebContents => !!w && !w.isDestroyed()) : [];
    const guest = shown && !shown.isDestroyed() ? shown : (inWindow.find((w) => w.isFocused()) ?? inWindow.pop());
    if (!guest) return;
    if (guest.isDevToolsOpened()) guest.closeDevTools();
    else guest.openDevTools({ mode: 'detach', activate: !quiet });
  };
  // Mac apps keep this under the app's name; it says so while the question is out (up to 10 seconds).
  const checkForUpdatesItem: Electron.MenuItemConstructorOptions = { id: 'check-updates', label: 'Check for Updates…', click: () => void checkForUpdatesFromMenu() };
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' as const },
            checkForUpdatesItem,
            sep(),
            item('Settings…', 'settings'),
            sep(),
            { role: 'services' as const },
            sep(),
            { role: 'hide' as const },
            { role: 'hideOthers' as const },
            { role: 'unhide' as const },
            sep(),
            { role: 'quit' as const },
          ],
        }]
      : []),
    {
      label: 'File',
      submenu: [
        item('New Tab…', 'commandBar'),
        item('New Little Window', 'littleWindow', { click: () => void createLittleWindow('kite://new') }),
        item('New Note', 'newNote'),
        item('New Folder', 'newFolder'),
        item('New Space', 'newSpace'),
        sep(),
        item('Open Address…', 'editUrl'),
        item('Reopen Closed Tab', 'reopenClosed'),
        item('Close Tab', 'closeTab'),
        sep(),
        item('Save Page As…', 'savePage'),
        item('Print Page…', 'print'),
        sep(),
        item('Import from Arc…', 'importArc'),
        item('Import from Another Browser…', 'importBrowser'),
        item('Set as Default Browser', 'setDefaultBrowser'),
        sep(),
        isMac ? { role: 'close', accelerator: 'Shift+Command+W' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, sep(),
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' },
        sep(),
        item('Find in Page…', 'findInPage'),
        item('Copy Link', 'copyUrl'),
        item('Copy URL as Markdown', 'copyMarkdown'),
        ...(isMac ? [sep(), { role: 'startSpeaking' as const }, { role: 'stopSpeaking' as const }] : []),
      ],
    },
    {
      label: 'View',
      submenu: [
        item('Reload Page', 'reload'),
        item('Reload Without Cache', 'hardReload'),
        item('Stop Loading', 'stopLoading'),
        item('Clear Cookies and Reload', 'clearCookiesRefresh'),
        item('Clear Cache and Reload', 'clearCacheRefresh'),
        sep(),
        { label: 'Capture', submenu: [item('Capture', 'capture'), item('Capture Full Page', 'captureFull')] },
        sep(),
        item('Zoom In', 'zoomIn'),
        item('Zoom Out', 'zoomOut'),
        item('Zoom to Actual Size', 'zoomReset'),
        sep(),
        item('Switch Light / Dark Appearance', 'toggleTheme'),
        item('Switch Style: Studio / Halo', 'toggleStyle'),
        item('Show / Hide Sidebar', 'toggleSidebar'),
        item('Add Split View', 'newSplit'),
        item('Separate Split View', 'unsplit'),
        sep(),
        item('Pop Out Video', 'popOutVideo'),
        item('Mute / Unmute Tab', 'toggleMute'),
        sep(),
        { role: 'togglefullscreen' },
        sep(),
        item('View Source', 'viewSource'),
        { label: 'Developer Tools', accelerator: isMac ? 'Alt+Command+I' : 'Ctrl+Shift+I', click: pageDevTools },
        { label: 'Developer Tools for Kite Itself', accelerator: 'Alt+CommandOrControl+Shift+I', click: () => BrowserWindow.getFocusedWindow()?.webContents.toggleDevTools() },
      ],
    },
    {
      label: 'History',
      submenu: [
        item('Go Back', 'back'),
        item('Go Forward', 'forward'),
        sep(),
        item('View History', 'historyPage'),
        item('View Archive', 'archivePage'),
        item('View Downloads', 'downloadsPanel'),
      ],
    },
    {
      label: 'Tabs',
      submenu: [
        item('Pin / Unpin Tab', 'togglePin'),
        item('Add to Favorites', 'addFavorite'),
        item('Rename Current Item', 'renameCurrent'),
        item('Reset Tab to Original URL', 'resetToHome'),
        item('Reset All Tabs in This Space', 'resetSpaceTabs'),
        item('Clear Unpinned Tabs', 'clearToday'),
        item('Collapse / Expand Pinned Section', 'togglePinnedSection'),
        sep(),
        item('Next Tab', 'nextTab'),
        item('Previous Tab', 'prevTab'),
        sep(),
        item('Next Space', 'nextSpace'),
        item('Previous Space', 'prevSpace'),
        sep(),
        item('Put Other Tabs to Sleep', 'sleepOthers'),
        item('Mute All Tabs', 'muteAll'),
        item('Unmute All Tabs', 'unmuteAll'),
      ],
    },
    {
      label: 'Tools',
      submenu: [
        item('Boost This Site…', 'boostEditor'),
        item('Show Boosts', 'boostsPanel'),
        item('Show Extensions', 'extensionsPanel'),
        item('Show Link Routing', 'routingPanel'),
        sep(),
        item('Turn Shields On / Off', 'toggleShields'),
        item('Show Privacy & Security', 'privacyPanel'),
        ...(isMac ? [] : [sep(), item('Settings…', 'settings')]),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        item('Keyboard Shortcuts', 'shortcutsPanel'),
        ...(isMac ? [] : [checkForUpdatesItem]),
        { label: 'Copy Kite Info', click: () => copyText(`Kite ${app.getVersion()} · Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · ${process.platform} ${process.arch}`) },
        { label: 'Reveal Kite Data', click: () => shell.showItemInFolder(storage.file) },
        { label: 'Show Error Log', click: () => { const f = join(app.getPath('userData'), 'kite-errors.log'); if (existsSync(f)) shell.showItemInFolder(f); else void dialog.showMessageBox({ type: 'info', message: 'No errors have been logged.', detail: 'Kite writes crashes and unexpected problems to kite-errors.log in its data folder.' }); } },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** The update installers Kite is downloading for the person (by address): they aren't warned about as programs. */
const updateDownloads = new Map<string, UpdateInfo>();
/** The newest update a check found, so the UI's "Download Update" can be told apart from opening a web page. */
let knownUpdate: UpdateInfo | null = null;

/** Where the update stands; the window is told each time it changes. */
let updateStatus: UpdateStatus = { kind: 'none' };
function setUpdateStatus(status: UpdateStatus) {
  updateStatus = status;
  toMain('update-status', status);
}

/** A check found `update`: download it in the background when Kite can install it itself, and otherwise offer the installer. */
function offerUpdate(update: UpdateInfo) {
  if ((updateStatus.kind === 'downloading' || updateStatus.kind === 'ready') && updateStatus.update.version === update.version) return;
  if (!update.inPlace) return setUpdateStatus({ kind: 'available', update });
  setUpdateStatus({ kind: 'downloading', update });
  const current = () => updateStatus.kind !== 'none' && updateStatus.update.version === update.version;
  downloadInPlace(update).then(
    () => current() && setUpdateStatus({ kind: 'ready', update }),
    (e) => {
      debugLog(`update: installing in place failed, offering the installer: ${e instanceof Error ? e.message : String(e)}`);
      if (current()) setUpdateStatus({ kind: 'available', update });
    },
  );
}

/** Fetch the installer inside Kite (a page in a browser tab would only warn about it), then explain what to do. */
function downloadInstaller(update: UpdateInfo) {
  if (!update.downloadUrl) return void shell.openExternal(update.pageUrl).catch(() => undefined);
  updateDownloads.set(update.downloadUrl, update);
  downloads.downloadLink(ensureJar(PARTITION), update.downloadUrl);
}

async function updateDownloaded(update: UpdateInfo, path: string) {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const opts = {
    type: 'info' as const,
    message: `Kite ${update.version} is downloaded`,
    detail: updateSteps(),
    buttons: ['Show in Finder', 'Later'],
    defaultId: 0,
    cancelId: 1,
  };
  const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  if (res.response === 0 && path) shell.showItemInFolder(path);
}

/** What to do with the installer: the build isn't signed by Apple, so macOS checks it again each time. */
const updateSteps = () =>
  isMac
    ? 'Quit Kite, open the file, and drag Kite to Applications, choosing Replace. macOS will ask you to confirm it once more in System Settings → Privacy & Security.'
    : 'Quit Kite, then open the file to install the new version.';

/** Help → Check for Updates…: ask now and say what was found, whatever the daily setting is. */
async function checkForUpdatesFromMenu() {
  const item = Menu.getApplicationMenu()?.getMenuItemById('check-updates');
  if (item) {
    item.enabled = false;
    item.label = 'Checking for Updates…';
  }
  let found: Awaited<ReturnType<typeof checkForUpdate>>;
  try {
    found = await checkForUpdate();
  } finally {
    if (item) {
      item.enabled = true;
      item.label = 'Check for Updates…';
    }
  }
  if (found.error) return void dialog.showMessageBox({ type: 'warning', message: 'Couldn’t check for updates', detail: found.error });
  const update = found.value;
  knownUpdate = update ?? null;
  if (!update) return void dialog.showMessageBox({ type: 'info', message: 'Kite is up to date', detail: `You have Kite ${app.getVersion()}, the newest version.` });
  offerUpdate(update);
  if (updateStatus.kind === 'ready') {
    const res = await dialog.showMessageBox({
      type: 'info',
      message: `Kite ${update.version} is ready to install`,
      detail: 'Restart Kite to finish. Choose Later and it installs the next time you quit Kite.',
      buttons: ['Restart Now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (res.response === 0) restartToUpdate();
    return;
  }
  if (update.inPlace) {
    return void dialog.showMessageBox({
      type: 'info',
      message: `Kite ${update.version} is available`,
      detail: `You have ${app.getVersion()}. Kite is downloading it in the background. “Restart to Update” appears at the bottom of the sidebar when it’s ready.${update.notes ? `\n\n${update.notes}` : ''}`,
      buttons: ['OK'],
    });
  }
  const res = await dialog.showMessageBox({
    type: 'info',
    message: `Kite ${update.version} is available`,
    detail: `You have ${app.getVersion()}. After it downloads: ${updateSteps().replace(/^Quit/, 'quit')}${update.notes ? `\n\n${update.notes}` : ''}`,
    buttons: ['Download Update', 'Not Now'],
    defaultId: 0,
    cancelId: 1,
  });
  if (res.response === 0) downloadInstaller(update);
}

// ---- app lifecycle -------------------------------------------------------

const gotLock = process.env.KITE_TEST ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const file = argv.find((a) => isHtmlFile(a));
    const url = argv.find((a) => isWebUrl(a)) ?? (file ? pathToFileURL(file).href : undefined);
    if (url) handleExternalUrl(url);
    else ensureMainWindow().focus();
  });

  // macOS sends links from other apps here (when Kite is the default browser).
  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (!isWebUrl(url)) return;
    if (app.isReady()) handleExternalUrl(url);
    else pendingExternal.push(url);
  });

  // macOS: a saved .html page opened with Kite from Finder, or dropped on its Dock icon.
  app.on('open-file', (event, path) => {
    event.preventDefault();
    if (!isHtmlFile(path)) return;
    const url = pathToFileURL(path).href;
    if (app.isReady()) handleExternalUrl(url);
    else pendingExternal.push(url);
  });

  // HTTP sign-in (a router page, an intranet, a staging site). Without this Electron cancels every challenge.
  app.on('login', (e, wc, details, authInfo, callback) => {
    e.preventDefault();
    askToSignIn(wc, details, authInfo, callback);
  });

  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() === 'webview') {
      hardenWebview(contents);
      const wcId = contents.id;
      webPages.add(wcId);
      hints.keep(contents, () => void applyScheme(contents));
      extensionSettings?.applyToPage(contents);
      network.watchPage(contents);
      offerWaitOrReload(contents);
      contents.once('destroyed', () => {
        webPages.delete(wcId);
        pages.delete(wcId);
        network.forget(wcId);
      });
      // Remember when videos last played, so a video the system pauses as you
      // switch apps can still pop out (see MEDIA_TRACKER_SCRIPT).
      contents.on('media-started-playing', () => {
        for (const frame of contents.mainFrame.framesInSubtree) frame.executeJavaScript(MEDIA_TRACKER_SCRIPT).catch(() => undefined);
      });
    }
    contents.on('will-attach-webview', (_ev, prefs, params) => {
      // Web pages never get Node or Kite's preload, and always use Kite's own session.
      delete prefs.preload;
      prefs.nodeIntegration = false;
      prefs.contextIsolation = true;
      prefs.sandbox = true;
      prefs.webSecurity = true;
      prefs.allowRunningInsecureContent = false;
      // Only Kite's own page takes the window in and out of full screen for a page's video. Left to
      // each page, a second tab told to leave a video's full screen also took a full-screen window out.
      prefs.disableHtmlFullscreenWindowResize = true;
      // Pages may only use Kite's own cookie jars: the shared one, or an isolated Space's.
      params.partition = isKitePartition(params.partition) ? params.partition : PARTITION;
      ensureJar(params.partition);
      if (!/^(https?|about|file):/i.test(params.src || 'about:blank') && !extensions.isOwnPage(params.src)) params.src = 'about:blank';
    });
  });

  app.whenReady().then(() => {
    // Widevine, from castlabs' Electron, lets copy-protected video (Netflix, Prime Video, Spotify)
    // play. It installs or updates itself in the background, so launch never waits on the network;
    // a page opened before it is ready plays after a reload.
    components.whenReady().then(
      () => debugLog(`widevine: ${JSON.stringify(components.status())}`),
      (err: Error) => errorLog(`Widevine could not be installed: ${err.message}`),
    );
    // Look addresses up through macOS, like Safari, not Chromium's own DNS client and its
    // automatic DNS-over-HTTPS: those keep their own copy of the network's DNS settings,
    // which lagged after a VPN was turned off (sites failed with "not found" for a while).
    app.configureHostResolver({ enableBuiltInResolver: false, secureDnsMode: 'off' });
    storage = new Storage(app.getPath('userData'));
    try {
      storage.snapshot(); // a dated copy per day, kept for a week
    } catch (err) {
      // A full or read-only disk must not stop the window from opening.
      errorLog(`snapshot failed: ${(err as Error).message}`);
    }
    const savedState = storage.load();
    prefs = readPrefs((savedState as { settings?: unknown } | null)?.settings);
    removeOrphanJars(savedState);
    setupFeatures();
    ensureJar(PARTITION);
    network.prefsChanged();
    setupIpc();
    claude = setupClaude({ userData: app.getPath('userData'), fromKite, pages, pageWaiters, allWebContents, mainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null), sendToMain, env: process.env });
    claude.start();
    setupVault();
    buildAppMenu();
    // macOS: floating videos become panels, so they show over other apps (even full-screen ones).
    if (isMac) installVideoPanelHooks(debugLog);
    const argFile = process.argv.slice(1).find((a) => isHtmlFile(a));
    const argUrl = process.argv.find((a) => isWebUrl(a)) ?? (argFile ? pathToFileURL(argFile).href : undefined);
    if (argUrl) pendingExternal.push(argUrl);
    mainWindow = createMainWindow();
    app.on('activate', () => ensureMainWindow());
    // macOS only (other systems never send these; tests send them by hand).
    app.on('did-resign-active', () => {
      // A video the site popped out by itself (its own button) gets the same treatment.
      floatPipWindowsSoon(debugLog, 'app inactive');
      if (isMac) pipFrame.showSoon(); // also frames a video the site popped out itself
      void autoPipOnLeave('app inactive');
    });
    app.on('did-become-active', () => {
      pipLog('app active again');
      if (!isMac) return;
      // ⌘Tab or the Dock: macOS gives the keyboard back to whichever Kite window last had it. When
      // that is the floating video's controls (they float on every desktop), Kite's own window is
      // never brought forward: you stay on this desktop, and the video doesn't go back to its tab.
      // Only a click on the controls is meant to give them the keyboard.
      const frame = pipFrame.frameInfo().bounds;
      const at = screen.getCursorScreenPoint();
      const clickedControls = !!frame && mouseButtonDown(debugLog) && at.x >= frame.x && at.x < frame.x + frame.width && at.y >= frame.y && at.y < frame.y + frame.height;
      if (clickedControls) return;
      setTimeout(() => {
        const w = BrowserWindow.getFocusedWindow();
        // A quick click is over before macOS reports Kite active, so ask the controls whether they were just pressed.
        if (!w || !pipFrame.isFrameWindow(w) || pipFrame.justPressed()) return;
        const main = ensureMainWindow();
        if (main.isMinimized()) main.restore();
        main.show();
        main.focus();
        pipLog('app active again: the keyboard went to the video controls — Kite’s window brought forward instead');
      }, 50);
    });
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });
  // A copied password must not outlive Kite on the clipboard; wait (briefly) for that check, then quit.
  let quitConfirmed = false;
  app.on('before-quit', (e) => {
    // Quitting with downloads running throws their progress away: ask first, as Safari and Chrome do.
    const running = process.env.KITE_TEST || quitConfirmed ? 0 : (downloads?.activeCount() ?? 0);
    if (running) {
      e.preventDefault();
      const opts = {
        type: 'warning' as const,
        message: running === 1 ? 'A download is in progress. Quit Kite anyway?' : `${running} downloads are in progress. Quit Kite anyway?`,
        detail: 'Downloads that can be resumed carry on next time you open Kite. Others will have to start again.',
        buttons: ['Cancel', 'Quit'],
        defaultId: 0,
        cancelId: 0,
      };
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      const { response } = win ? { response: dialog.showMessageBoxSync(win, opts) } : { response: dialog.showMessageBoxSync(opts) };
      if (response === 1) {
        quitConfirmed = true;
        app.quit();
      }
      return;
    }
    const clearing = passwords?.clearCopiedPassword();
    if (!clearing) return;
    e.preventDefault();
    void Promise.race([clearing.catch(() => undefined), new Promise((r) => setTimeout(r, 500))]).then(() => app.quit());
  });
  app.on('will-quit', () => {
    void claude?.stop();
    globalShortcut.unregisterAll();
    cancelMacOwnerPrompt();
  });
  // A helper process (GPU, network, a page's renderer) died: note it; Chromium restarts most of them.
  app.on('child-process-gone', (_e, d) => errorLog(`${d.type} process gone: ${d.reason}${d.name ? ` (${d.name})` : ''} exit ${d.exitCode}`));
  app.on('render-process-gone', (_e, wc, d) => {
    if (d.reason !== 'clean-exit' && !wc.isDestroyed()) errorLog(`page process gone: ${d.reason} at ${wc.getURL().slice(0, 200)}`);
  });
  process.on('uncaughtException', (err) => errorLog(`uncaught: ${err?.stack ?? err}`));
  process.on('unhandledRejection', (err) => errorLog(`unhandled rejection: ${(err as Error)?.stack ?? String(err)}`));
}

/** Looks like a page request from this browser, so sites answer the way they do for a tab. */
function browserHeaders(kind: 'page' | 'image'): Record<string, string> {
  return {
    accept: kind === 'page' ? 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' : 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5',
    'accept-language': `${app.getLocale() || 'en-US'},en;q=0.8`,
    'user-agent': app.userAgentFallback,
  };
}

/** Fetches for the site-icon lookup, looking like this browser and through the app's own session. */
const iconFetch: IconFetch = (url, kind, signal) => net.fetch(url, { headers: browserHeaders(kind), signal, redirect: 'follow' });
