// This one function is copied, by itself, into each extension page and service worker
// (contextBridge.executeInMainWorld), so it must not use anything from outside its own body.

export type ShimPhase = 'early' | 'late' | 'all';

export function installChromeShims(phase: ShimPhase = 'all'): string[] {
  const g = globalThis as unknown as {
    chrome?: Record<string, unknown>;
    browser?: Record<string, unknown>;
    __kiteExt?: (name: string, args: unknown[]) => Promise<unknown>;
    __kiteListen?: (extensionId: string, name: string, fn: (...args: unknown[]) => void) => void;
    __kiteUnlisten?: (extensionId: string, name: string) => void;
    __kiteAfterStart?: () => void;
  };
  const chrome = g.chrome;
  if (!chrome || typeof chrome !== 'object') return [];
  const added: string[] = [];
  const early = phase !== 'late';
  const late = phase !== 'early';

  const runtime = () => chrome.runtime as Record<string, unknown> | undefined;
  const manifest = ((runtime() as { getManifest?: () => Record<string, unknown> } | undefined)?.getManifest?.() ?? {}) as Record<string, unknown>;
  const extensionId = String((runtime() as { id?: unknown } | undefined)?.id ?? '');
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const permissions = new Set([...list(manifest.permissions), ...list(manifest.optional_permissions)]);
  const may = (...names: string[]) => names.some((n) => permissions.has(n));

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
  const remoteEvent = (name: string, adapt?: (args: unknown[]) => unknown[]) => {
    const ev = event();
    const add = ev.addListener;
    let joined = false;
    ev.addListener = (fn: Listener) => {
      add(fn);
      if (joined || !g.__kiteListen || !extensionId) return;
      joined = true;
      g.__kiteListen(extensionId, name, (...args: unknown[]) => ev.fire(...(adapt ? adapt(args) : args)));
    };
    return ev;
  };
  const withLastError = (message: string, cb: Listener, ...args: unknown[]) => {
    const rt = runtime();
    try {
      if (rt) Object.defineProperty(rt, 'lastError', { configurable: true, get: () => ({ message }) });
      cb(...args);
    } finally {
      if (rt) delete rt.lastError;
    }
  };
  const call =
    (value: (...args: unknown[]) => unknown = () => undefined) =>
    (...args: unknown[]) => {
      const cb = typeof args[args.length - 1] === 'function' ? (args.pop() as Listener) : null;
      const result = value(...args);
      if (cb) {
        queueMicrotask(() => cb(result));
        return undefined;
      }
      return Promise.resolve(result);
    };
  const clean = (err: unknown) => new Error(String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''));
  const remote =
    (name: string, fallback: () => unknown = () => undefined) =>
    (...args: unknown[]) => {
      const cb = typeof args[args.length - 1] === 'function' ? (args.pop() as Listener) : null;
      const sent = args.filter((a) => typeof a !== 'function');
      const answer = g.__kiteExt ? g.__kiteExt(name, sent).catch((err) => Promise.reject(clean(err))) : Promise.resolve().then(fallback);
      if (!cb) return answer;
      answer.then(
        (value) => cb(value),
        (err: Error) => withLastError(err.message, cb),
      );
      return undefined;
    };
  const put = (name: string, api: Record<string, unknown>, replace = false) => {
    let ns = chrome[name] as Record<string, unknown> | undefined;
    if (!ns || typeof ns !== 'object') {
      ns = {};
      try {
        chrome[name] = ns;
      } catch {}
      if (chrome[name] !== ns) {
        // An API Chrome would offer but Electron leaves undefined can be a read-only property: replace it.
        try {
          Object.defineProperty(chrome, name, { value: ns, configurable: true, writable: true, enumerable: true });
        } catch {
          return;
        }
        if (chrome[name] !== ns) return;
      }
    }
    for (const [key, value] of Object.entries(api)) {
      if (!replace && ns[key] !== undefined) continue;
      try {
        ns[key] = value;
        if (ns[key] !== value) Object.defineProperty(ns, key, { value, configurable: true, writable: true, enumerable: true });
        added.push(`${name}.${key}`);
      } catch {}
    }
  };
  const fill = (name: string, api: Record<string, unknown>) => early && put(name, api);
  const replace = (name: string, api: Record<string, unknown>) => late && put(name, api, true);
  const remotes = (ns: string, methods: string[], fallbacks: Record<string, () => unknown> = {}) =>
    Object.fromEntries(methods.map((m) => [m, remote(`${ns}.${m}`, fallbacks[m])]));
  const remoteEvents = (ns: string, names: string[]) => Object.fromEntries(names.map((n) => [n, remoteEvent(`${ns}.${n}`)]));
  const setting = (name: string) => ({
    get: remote('settings.get', () => ({ value: undefined, levelOfControl: 'not_controllable' })).bind(null, name),
    set: remote('settings.set').bind(null, name),
    clear: remote('settings.clear').bind(null, name),
    onChange: remoteEvent(`settings.onChange.${name}`),
  });


  fill('alarms', { ...remotes('alarms', ['create', 'get', 'getAll', 'clear', 'clearAll'], { getAll: () => [], clearAll: () => false, clear: () => false }), onAlarm: remoteEvent('alarms.onAlarm') });

  fill('contextMenus', { onShown: event(), onHidden: event(), refresh: call() });
  fill('webNavigation', { onErrorOccurred: event(), onReferenceFragmentUpdated: event(), onTabReplaced: event() });

  fill('tabs', {
    TAB_ID_NONE: -1,
    TAB_INDEX_NONE: -1,
    ...remotes('tabs', ['move', 'highlight', 'duplicate', 'discard', 'group', 'ungroup', 'captureVisibleTab', 'detectLanguage', 'toggleReaderMode']),
    ...remoteEvents('tabs', ['onDetached', 'onAttached', 'onReplaced', 'onZoomChange']),
  });
  if (early) put('tabs', remoteEvents('tabs', ['onMoved', 'onHighlighted']), true);

  fill('extension', { isAllowedFileSchemeAccess: call(() => false), isAllowedIncognitoAccess: call(() => false), inIncognitoContext: false });
  fill('notifications', { onButtonClicked: event(), onShowSettings: event(), onPermissionLevelChanged: event() });

  if (may('idle')) fill('idle', { IdleState: { ACTIVE: 'active', IDLE: 'idle', LOCKED: 'locked' }, queryState: remote('idle.queryState', () => 'active'), setDetectionInterval: remote('idle.setDetectionInterval'), getAutoLockDelay: remote('idle.getAutoLockDelay', () => 0), onStateChanged: remoteEvent('idle.onStateChanged') });

  if (may('tabGroups'))
    fill('tabGroups', {
      TAB_GROUP_ID_NONE: -1,
      Color: { GREY: 'grey', BLUE: 'blue', RED: 'red', YELLOW: 'yellow', GREEN: 'green', PINK: 'pink', PURPLE: 'purple', CYAN: 'cyan', ORANGE: 'orange' },
      ...remotes('tabGroups', ['get', 'query', 'update', 'move'], { query: () => [] }),
      ...remoteEvents('tabGroups', ['onCreated', 'onUpdated', 'onRemoved', 'onMoved']),
    });

  if (may('history'))
    fill('history', {
      ...remotes('history', ['search', 'getVisits', 'addUrl', 'deleteUrl', 'deleteRange', 'deleteAll'], { search: () => [], getVisits: () => [] }),
      ...remoteEvents('history', ['onVisited', 'onVisitRemoved']),
    });

  if (may('bookmarks'))
    fill('bookmarks', {
      MAX_WRITE_OPERATIONS_PER_HOUR: 1_000_000,
      MAX_SUSTAINED_WRITE_OPERATIONS_PER_MINUTE: 1_000_000,
      ...remotes('bookmarks', ['get', 'getChildren', 'getRecent', 'getTree', 'getSubTree', 'search', 'create', 'move', 'update', 'remove', 'removeTree']),
      ...remoteEvents('bookmarks', ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered', 'onImportBegan', 'onImportEnded']),
    });

  if (may('sessions'))
    fill('sessions', {
      MAX_SESSION_RESULTS: 25,
      ...remotes('sessions', ['getRecentlyClosed', 'getDevices', 'restore', 'setTabValue', 'getTabValue', 'removeTabValue', 'setWindowValue', 'getWindowValue', 'removeWindowValue'], { getRecentlyClosed: () => [], getDevices: () => [] }),
      onChanged: remoteEvent('sessions.onChanged'),
    });

  if (may('search')) fill('search', { query: remote('search.query') });

  if (may('browsingData'))
    fill('browsingData', {
      ...remotes('browsingData', ['remove', 'removeAppcache', 'removeCache', 'removeCacheStorage', 'removeCookies', 'removeDownloads', 'removeFileSystems', 'removeFormData', 'removeHistory', 'removeIndexedDB', 'removeLocalStorage', 'removePasswords', 'removeServiceWorkers', 'removeWebSQL']),
      settings: remote('browsingData.settings', () => ({ options: { since: 0 }, dataToRemove: {}, dataRemovalPermitted: {} })),
    });

  if (may('tts'))
    fill('tts', {
      ...remotes('tts', ['speak', 'stop', 'pause', 'resume', 'isSpeaking', 'getVoices'], { getVoices: () => [], isSpeaking: () => false }),
      onVoicesChanged: remoteEvent('tts.onVoicesChanged'),
    });

  if (may('debugger')) fill('debugger', { ...remotes('debugger', ['attach', 'detach', 'sendCommand', 'getTargets'], { getTargets: () => [] }), ...remoteEvents('debugger', ['onEvent', 'onDetach']) });

  if (may('pageCapture'))
    fill('pageCapture', {
      saveAsMHTML: (details: unknown, callback?: Listener) => {
        const blob = (remote('pageCapture.saveAsMHTML')(details) as Promise<string>).then((b64) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'multipart/related' }));
        if (typeof callback !== 'function') return blob;
        blob.then(callback, (err: Error) => withLastError(err.message, callback));
        return undefined;
      },
    });

  if (may('fontSettings')) fill('fontSettings', { getFontList: remote('fontSettings.getFontList', () => []), getFont: call(() => ({ fontId: '', levelOfControl: 'controllable_by_this_extension' })), setFont: call(), clearFont: call(), getDefaultFontSize: call(() => ({ pixelSize: 16, levelOfControl: 'controllable_by_this_extension' })), setDefaultFontSize: call(), onFontChanged: event(), onDefaultFontSizeChanged: event() });

  if (manifest.omnibox && typeof manifest.omnibox === 'object') {
    const suggester = (args: unknown[]) => {
      const [text, requestId] = args;
      return [text, (suggestions: unknown) => void remote('omnibox.suggest')(requestId, suggestions)];
    };
    fill('omnibox', {
      setDefaultSuggestion: remote('omnibox.setDefaultSuggestion'),
      onInputStarted: remoteEvent('omnibox.onInputStarted'),
      onInputChanged: remoteEvent('omnibox.onInputChanged', suggester),
      onInputEntered: remoteEvent('omnibox.onInputEntered'),
      onInputCancelled: remoteEvent('omnibox.onInputCancelled'),
      onDeleteSuggestion: remoteEvent('omnibox.onDeleteSuggestion'),
    });
  }

  const sidePanel = remotes('sidePanel', ['setOptions', 'getOptions', 'setPanelBehavior', 'getPanelBehavior', 'open'], { getOptions: () => ({}), getPanelBehavior: () => ({ openPanelOnActionClick: false }) });
  fill('sidePanel', { ...sidePanel, onOpened: remoteEvent('sidePanel.onOpened'), onClosed: remoteEvent('sidePanel.onClosed') });

  // Request rules: Kite applies them to every page (main/dnr.ts); the empty answers are only for a page with no bridge.
  fill(
    'declarativeNetRequest',
    {
      ...remotes(
        'declarativeNetRequest',
        ['updateDynamicRules', 'updateSessionRules', 'updateEnabledRulesets', 'updateStaticRules', 'getDynamicRules', 'getSessionRules', 'getEnabledRulesets', 'getDisabledRuleIds', 'getAvailableStaticRuleCount', 'getMatchedRules', 'isRegexSupported', 'setExtensionActionOptions', 'testMatchOutcome'],
        { getDynamicRules: () => [], getSessionRules: () => [], getEnabledRulesets: () => [], getDisabledRuleIds: () => [], getAvailableStaticRuleCount: () => 0, getMatchedRules: () => ({ rulesMatchedInfo: [] }), isRegexSupported: () => ({ isSupported: true }), testMatchOutcome: () => ({ matchedRules: [] }) },
      ),
      onRuleMatchedDebug: event(),
    },
  );

  fill('identity', {
    getRedirectURL: (path = '') => `https://${extensionId}.chromiumapp.org/${String(path).replace(/^\//, '')}`,
    launchWebAuthFlow: remote('identity.launchWebAuthFlow'),
    getAuthToken: remote('identity.getAuthToken'),
    removeCachedAuthToken: call(),
    clearAllCachedAuthTokens: call(),
    getProfileUserInfo: call(() => ({ email: '', id: '' })),
    getAccounts: call(() => []),
    onSignInChanged: event(),
  });


  replace('commands', { getAll: remote('commands.getAll', () => []) });
  replace('tabs', remotes('tabs', ['get', 'query', 'update', 'remove']));
  replace('contextMenus', { update: remote('contextMenus.update') });
  replace('topSites', { get: remote('topSites.get', () => []) });
  replace('runtime', { setUninstallURL: remote('runtime.setUninstallURL'), requestUpdateCheck: remote('runtime.requestUpdateCheck') });
  if (may('downloads'))
    replace('downloads', remotes('downloads', ['download', 'search', 'pause', 'resume', 'cancel', 'erase', 'open', 'show', 'showDefaultFolder', 'removeFile', 'getFileIcon', 'acceptDanger', 'setUiOptions', 'setShelfEnabled'], { search: () => [] }));
  if (may('privacy'))
    replace('privacy', {
      network: { networkPredictionEnabled: setting('privacy.network.networkPredictionEnabled'), webRTCIPHandlingPolicy: setting('privacy.network.webRTCIPHandlingPolicy') },
      services: {
        alternateErrorPagesEnabled: setting('privacy.services.alternateErrorPagesEnabled'),
        autofillAddressEnabled: setting('privacy.services.autofillAddressEnabled'),
        autofillCreditCardEnabled: setting('privacy.services.autofillCreditCardEnabled'),
        passwordSavingEnabled: setting('privacy.services.passwordSavingEnabled'),
        safeBrowsingEnabled: setting('privacy.services.safeBrowsingEnabled'),
        searchSuggestEnabled: setting('privacy.services.searchSuggestEnabled'),
        spellingServiceEnabled: setting('privacy.services.spellingServiceEnabled'),
        translationServiceEnabled: setting('privacy.services.translationServiceEnabled'),
      },
      websites: {
        hyperlinkAuditingEnabled: setting('privacy.websites.hyperlinkAuditingEnabled'),
        referrersEnabled: setting('privacy.websites.referrersEnabled'),
        doNotTrackEnabled: setting('privacy.websites.doNotTrackEnabled'),
        thirdPartyCookiesAllowed: setting('privacy.websites.thirdPartyCookiesAllowed'),
        topicsEnabled: setting('privacy.websites.topicsEnabled'),
        protectedContentEnabled: setting('privacy.websites.protectedContentEnabled'),
      },
    });
  if (may('proxy')) replace('proxy', { settings: setting('proxy.settings'), onProxyError: remoteEvent('proxy.onProxyError') });
  if (may('system.display') || may('system.cpu') || may('system.memory')) {
    const sys = (chrome.system ?? {}) as Record<string, Record<string, unknown> | undefined>;
    const into = (part: string, api: Record<string, unknown>) => {
      if (!late) return;
      const ns = sys[part];
      if (!ns || typeof ns !== 'object') return;
      for (const [k, v] of Object.entries(api))
        try {
          Object.defineProperty(ns, k, { value: v, configurable: true, writable: true, enumerable: true });
          added.push(`system.${part}.${k}`);
        } catch {}
    };
    into('display', { getInfo: remote('system.display.getInfo', () => []) });
    into('cpu', { getInfo: remote('system.cpu.getInfo') });
    into('memory', { getInfo: remote('system.memory.getInfo') });
  }

  const button = { ...remotes('action', ['enable', 'disable', 'isEnabled', 'setBadgeTextColor', 'getBadgeTextColor'], { isEnabled: () => true, getBadgeTextColor: () => [255, 255, 255, 255] }) };
  if (manifest.action) replace('action', button);
  if (manifest.browser_action) replace('browserAction', button);
  if (manifest.page_action)
    fill('pageAction', { show: remote('action.enable'), hide: remote('action.disable'), setTitle: call(), getTitle: call(() => ''), setIcon: call(), setPopup: call(), getPopup: call(() => ''), onClicked: remoteEvent('browserAction.onClicked') });

  if (may('nativeMessaging')) {
    const connectNative = (application: unknown) => {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      const channel = `kite.nativePort.${id}`;
      const onMessage = event();
      const onDisconnect = event();
      let open = true;
      const port = {
        name: String(application ?? ''),
        onMessage,
        onDisconnect,
        postMessage(message: unknown) {
          if (!open) throw new Error('Attempting to use a disconnected port object');
          void g.__kiteExt?.('runtime.nativePost', [id, message]).catch(() => undefined);
        },
        disconnect() {
          if (!open) return;
          open = false;
          g.__kiteUnlisten?.(extensionId, channel);
          void g.__kiteExt?.('runtime.nativeClose', [id]).catch(() => undefined);
        },
      };
      const closed = (why: unknown) => {
        if (!open) return;
        open = false;
        g.__kiteUnlisten?.(extensionId, channel);
        if (typeof why === 'string' && why) withLastError(why, () => onDisconnect.fire(port));
        else onDisconnect.fire(port);
      };
      g.__kiteListen?.(extensionId, channel, (kind: unknown, payload: unknown) => (kind === 'message' ? open && onMessage.fire(payload, port) : closed(payload)));
      if (!g.__kiteExt) queueMicrotask(() => closed('Specified native messaging host not found.'));
      else void g.__kiteExt('runtime.nativeOpen', [id, application]).catch((err) => closed(clean(err).message));
      return port;
    };
    replace('runtime', { connectNative, sendNativeMessage: remote('runtime.sendNativeMessage') });
  }

  // Electron never fires runtime.onInstalled. Kite says why the extension was loaded (installed,
  // updated, or just started again), and its listeners are run once its own code has run.
  const installed = runtime() as { onInstalled?: { addListener(fn: Listener): void; __kite?: true } } | undefined;
  const onInstalled: Listener[] = [];
  if (early && installed?.onInstalled && !installed.onInstalled.__kite && g.__kiteExt) {
    const bridge = g.__kiteExt;
    const add = installed.onInstalled.addListener.bind(installed.onInstalled);
    try {
      installed.onInstalled.addListener = (fn: Listener) => {
        onInstalled.push(fn);
        add(fn);
      };
      installed.onInstalled.__kite = true;
    } catch {
      /* read-only: leave it */
    }
    g.__kiteAfterStart = () =>
      void bridge('runtime.takeLoadReason', []).then((why) => {
        if (why) for (const fn of onInstalled) fn(why);
      }, () => undefined);
  }

  // In Chrome `browser` is `chrome` itself. Electron's is a second, bare object without the engine's
  // APIs or Kite's, so an extension that uses it (directly or through a polyfill) would find them missing.
  if (late && g.browser !== chrome) {
    try {
      Object.defineProperty(g, 'browser', { value: chrome, configurable: true, writable: true });
    } catch {}
  }

  return added;
}
