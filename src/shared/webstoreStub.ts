// What the Chrome Web Store's own page needs to believe it is running in a browser that can install
// extensions: the small part of chrome.webstorePrivate and chrome.management it calls. Runs in the
// page's own world, only on the store's origin (see pagePreload). Nothing here installs anything:
// each request is posted to the preload, which hands it to Kite's window; the answers come back the same way.

/** The page's address for what it asks of Kite, and what Kite answers. */
export const STORE_ASK = 'kite-store-ask';
export const STORE_REPLY = 'kite-store-reply';

/** The script for the page's world. `version` is the Chrome version Kite reports (from its user agent). */
export function webstoreStubScript(version: string): string {
  return `(() => {
  const ASK = ${JSON.stringify(STORE_ASK)}, REPLY = ${JSON.stringify(STORE_REPLY)}, VERSION = ${JSON.stringify(version)};
  const origin = location.origin;
  const waiting = new Map();
  let seq = 0;
  let installed = null;
  const queued = [];
  const ask = (type, data) => window.postMessage({ kite: ASK, type, ...data }, origin);
  const call = (type, data, done) => { const n = ++seq; waiting.set(n, done); ask(type, { ...data, n }); };
  const withState = (fn) => { if (installed) fn(); else queued.push(fn); };
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== window || !m || m.kite !== REPLY) return;
    if (m.type === 'state') {
      installed = Array.isArray(m.installed) ? m.installed.map(String) : [];
      queued.splice(0).forEach((f) => f());
      return;
    }
    const done = waiting.get(m.n);
    if (done) { waiting.delete(m.n); done(m); }
  });
  // Without an answer from Kite (its window not listening), nothing is installed.
  setTimeout(() => { if (!installed) { installed = []; queued.splice(0).forEach((f) => f()); } }, 1500);
  const fn = (args) => args.find((a) => typeof a === 'function');
  const reply = (cb, value) => { if (cb) setTimeout(() => cb(value), 0); };
  const lastError = (message) => { try { chrome.runtime.lastError = message ? { message } : undefined; } catch {} };
  const ping = () => ask('engaged', {});
  const priv = {
    getExtensionStatus: (...a) => { ping(); const cb = fn(a); withState(() => reply(cb, installed.includes(String(a[0])) ? 'enabled' : 'installable')); },
    beginInstallWithManifest3: (details, cb) => {
      ping();
      lastError('');
      call('install', { id: String(details && details.id) }, (m) => { lastError(m.error || ''); cb && cb(m.result || ''); lastError(''); });
    },
    completeInstall: (id, cb) => { lastError(''); reply(cb); },
    getFullChromeVersion: (cb) => { ping(); reply(cb, { version_number: VERSION }); },
    isInIncognitoMode: (cb) => { ping(); reply(cb, false); },
    getReferrerChain: (cb) => reply(cb, ''),
    getStoreLogin: (cb) => reply(cb, ''),
    setStoreLogin: (login, cb) => reply(cb),
    getBrowserLogin: (cb) => reply(cb, { login: '' }),
    getWebGLStatus: (cb) => reply(cb, 'webgl_allowed'),
    getIsLauncherEnabled: (cb) => reply(cb, false),
    getMV2DeprecationStatus: (cb) => reply(cb, 'inactive'),
    shouldShowEnterprisePromotionBanner: (cb) => reply(cb, false),
    logEnterprisePromoShown: () => {},
    onEnterprisePromoClick: () => {},
    enableAppLauncher: (cb) => reply(cb),
    requestExtensionApproval: (id, cb) => reply(cb, 'unsupported'),
    getEphemeralAddonStatus: (cb) => reply(cb, 'unsupported'),
    isPendingCustodianApproval: (id, cb) => reply(cb, false),
  };
  const management = {
    getAll: (cb) => withState(() => reply(cb, installed.map((id) => ({ id, enabled: true, installType: 'normal', type: 'extension' })))),
    uninstall: (id, opts, cb) => {
      cb = typeof opts === 'function' ? opts : cb;
      call('remove', { id: String(id) }, () => { lastError('User cancelled uninstall'); cb && cb(); lastError(''); });
    },
  };
  // The page's own data says whether the server took this for Chrome (slot 24 of IJ_values, read as
  // "Ak"): it did not, as Kite is not Google Chrome. That flag alone keeps the page on "Switch to Chrome".
  let values;
  try {
    Object.defineProperty(window, 'IJ_values', {
      configurable: true,
      get: () => values,
      set: (v) => { if (Array.isArray(v) && typeof v[24] === 'boolean') v[24] = true; values = v; },
    });
  } catch {}
  const c = window.chrome || (window.chrome = {});
  const put = (obj, key, value) => { try { Object.defineProperty(obj, key, { value, configurable: true, writable: true, enumerable: true }); } catch {} };
  put(c, 'webstorePrivate', priv);
  put(c, 'management', Object.assign(c.management || {}, management));
})();`;
}
