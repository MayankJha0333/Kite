// Chrome extension APIs that Electron leaves out, filled in so extensions don't crash.
//
// Many extensions touch an API at start-up (chrome.commands.onCommand.addListener, …). In
// Electron those namespaces are missing, the first touch throws, and the whole background
// script stops: the pop-up then waits for an answer that never comes. These stand-ins keep
// the shape of each API. Events accept listeners and never fire; calls answer with an empty
// result, by callback or promise, so the extension carries on. Alarms really fire, while the
// background is alive.
//
// This one function is run in each extension page and service worker before its own code, by
// itself (contextBridge.executeInMainWorld copies just this function), so it must not use
// anything from outside its own body.

export function installChromeShims(): string[] {
  const g = globalThis as unknown as { chrome?: Record<string, unknown>; browser?: Record<string, unknown> };
  const chrome = g.chrome;
  if (!chrome || typeof chrome !== 'object') return [];
  // Some extensions use `browser` first (Firefox's name), and Electron may give it as a separate object.
  const roots = [chrome];
  if (g.browser && typeof g.browser === 'object' && g.browser !== chrome) roots.push(g.browser);
  const added: string[] = [];

  type Listener = (...args: unknown[]) => unknown;
  const event = () => {
    const listeners = new Set<Listener>();
    return {
      addListener: (fn: Listener) => void listeners.add(fn),
      removeListener: (fn: Listener) => void listeners.delete(fn),
      hasListener: (fn: Listener) => listeners.has(fn),
      hasListeners: () => listeners.size > 0,
      fire: (...args: unknown[]) => listeners.forEach((fn) => fn(...args)),
    };
  };
  /** A call that answers `value()`, by callback when given one, else by promise. */
  const call = (value: (...args: unknown[]) => unknown = () => undefined) =>
    (...args: unknown[]) => {
      const cb = typeof args[args.length - 1] === 'function' ? (args.pop() as Listener) : null;
      const result = value(...args);
      if (cb) {
        queueMicrotask(() => cb(result));
        return undefined;
      }
      return Promise.resolve(result);
    };
  const fill = (name: string, api: Record<string, unknown>) => {
    for (const root of roots) {
      let ns = root[name] as Record<string, unknown> | undefined;
      if (!ns || typeof ns !== 'object') {
        ns = {};
        try {
          root[name] = ns;
        } catch {
          continue;
        }
      }
      for (const [key, value] of Object.entries(api)) {
        if (ns[key] !== undefined) continue;
        try {
          ns[key] = value;
          added.push(`${name}.${key}`);
        } catch {
          /* read-only: leave Electron's own */
        }
      }
    }
  };

  fill('commands', { onCommand: event(), getAll: call(() => []) });

  // Alarms: real timers, kept while the background is running.
  const alarms = new Map<string, { name: string; scheduledTime: number; periodInMinutes?: number; timer: ReturnType<typeof setTimeout> }>();
  const onAlarm = event();
  const clearAlarm = (name: string) => {
    const a = alarms.get(name);
    if (!a) return false;
    clearTimeout(a.timer);
    alarms.delete(name);
    return true;
  };
  const alarmInfo = (a: { name: string; scheduledTime: number; periodInMinutes?: number }) => ({ name: a.name, scheduledTime: a.scheduledTime, periodInMinutes: a.periodInMinutes });
  const schedule = (name: string, when: number, periodInMinutes?: number) => {
    clearAlarm(name);
    const delay = Math.max(0, when - Date.now());
    const timer = setTimeout(() => {
      const a = alarms.get(name);
      if (!a) return;
      onAlarm.fire(alarmInfo(a));
      if (periodInMinutes) schedule(name, Date.now() + periodInMinutes * 60_000, periodInMinutes);
      else alarms.delete(name);
    }, delay);
    alarms.set(name, { name, scheduledTime: when, periodInMinutes, timer });
  };
  fill('alarms', {
    onAlarm,
    create: call((nameOrInfo?: unknown, maybeInfo?: unknown) => {
      const name = typeof nameOrInfo === 'string' ? nameOrInfo : '';
      const info = ((typeof nameOrInfo === 'object' ? nameOrInfo : maybeInfo) ?? {}) as { when?: number; delayInMinutes?: number; periodInMinutes?: number };
      const period = typeof info.periodInMinutes === 'number' && info.periodInMinutes > 0 ? info.periodInMinutes : undefined;
      const when = typeof info.when === 'number' ? info.when : Date.now() + (typeof info.delayInMinutes === 'number' ? info.delayInMinutes : (period ?? 0)) * 60_000;
      schedule(name, when, period);
    }),
    get: call((name?: unknown) => {
      const a = alarms.get(typeof name === 'string' ? name : '');
      return a ? alarmInfo(a) : undefined;
    }),
    getAll: call(() => [...alarms.values()].map(alarmInfo)),
    clear: call((name?: unknown) => clearAlarm(typeof name === 'string' ? name : '')),
    clearAll: call(() => {
      const had = alarms.size > 0;
      for (const name of [...alarms.keys()]) clearAlarm(name);
      return had;
    }),
  });

  const menus = { create: (..._a: unknown[]) => Math.random().toString(36).slice(2), update: call(), remove: call(), removeAll: call(), onClicked: event(), onShown: event(), onHidden: event() };
  fill('contextMenus', menus);

  fill('webNavigation', {
    onBeforeNavigate: event(),
    onCommitted: event(),
    onDOMContentLoaded: event(),
    onCompleted: event(),
    onErrorOccurred: event(),
    onCreatedNavigationTarget: event(),
    onReferenceFragmentUpdated: event(),
    onHistoryStateUpdated: event(),
    onTabReplaced: event(),
    getFrame: call(() => null),
    getAllFrames: call(() => []),
  });

  // A pop-up isn't a tab, so Chrome answers it with nothing here too.
  fill('tabs', { getCurrent: call(() => undefined), onActivated: event(), onHighlighted: event(), onReplaced: event(), onZoomChange: event() });

  fill('extension', { isAllowedFileSchemeAccess: call(() => false), isAllowedIncognitoAccess: call(() => false), inIncognitoContext: false });

  fill('notifications', {
    create: call((idOrOptions?: unknown) => (typeof idOrOptions === 'string' ? idOrOptions : Math.random().toString(36).slice(2))),
    update: call(() => false),
    clear: call(() => false),
    getAll: call(() => ({})),
    getPermissionLevel: call(() => 'denied'),
    onClicked: event(),
    onButtonClicked: event(),
    onClosed: event(),
    onShowSettings: event(),
    onPermissionLevelChanged: event(),
  });

  // Toolbar button details Kite doesn't draw (badges, titles, per-tab icons).
  const button = {
    setBadgeText: call(),
    getBadgeText: call(() => ''),
    setBadgeBackgroundColor: call(),
    getBadgeBackgroundColor: call(() => [0, 0, 0, 0]),
    setBadgeTextColor: call(),
    setTitle: call(),
    getTitle: call(() => ''),
    setIcon: call(),
    setPopup: call(),
    getPopup: call(() => ''),
    enable: call(),
    disable: call(),
    isEnabled: call(() => true),
    getUserSettings: call(() => ({ isOnToolbar: true })),
    openPopup: call(),
    onClicked: event(),
  };
  const manifest = (chrome.runtime as { getManifest?: () => Record<string, unknown> } | undefined)?.getManifest?.();
  if (manifest?.action) fill('action', button);
  if (manifest?.browser_action) fill('browserAction', button);

  fill('idle', { queryState: call(() => 'active'), setDetectionInterval: () => undefined, onStateChanged: event() });
  fill('offscreen', {
    createDocument: (..._a: unknown[]) => Promise.reject(new Error('Offscreen documents are not available in Kite.')),
    closeDocument: call(),
    hasDocument: call(() => false),
  });
  fill('declarativeNetRequest', {
    updateDynamicRules: call(),
    updateSessionRules: call(),
    updateEnabledRulesets: call(),
    updateStaticRules: call(),
    getDynamicRules: call(() => []),
    getSessionRules: call(() => []),
    getEnabledRulesets: call(() => []),
    getAvailableStaticRuleCount: call(() => 0),
    getMatchedRules: call(() => ({ rulesMatchedInfo: [] })),
    isRegexSupported: call(() => ({ isSupported: true })),
    setExtensionActionOptions: call(),
    testMatchOutcome: call(() => ({ matchedRules: [] })),
    onRuleMatchedDebug: event(),
  });
  fill('sidePanel', { setOptions: call(), getOptions: call(() => ({})), setPanelBehavior: call(), getPanelBehavior: call(() => ({})), open: call() });
  fill('tabGroups', { query: call(() => []), get: call(() => undefined), update: call(), move: call(), onCreated: event(), onUpdated: event(), onRemoved: event(), onMoved: event() });

  return added;
}

/**
 * In Electron no tab counts as "active" once an extension's pop-up has the focus, so a pop-up asking
 * "which tab am I for?" gets nothing ("not a website"). Kite knows the tab you were on: when a query
 * for the active tab comes back empty, that tab is the answer. Self-contained, like the shims above.
 */
export function answerActiveTab(tabId: number | null): void {
  const g = globalThis as unknown as { chrome?: { tabs?: Record<string, unknown> }; __kiteActiveTab?: () => Promise<number> };
  const tabs = g.chrome?.tabs;
  if (!tabs || typeof tabs.query !== 'function' || typeof tabs.get !== 'function') return;
  // An extension's pages know their tab; its background asks Kite, or else asks an open page of its
  // own (a pop-up that just opened) over a channel only the extension's own pages and worker share.
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('kite-active-tab') : null;
  if (tabId !== null && channel) channel.addEventListener('message', (e) => e.data === 'which' && channel.postMessage({ tab: tabId }));
  const fromPage = () =>
    new Promise<number>((resolve) => {
      if (!channel) return resolve(0);
      const done = (id: number) => {
        clearTimeout(timer);
        channel.removeEventListener('message', listen);
        resolve(id);
      };
      const listen = (e: MessageEvent) => {
        const id = (e.data as { tab?: unknown } | null)?.tab;
        if (typeof id === 'number') done(id);
      };
      const timer = setTimeout(() => done(0), 400);
      channel.addEventListener('message', listen);
      channel.postMessage('which');
    });
  const current = async () => tabId ?? ((await g.__kiteActiveTab?.().catch(() => 0)) || (await fromPage()));
  const query = (tabs.query as (q: unknown) => Promise<unknown[]>).bind(tabs);
  const get = (tabs.get as (id: number) => Promise<Record<string, unknown>>).bind(tabs);
  tabs.query = (info?: Record<string, unknown>, cb?: (tabs: unknown[]) => void) => {
    const asksActive = !!info && (info.active === true || info.highlighted === true || info.lastFocusedWindow === true || info.currentWindow === true);
    const answer = query(info ?? {}).then(async (found) => {
      if (found.length || !asksActive) return found;
      try {
        const id = await current();
        if (!id) return found;
        const tab = await get(id);
        return tab ? [{ ...tab, active: true, highlighted: true, selected: true }] : found;
      } catch {
        return found;
      }
    });
    if (typeof cb === 'function') {
      void answer.then(cb);
      return undefined;
    }
    return answer;
  };
}
