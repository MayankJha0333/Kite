// The extension engine: the Chrome APIs Electron leaves out, implemented for Kite.
//
// electron-chrome-extensions (one instance per cookie jar) provides tabs, windows, cookies,
// contextMenus, the toolbar action (badge, title, icon, onClicked), notifications, permissions and
// webNavigation. This file connects it to Kite's tabs and windows, and adds what it lacks:
// side panels, identity.launchWebAuthFlow and runtime.onInstalled (offscreen documents are Electron's own). An
// extension's page or worker reaches those through `__kiteExt` (see extensionPreload.ts).

import { BrowserWindow, Notification, type ContextMenuParams, type MenuItem, type Session, type WebContents } from 'electron';
import { ElectronChromeExtensions } from 'electron-chrome-extensions';
import type { ExtensionAction, ExtensionClick } from '../shared/ipc';
import type { LoadReason } from './extensions';
import { obj, type ApiCall, type Apis, type CallContext, type Emit } from './extensionApis/types';
import { ACTION_COMMANDS } from '../shared/extensionCommands';

/** The parts of electron-chrome-extensions that Kite reaches into (version 4.10, pinned). */
interface ActionRecord {
  title?: string;
  popup?: string;
  text?: string;
  color?: unknown;
  icon?: unknown;
  iconModified?: number;
  tabs: Record<number, Partial<Omit<ActionRecord, 'tabs'>>>;
}
interface Internals {
  api: {
    browserAction: {
      actionMap: Map<string, ActionRecord>;
      observers: Set<{ isDestroyed(): boolean; send(channel: string): void }>;
      activateClick: (details: { extensionId: string }) => void;
      getPopupUrl(extensionId: string, tabId: number): string | undefined;
      handleCRXRequest(request: Request): Response;
    };
    tabs: { getTabDetails(wc: WebContents): Record<string, unknown> };
    contextMenus: { menus: Map<string, Map<string | number, Record<string, unknown>>> };
  };
  ctx: {
    router: {
      sendEvent(extensionId: string, event: string, ...args: unknown[]): void;
    };
    store: { tabDetailsCache: Map<number, unknown>; tabs: Set<WebContents>; lastFocusedWindowId?: number; addWindow(win: BrowserWindow): void };
  };
}

export interface EngineDeps {
  quiet(): boolean;
  /** The Kite window and tab a page belongs to. */
  pageOf(wcId: number): { host: WebContents } | undefined;
  /** The page on screen (a webContents id), or 0. */
  activePage(): number;
  /** Opens a tab in Kite and answers with its page once it has one. */
  openTab(url: string, active: boolean): Promise<WebContents>;
  closePage(wc: WebContents): void;
  focusPage(wc: WebContents): void;
  createWindow(url: string | undefined): BrowserWindow | null;
  mainWindow(): BrowserWindow | null;
  /** Kite's id for an extension, from its engine id. */
  kiteId(engineId: string): string | undefined;
  /** Shows the pop-up of an extension as a bubble under its icon; true while it shows. */
  showPopup(kiteId: string, url: string, engineId: string, anchor: { x: number; y: number; w: number; h: number }): boolean;
  /** An extension asked for its pop-up (chrome.action.openPopup). */
  popupRequested(kiteId: string): void;
  /** The cookie jar the main window uses. */
  defaultSession(): Session;
  /** Answers chrome.declarativeNetRequest.<method> for an extension (see dnr.ts). */
  dnr(extensionId: string, method: string, args: unknown[]): Promise<unknown>;
  push(channel: string, payload: unknown): void;
  log(msg: string): void;
}

interface PanelOptions {
  path?: string;
  enabled?: boolean;
  tabs: Map<number, { path?: string; enabled?: boolean }>;
  openOnClick: boolean;
}

const id = (v: unknown) => (typeof v === 'string' ? v : '');

export function createExtensionEngine(deps: EngineDeps) {
  const engines = new Map<Session, ElectronChromeExtensions>();
  const panels = new Map<string, PanelOptions>();
  /** Why each extension was loaded, until its worker has asked once. */
  const reasons = new Map<string, LoadReason>();
  const reasonWaiters = new Map<string, ((r: LoadReason | null) => void)[]>();
  const jarNumbers = new WeakMap<Session, number>();
  let jars = 0;
  const key = (ses: Session, eid: string) => {
    if (!jarNumbers.has(ses)) jarNumbers.set(ses, jars++);
    return `${jarNumbers.get(ses)}:${eid}`;
  };

  // Tests run in the background: a notification must not appear (or take the focus).
  if (deps.quiet()) Notification.prototype.show = function show(this: Electron.Notification) {};

  const internals = (ses: Session) => engines.get(ses) as unknown as Internals | undefined;
  const manifestOf = (ses: Session, eid: string) => (ses.extensions.getExtension(eid)?.manifest ?? {}) as Record<string, unknown> & { permissions?: string[]; optional_permissions?: string[]; side_panel?: { default_path?: string } };
  const allowed = (ses: Session, eid: string, permission: string) => {
    const m = manifestOf(ses, eid);
    return [m.permissions, m.optional_permissions].some((list) => Array.isArray(list) && list.includes(permission));
  };

  // ---- cookie jars -------------------------------------------------------------

  /** Starts the engine in a cookie jar. Run before Kite registers its own preloads, so the engine's come first. */
  function attach(ses: Session) {
    if (engines.has(ses)) return;
    const ext = new ElectronChromeExtensions({
      session: ses,
      createTab: async (details) => {
        const url = details.url;
        if (!url) throw new Error('Kite opens a tab only for an address: give chrome.tabs.create a url.');
        const wc = await deps.openTab(url, details.active !== false);
        return [wc, BrowserWindow.fromWebContents(deps.pageOf(wc.id)?.host ?? wc) ?? BrowserWindow.getAllWindows()[0]];
      },
      selectTab: (wc) => {
        // Kite's own tab changes (told to the engine by addPage and syncActive) must not select anything:
        // only an extension asking for a tab (chrome.tabs.update, chrome.tabs.create) moves the one on screen.
        if (!telling && wc.id !== deps.activePage()) deps.focusPage(wc);
      },
      removeTab: (wc) => deps.closePage(wc),
      createWindow: async (details) => {
        const url = Array.isArray(details.url) ? details.url[0] : details.url;
        const win = deps.createWindow(url);
        if (!win) throw new Error('Kite could not open another window right now.');
        return win;
      },
      removeWindow: (win) => win.close(),
      assignTabDetails: (details, wc) => tabDetailsHook(details as unknown as Record<string, unknown>, wc),
    });
    engines.set(ses, ext);
    keepWindow();
    const ba = (ext as unknown as Internals).api.browserAction;
    // The toolbar: told whenever an extension changes its button, and a pop-up asked for by the
    // extension is shown by Kite's own bubble, not the library's.
    ba.observers.add({ isDestroyed: () => false, send: () => queueActions() });
    ba.activateClick = (d) => {
      const kite = deps.kiteId(d.extensionId);
      if (kite) deps.popupRequested(kite);
    };
    ses.extensions.on('extension-loaded', queueActions);
    ses.extensions.on('extension-unloaded', queueActions);
  }

  // ---- tabs and windows --------------------------------------------------------

  let tabDetailsHook: (details: Record<string, unknown>, wc: WebContents) => void = () => undefined;
  const tabDetails = (wc: WebContents) => internals(wc.session)?.api.tabs.getTabDetails(wc);
  const tabStore = (ses: Session) => internals(ses)?.ctx.store;
  const tabChanged = (wc: WebContents) => wc.emit('tab-updated');

  const engineOf = (wc: WebContents) => engines.get(wc.session);
  /** True while Kite tells the engine about its own tabs (see selectTab above). */
  let telling = false;
  const tell = (fn: () => void) => {
    telling = true;
    try {
      fn();
    } finally {
      telling = false;
    }
  };

  function addPage(wc: WebContents) {
    const host = deps.pageOf(wc.id)?.host;
    const win = host && BrowserWindow.fromWebContents(host);
    const ext = engineOf(wc);
    if (!ext || !win || wc.isDestroyed()) return;
    tell(() => ext.addTab(wc, win));
    syncActive();
  }
  function removePage(wc: WebContents) {
    if (wc.isDestroyed()) return;
    engineOf(wc)?.removeTab(wc);
    keepWindow();
  }
  /**
   * Kite's window is a window to extensions even with no page awake in it (only the start page, or
   * every tab asleep), as Chrome's is: the engine knows a window only through its tabs, and forgets
   * it with the last one.
   */
  function keepWindow() {
    const win = deps.mainWindow();
    if (win && !win.isDestroyed()) for (const ses of engines.keys()) internals(ses)?.ctx.store.addWindow(win);
  }
  /** Tells the extensions which page is on screen. */
  function syncActive() {
    keepWindow();
    const wc = deps.activePage() ? webContentsById(deps.activePage()) : null;
    if (wc && !wc.isDestroyed()) tell(() => engineOf(wc)?.selectTab(wc));
    queueActions();
  }
  let webContentsById: (id: number) => WebContents | null = () => null;

  function contextItems(wc: WebContents, params: ContextMenuParams): MenuItem[] {
    return engineOf(wc)?.getContextMenuItems(wc, params) ?? [];
  }

  // ---- the toolbar -------------------------------------------------------------

  const cssColor = (c: unknown, fallback: string) => {
    if (typeof c === 'string' && c) return c;
    if (Array.isArray(c) && c.length >= 3) return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${typeof c[3] === 'number' ? c[3] / 255 : 1})`;
    return fallback;
  };
  const colorArray = (c: unknown): number[] => {
    if (Array.isArray(c) && c.length >= 3) return [c[0], c[1], c[2], c[3] ?? 255].map(Number);
    const hex = typeof c === 'string' ? /^#([0-9a-f]{6})$/i.exec(c)?.[1] : undefined;
    return hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(255) : [255, 255, 255, 255];
  };
  const icons = new Map<string, string>();
  async function iconOf(ses: Session, eid: string, record: ActionRecord, tabId: number | null): Promise<string | undefined> {
    const own = tabId !== null ? record.tabs[tabId] : undefined;
    const modified = own?.iconModified ?? record.iconModified;
    if (!modified) return undefined; // not changed by the extension: its manifest icon is already known
    const cacheKey = `${eid}:${tabId}:${modified}`;
    const known = icons.get(cacheKey);
    if (known) return known;
    try {
      const res = internals(ses)!.api.browserAction.handleCRXRequest(new Request(`crx://extension-icon/${eid}/32/1?tabId=${tabId ?? ''}`));
      if (!res.ok) return undefined;
      const data = `data:image/png;base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
      if (icons.size > 200) icons.clear();
      icons.set(cacheKey, data);
      return data;
    } catch {
      return undefined;
    }
  }

  function panelUrl(ses: Session, eid: string, tabId: number | null): string | null {
    const opts = panels.get(eid);
    const own = tabId !== null ? opts?.tabs.get(tabId) : undefined;
    const path = own?.path ?? opts?.path ?? manifestOf(ses, eid).side_panel?.default_path;
    const enabled = own?.enabled ?? opts?.enabled ?? true;
    return enabled && path ? `chrome-extension://${eid}/${path.replace(/^\/+/, '')}` : null;
  }

  const buttons = new Map<string, { on: boolean; onIn: Map<number, boolean>; ink?: unknown; inkIn: Map<number, unknown> }>();
  const buttonOf = (eid: string) => {
    let b = buttons.get(eid);
    if (!b) buttons.set(eid, (b = { on: true, onIn: new Map(), inkIn: new Map() }));
    return b;
  };
  const isOn = (eid: string, tabId: number | null) => {
    const b = buttons.get(eid);
    return !b ? true : ((tabId !== null ? b.onIn.get(tabId) : undefined) ?? b.on);
  };
  const inkOf = (eid: string, tabId: number | null) => {
    const b = buttons.get(eid);
    return (tabId !== null ? b?.inkIn.get(tabId) : undefined) ?? b?.ink;
  };
  function turn(eid: string, tabId: unknown, on: boolean) {
    const b = buttonOf(eid);
    if (typeof tabId === 'number') b.onIn.set(tabId, on);
    else (b.on = on), b.onIn.clear();
    queueActions();
  }

  async function computeActions(): Promise<ExtensionAction[]> {
    const active = deps.activePage() ? webContentsById(deps.activePage()) : null;
    const ses = active && !active.isDestroyed() ? active.session : deps.defaultSession();
    const tabId = active && !active.isDestroyed() ? active.id : null;
    const inner = internals(ses);
    if (!inner) return [];
    const out: ExtensionAction[] = [];
    for (const ext of ses.extensions.getAllExtensions()) {
      const kite = deps.kiteId(ext.id);
      if (!kite) continue;
      const m = manifestOf(ses, ext.id);
      const record = inner.api.browserAction.actionMap.get(ext.id);
      const hasAction = !!(m.action || m.browser_action) && !!record;
      const own = (tabId !== null && record?.tabs[tabId]) || {};
      const popup = hasAction && tabId !== null ? !!inner.api.browserAction.getPopupUrl(ext.id, tabId) : false;
      out.push({
        extensionId: kite,
        tabId,
        title: own.title ?? record?.title ?? ext.name,
        badgeText: own.text ?? record?.text ?? '',
        badgeColor: cssColor(own.color ?? record?.color, '#5f6368'),
        ...(inkOf(ext.id, tabId) !== undefined ? { badgeTextColor: cssColor(inkOf(ext.id, tabId), '') } : {}),
        enabled: isOn(ext.id, tabId),
        icon: record ? await iconOf(ses, ext.id, record, tabId) : undefined,
        hasAction,
        popup,
        sidePanel: panelUrl(ses, ext.id, tabId),
      });
    }
    return out;
  }

  let latest: ExtensionAction[] = [];
  let queued = false;
  function queueActions() {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      void computeActions().then(
        (list) => {
          if (JSON.stringify(list) === JSON.stringify(latest)) return;
          latest = list;
          deps.push('ext-actions', list);
        },
        (err) => deps.log(`extensions: toolbar state failed: ${(err as Error).message}`),
      );
    }, 16);
  }

  /** A click on an extension's toolbar button, for the tab on screen. */
  async function click(kiteId: string, engineId: string, anchor: { x: number; y: number; w: number; h: number }): Promise<ExtensionClick> {
    const active = deps.activePage() ? webContentsById(deps.activePage()) : null;
    if (!active || active.isDestroyed()) return 'none';
    const ses = active.session;
    const inner = internals(ses);
    if (!inner || !isOn(engineId, active.id)) return 'none';
    const popup = inner.api.browserAction.getPopupUrl(engineId, active.id);
    if (popup) {
      deps.showPopup(kiteId, popup, engineId, anchor);
      return 'popup';
    }
    const url = panelUrl(ses, engineId, active.id);
    if (url && panels.get(engineId)?.openOnClick) {
      deps.push('ext-side-panel', { extensionId: kiteId, url });
      return 'side-panel';
    }
    if (inner.api.browserAction.actionMap.has(engineId)) {
      inner.ctx.router.sendEvent(engineId, 'browserAction.onClicked', inner.ctx.store.tabDetailsCache.get(active.id) ?? { id: active.id, url: active.getURL(), active: true });
      return 'clicked';
    }
    return 'none';
  }

  function runCommand(kiteId: string, engineId: string, name: string) {
    const active = deps.activePage() ? webContentsById(deps.activePage()) : null;
    const page = active && !active.isDestroyed() ? active : null;
    const ses = page?.session ?? deps.defaultSession();
    const inner = internals(ses);
    if (!inner || !ses.extensions.getExtension(engineId)) return;
    const tab = page ? (inner.ctx.store.tabDetailsCache.get(page.id) ?? { id: page.id, url: page.getURL(), active: true }) : undefined;
    if (!ACTION_COMMANDS.includes(name)) return inner.ctx.router.sendEvent(engineId, 'commands.onCommand', name, tab);
    if (!isOn(engineId, page?.id ?? null)) return;
    if (page && inner.api.browserAction.getPopupUrl(engineId, page.id)) return deps.popupRequested(kiteId);
    const panel = panelUrl(ses, engineId, page?.id ?? null);
    if (panel && panels.get(engineId)?.openOnClick) return deps.push('ext-side-panel', { extensionId: kiteId, url: panel });
    if (tab && inner.api.browserAction.actionMap.has(engineId)) inner.ctx.router.sendEvent(engineId, 'browserAction.onClicked', tab);
  }

  /** The address of an extension's pop-up for the tab on screen, including one set with chrome.action.setPopup. */
  function popupUrl(engineId: string): string | null {
    const active = deps.activePage() ? webContentsById(deps.activePage()) : null;
    const ses = active && !active.isDestroyed() ? active.session : deps.defaultSession();
    return internals(ses)?.api.browserAction.getPopupUrl(engineId, active && !active.isDestroyed() ? active.id : -1) ?? null;
  }

  // ---- why an extension was loaded (runtime.onInstalled) -----------------------

  function loaded(ses: Session, eid: string, why: LoadReason) {
    const k = key(ses, eid);
    const waiting = reasonWaiters.get(k);
    reasonWaiters.delete(k);
    if (waiting?.length) waiting.forEach((w) => w(why));
    else reasons.set(k, why);
  }
  function unloaded(ses: Session, eid: string) {
    reasons.delete(key(ses, eid));
    panels.delete(eid);
  }
  /** Answers a worker once, after its extension has loaded (Chrome fires onInstalled once per load). */
  function takeLoadReason(ses: Session, eid: string): Promise<LoadReason | null> {
    const k = key(ses, eid);
    const now = reasons.get(k);
    if (now) {
      reasons.delete(k);
      return Promise.resolve(now);
    }
    return new Promise((resolve) => {
      const wait = (r: LoadReason | null) => resolve(r);
      reasonWaiters.set(k, [...(reasonWaiters.get(k) ?? []), wait]);
      setTimeout(() => {
        const rest = (reasonWaiters.get(k) ?? []).filter((w) => w !== wait);
        if (rest.length) reasonWaiters.set(k, rest);
        else reasonWaiters.delete(k);
        resolve(null);
      }, 5000).unref();
    });
  }

  // ---- sign-in windows (identity.launchWebAuthFlow) ----------------------------

  function launchWebAuthFlow(ses: Session, eid: string, options: { url?: unknown; interactive?: unknown }): Promise<string> {
    if (!allowed(ses, eid, 'identity')) return Promise.reject(new Error("The 'identity' permission is required."));
    const start = id(options.url);
    if (!/^https:\/\//i.test(start)) return Promise.reject(new Error('Authorization page could not be loaded.'));
    const prefix = `https://${eid}.chromiumapp.org/`;
    const interactive = options.interactive === true;
    return new Promise((resolve, reject) => {
      const win = new BrowserWindow({
        width: 520,
        height: 700,
        show: false,
        autoHideMenuBar: true,
        title: 'Sign in',
        webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!win.isDestroyed()) win.destroy();
        fn();
      };
      const redirected = (e: { preventDefault(): void }, to: string) => {
        if (!to.startsWith(prefix)) return;
        e.preventDefault();
        finish(() => resolve(to));
      };
      win.webContents.on('will-redirect', (e, to) => redirected(e, to));
      win.webContents.on('will-navigate', (e, to) => redirected(e, to));
      win.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith(prefix)) finish(() => resolve(url));
        return { action: 'deny' };
      });
      win.on('closed', () => finish(() => reject(new Error('The user did not approve access.'))));
      win.webContents.on('did-fail-load', (_e, _code, _desc, url, isMain) => {
        if (isMain && url.startsWith(prefix)) finish(() => resolve(url));
      });
      // Without user interaction the page must send the user back by itself, quickly.
      const timer = setTimeout(() => finish(() => reject(new Error(interactive ? 'The sign-in window was left open too long.' : 'User interaction required.'))), interactive ? 10 * 60_000 : 8000);
      win.once('ready-to-show', () => {
        if (!interactive) return;
        if (deps.quiet()) win.showInactive();
        else win.show();
      });
      void win.loadURL(start).catch(() => undefined);
    });
  }

  // ---- calls from an extension's page or worker --------------------------------

  const registry: Apis = {
    ...Object.fromEntries(
      ['setOptions', 'getOptions', 'setPanelBehavior', 'getPanelBehavior', 'open'].map((call) => [`sidePanel.${call}`, { permission: ['sidePanel'], run: ({ ses, eid, args }: ApiCall) => sidePanel(ses, eid, call, obj(args[0])) }]),
    ),
    'identity.launchWebAuthFlow': { run: ({ ses, eid, args }) => launchWebAuthFlow(ses, eid, obj(args[0])) },
    'identity.getAuthToken': {
      permission: ['identity'],
      run: () => {
        throw new Error('OAuth2 request failed: this browser is not signed in to a Google account. Use chrome.identity.launchWebAuthFlow instead.');
      },
    },
    'action.enable': { run: ({ eid, args }) => turn(eid, args[0], true) },
    'action.disable': { run: ({ eid, args }) => turn(eid, args[0], false) },
    'action.isEnabled': { run: ({ eid, args }) => isOn(eid, typeof args[0] === 'number' ? args[0] : null) },
    'action.setBadgeTextColor': {
      run: ({ eid, args }) => {
        const o = obj(args[0]);
        const b = buttonOf(eid);
        if (typeof o.tabId === 'number') b.inkIn.set(o.tabId, o.color);
        else b.ink = o.color;
        queueActions();
      },
    },
    'action.getBadgeTextColor': { run: ({ eid, args }) => colorArray(inkOf(eid, typeof obj(args[0]).tabId === 'number' ? (obj(args[0]).tabId as number) : null)) },
    'contextMenus.update': {
      permission: ['contextMenus'],
      run: ({ ses, eid, args }) => {
        const item = internals(ses)?.api.contextMenus.menus.get(eid)?.get(args[0] as string | number);
        if (!item) throw new Error(`Cannot find menu item with id ${String(args[0])}`);
        const { id: _id, ...changes } = obj(args[1]);
        Object.assign(item, changes);
      },
    },
    'runtime.takeLoadReason': {
      run: async ({ ses, eid }) => {
        const why = await takeLoadReason(ses, eid);
        return why ? { reason: why.reason, ...(why.previousVersion ? { previousVersion: why.previousVersion } : {}) } : null;
      },
    },
  };
  for (const method of ['updateDynamicRules', 'updateSessionRules', 'updateEnabledRulesets', 'updateStaticRules', 'getDynamicRules', 'getSessionRules', 'getEnabledRulesets', 'getDisabledRuleIds', 'getAvailableStaticRuleCount', 'getMatchedRules', 'isRegexSupported', 'setExtensionActionOptions', 'testMatchOutcome'])
    registry[`declarativeNetRequest.${method}`] = { permission: ['declarativeNetRequest', 'declarativeNetRequestWithHostAccess'], run: ({ eid, args }) => deps.dnr(eid, method, args) };

  function register(apis: Apis) {
    Object.assign(registry, apis);
  }

  async function callApi(ses: Session, eid: string, name: string, args: unknown[], from: CallContext = {}): Promise<unknown> {
    const api = Object.hasOwn(registry, name) ? registry[name] : undefined;
    if (!api) throw new Error(`Kite has no ${name}.`);
    if (api.permission && !api.permission.some((p) => allowed(ses, eid, p))) throw new Error(`The '${api.permission[0]}' permission is required.`);
    return api.run({ ses, eid, args, from });
  }

  const emit: Emit = (name, args, eid) => {
    for (const ses of engines.keys()) {
      if (eid && !ses.extensions.getExtension(eid)) continue;
      internals(ses)?.ctx.router.sendEvent(eid ?? '', name, ...args);
    }
  };

  function sidePanel(ses: Session, eid: string, call: string, arg: Record<string, unknown>) {
    let opts = panels.get(eid);
    if (!opts) panels.set(eid, (opts = { tabs: new Map(), openOnClick: false }));
    const tabId = typeof arg.tabId === 'number' ? arg.tabId : null;
    switch (call) {
      case 'setOptions': {
        const next: { path?: string; enabled?: boolean } = {};
        if (typeof arg.path === 'string') next.path = arg.path;
        if (typeof arg.enabled === 'boolean') next.enabled = arg.enabled;
        if (tabId !== null) opts.tabs.set(tabId, { ...opts.tabs.get(tabId), ...next });
        else Object.assign(opts, next);
        queueActions();
        return undefined;
      }
      case 'getOptions': {
        const own = tabId !== null ? opts.tabs.get(tabId) : undefined;
        const path = own?.path ?? opts.path ?? manifestOf(ses, eid).side_panel?.default_path;
        return { ...(path ? { path } : {}), enabled: own?.enabled ?? opts.enabled ?? !!path };
      }
      case 'setPanelBehavior':
        if (typeof arg.openPanelOnActionClick === 'boolean') opts.openOnClick = arg.openPanelOnActionClick;
        return undefined;
      case 'getPanelBehavior':
        return { openPanelOnActionClick: opts.openOnClick };
      default: {
        const wcId = tabId ?? deps.activePage();
        const url = panelUrl(ses, eid, wcId || null);
        const kite = deps.kiteId(eid);
        if (!url || !kite) throw new Error('This extension has no side panel to open.');
        deps.push('ext-side-panel', { extensionId: kite, url });
        return undefined;
      }
    }
  }

  return {
    attach,
    addPage,
    removePage,
    syncActive,
    contextItems,
    click,
    runCommand,
    popupUrl,
    actions: () => latest,
    refreshActions: computeActions,
    loaded,
    unloaded,
    callApi,
    tabDetails,
    tabStore,
    tabChanged,
    setTabDetails: (fn: typeof tabDetailsHook) => void (tabDetailsHook = fn),
    register,
    emit,
    /** Needed once, so the engine can find a page by id. */
    setLookup(fn: (id: number) => WebContents | null) {
      webContentsById = fn;
    },
    /** Tests: the library instance of a jar. */
    instanceOf: (ses: Session) => engines.get(ses),
  };
}

export type ExtensionEngine = ReturnType<typeof createExtensionEngine>;
