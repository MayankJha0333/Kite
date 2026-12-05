// Chrome extension APIs that Electron and electron-chrome-extensions leave out.
//
// The engine (main/extensionEngine.ts) implements tabs, windows, cookies, contextMenus, action,
// notifications and more. What is left here is only what is still missing in an extension's page or
// worker, so the first touch does not throw and stop the whole background script. Real parts: alarms
// (timers, while the background is alive), side panels and identity (their calls
// go to Kite through `__kiteExt`), and `runtime.onInstalled` (Electron never fires it). Everything else
// is a stand-in: events accept listeners and never fire; calls answer with an empty result, by
// callback or promise, so the extension carries on.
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
  /** A call that always fails with `message`, by callback (lastError) or promise. */
  const remoteFail =
    (message: string) =>
    (...args: unknown[]) => {
      const cb = typeof args[args.length - 1] === 'function' ? (args.pop() as Listener) : null;
      if (!cb) return Promise.reject(new Error(message));
      queueMicrotask(() => {
        const rt = chrome.runtime as Record<string, unknown> | undefined;
        try {
          if (rt) Object.defineProperty(rt, 'lastError', { configurable: true, get: () => ({ message }) });
          cb();
        } finally {
          if (rt) delete rt.lastError;
        }
      });
      return undefined;
    };
  const fill = (name: string, api: Record<string, unknown>) => {
    for (const root of roots) {
      let ns = root[name] as Record<string, unknown> | undefined;
      if (!ns || typeof ns !== 'object') {
        ns = {};
        try {
          root[name] = ns;
        } catch {
          /* a getter with no setter: try defining it below */
        }
        if (root[name] !== ns) {
          // An API Chrome would offer but Electron leaves undefined can be a read-only property: replace it.
          try {
            Object.defineProperty(root, name, { value: ns, configurable: true, writable: true, enumerable: true });
          } catch {
            continue;
          }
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

  // The rest of contextMenus (create, remove, removeAll and onClicked are the engine's).
  fill('contextMenus', { update: call(), onShown: event(), onHidden: event() });

  // webNavigation's other events are the engine's.
  fill('webNavigation', { onErrorOccurred: event(), onReferenceFragmentUpdated: event(), onTabReplaced: event() });

  // Tabs the engine does not move around.
  fill('tabs', {
    onHighlighted: event(),
    onReplaced: event(),
    onMoved: event(),
    onDetached: event(),
    onAttached: event(),
    move: call(),
    highlight: call(),
    duplicate: call(),
    discard: call(),
    detectLanguage: call(() => 'und'),
  });

  fill('extension', { isAllowedFileSchemeAccess: call(() => false), isAllowedIncognitoAccess: call(() => false), inIncognitoContext: false });

  fill('notifications', { onButtonClicked: event(), onShowSettings: event(), onPermissionLevelChanged: event() });

  // Toolbar button details the engine does not draw.
  const button = {
    setBadgeTextColor: call(),
    getBadgeTextColor: call(() => [255, 255, 255, 255]),
    enable: call(),
    disable: call(),
    isEnabled: call(() => true),
    getUserSettings: call(() => ({ isOnToolbar: true })),
    openPopup: call(),
    onClicked: event(),
    setTitle: call(),
    getTitle: call(() => ''),
    setIcon: call(),
    setPopup: call(),
    getPopup: call(() => ''),
    setBadgeText: call(),
    getBadgeText: call(() => ''),
    setBadgeBackgroundColor: call(),
    getBadgeBackgroundColor: call(() => [0, 0, 0, 0]),
  };
  const manifest = (chrome.runtime as { getManifest?: () => Record<string, unknown> } | undefined)?.getManifest?.();
  if (manifest?.action) fill('action', button);
  if (manifest?.browser_action) fill('browserAction', button);

  // Native messaging hosts can't be reached from here: answer the way Chrome does when no host is installed.
  const noHost = 'Specified native messaging host not found.';
  fill('runtime', {
    sendNativeMessage: remoteFail(noHost),
    connectNative: () => {
      const disconnected = event();
      const port = { name: '', postMessage: () => undefined, disconnect: () => undefined, onMessage: event(), onDisconnect: disconnected };
      queueMicrotask(() => {
        const rt = chrome.runtime as Record<string, unknown> | undefined;
        try {
          if (rt) Object.defineProperty(rt, 'lastError', { configurable: true, get: () => ({ message: noHost }) });
          disconnected.fire(port);
        } finally {
          if (rt) delete rt.lastError;
        }
      });
      return port;
    },
  });
  fill('idle', { queryState: call(() => 'active'), setDetectionInterval: () => undefined, onStateChanged: event() });
  fill('tabGroups', { query: call(() => []), get: call(() => undefined), update: call(), move: call(), onCreated: event(), onUpdated: event(), onRemoved: event(), onMoved: event() });

  // Calls Kite answers (the preload exposes `__kiteExt`); without it, an empty answer.
  const bridge = (g as { __kiteExt?: (name: string, args: unknown[]) => Promise<unknown> }).__kiteExt;
  const clean = (err: unknown) => new Error(String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''));
  /** A call Kite answers, by callback (with lastError set while it runs) or promise. */
  const remote =
    (name: string, fallback: () => unknown = () => undefined) =>
    (...args: unknown[]) => {
      const cb = typeof args[args.length - 1] === 'function' ? (args.pop() as Listener) : null;
      const answer = bridge ? bridge(name, args).catch((err) => Promise.reject(clean(err))) : Promise.resolve(fallback());
      if (!cb) return answer;
      answer.then(
        (value) => cb(value),
        (err: Error) => {
          const rt = chrome.runtime as Record<string, unknown> | undefined;
          try {
            if (rt) Object.defineProperty(rt, 'lastError', { configurable: true, get: () => ({ message: err.message }) });
            cb();
          } finally {
            if (rt) delete rt.lastError;
          }
        },
      );
      return undefined;
    };
  fill('sidePanel', {
    setOptions: remote('sidePanel.setOptions'),
    getOptions: remote('sidePanel.getOptions', () => ({})),
    setPanelBehavior: remote('sidePanel.setPanelBehavior'),
    getPanelBehavior: remote('sidePanel.getPanelBehavior', () => ({ openPanelOnActionClick: false })),
    open: remote('sidePanel.open'),
  });
  // Request rules: Kite applies them to every page (main/dnr.ts); the empty answers are only for a page with no bridge.
  const dnr = (method: string, fallback?: () => unknown) => remote(`declarativeNetRequest.${method}`, fallback);
  fill('declarativeNetRequest', {
    updateDynamicRules: dnr('updateDynamicRules'),
    updateSessionRules: dnr('updateSessionRules'),
    updateEnabledRulesets: dnr('updateEnabledRulesets'),
    updateStaticRules: dnr('updateStaticRules'),
    getDynamicRules: dnr('getDynamicRules', () => []),
    getSessionRules: dnr('getSessionRules', () => []),
    getEnabledRulesets: dnr('getEnabledRulesets', () => []),
    getDisabledRuleIds: dnr('getDisabledRuleIds', () => []),
    getAvailableStaticRuleCount: dnr('getAvailableStaticRuleCount', () => 0),
    getMatchedRules: dnr('getMatchedRules', () => ({ rulesMatchedInfo: [] })),
    isRegexSupported: dnr('isRegexSupported', () => ({ isSupported: true })),
    setExtensionActionOptions: dnr('setExtensionActionOptions'),
    testMatchOutcome: dnr('testMatchOutcome', () => ({ matchedRules: [] })),
    onRuleMatchedDebug: event(),
  });
  const noAuth = remote('identity.getAuthToken', () => {
    throw new Error('chrome.identity.getAuthToken needs Google Chrome signed in to a Google account. Kite can’t provide that; use launchWebAuthFlow.');
  });
  fill('identity', {
    getRedirectURL: (path = '') => `https://${(chrome.runtime as { id?: string }).id}.chromiumapp.org/${String(path).replace(/^\//, '')}`,
    launchWebAuthFlow: remote('identity.launchWebAuthFlow'),
    getAuthToken: noAuth,
    removeCachedAuthToken: call(),
    clearAllCachedAuthTokens: call(),
    getProfileUserInfo: call(() => ({ email: '', id: '' })),
    getAccounts: call(() => []),
    onSignInChanged: event(),
  });

  // Electron never fires runtime.onInstalled. Kite says why the extension was loaded (installed,
  // updated, or just started again), and its listeners are run once its own code has run.
  const installed = chrome.runtime as { onInstalled?: { addListener(fn: Listener): void } } | undefined;
  const onInstalled: Listener[] = [];
  if (installed?.onInstalled && bridge) {
    const add = installed.onInstalled.addListener.bind(installed.onInstalled);
    try {
      installed.onInstalled.addListener = (fn: Listener) => {
        onInstalled.push(fn);
        add(fn);
      };
    } catch {
      /* read-only: leave it */
    }
    (g as { __kiteAfterStart?: () => void }).__kiteAfterStart = () =>
      void bridge('runtime.takeLoadReason', []).then((why) => {
        if (why) for (const fn of onInstalled) fn(why);
      }, () => undefined);
  }

  return added;
}
