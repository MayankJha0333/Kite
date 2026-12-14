// Kite names itself in the client hints (navigator.userAgentData, Sec-CH-UA), the way Brave and Edge
// do, beside the Chromium it is built on. The user agent string stays Chrome's (see main.ts), as
// every Chromium browser's does. Electron has no setting for the brands, so each page gets them
// through its debugger: Emulation.setUserAgentOverride, carried to its iframes and workers.

import type { WebContents } from 'electron';

type Brand = { brand: string; version: string };
type UaMetadata = { brands: Brand[]; fullVersionList: Brand[]; platform: string; platformVersion: string; architecture: string; model: string; mobile: boolean; bitness: string; wow64: boolean; formFactors: string[] };

const HIGH_ENTROPY = ['architecture', 'bitness', 'formFactors', 'fullVersionList', 'model', 'platformVersion', 'wow64'];
// New frames and workers are not held until their hints are set: with a second debugger on the
// page (DevTools, an extension, a test runner) a held frame was never let go and the page never
// finished loading. Service workers are left out: Electron never answers a command sent to one.
const AUTO_ATTACH = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'service_worker', exclude: true }, {}] };

export function clientHints(userAgent: (url: string) => string, plain: (url: string) => boolean, log: (m: string) => void) {
  let meta: UaMetadata | null = null;
  /** Electron's own hints, without Kite, for the sites main.ts names. */
  let chrome: UaMetadata | null = null;
  let learning: Promise<UaMetadata | null> | null = null;
  const kept = new WeakSet<WebContents>();

  /** Electron's own hints, read in Kite's window (a secure page), with Kite added to the brands. */
  function learn(ui: WebContents): Promise<UaMetadata | null> {
    if (meta) return Promise.resolve(meta);
    learning ??= ui
      .executeJavaScript(`navigator.userAgentData.getHighEntropyValues(${JSON.stringify(HIGH_ENTROPY)})`)
      .then((m: UaMetadata) => {
        const chromium = m.fullVersionList.find((b) => b.brand === 'Chromium');
        if (!chromium) throw new Error('no Chromium brand');
        const major = chromium.version.split('.')[0];
        chrome = m;
        meta = { ...m, brands: [...m.brands, { brand: 'Kite', version: major }], fullVersionList: [...m.fullVersionList, { brand: 'Kite', version: chromium.version }] };
        return meta;
      })
      .catch((err) => {
        log(`client hints: ${(err as Error).message}`);
        learning = null;
        return null;
      });
    return learning;
  }

  function apply(wc: WebContents, m: UaMetadata, session?: string, url = wc.getURL()) {
    const send = (method: string, params: object) => void wc.debugger.sendCommand(method, params, session).catch(() => undefined);
    send('Emulation.setUserAgentOverride', { userAgent: userAgent(url), userAgentMetadata: plain(url) && chrome ? chrome : m });
    send('Target.setAutoAttach', AUTO_ATTACH);
  }

  async function attach(wc: WebContents, onReattach?: () => void) {
    const m = meta ?? (wc.hostWebContents ? await learn(wc.hostWebContents) : null);
    if (!m || wc.isDestroyed()) return;
    const dbg = wc.debugger;
    try {
      if (!dbg.isAttached()) dbg.attach('1.3');
    } catch (err) {
      return log(`client hints: ${(err as Error).message}`); // DevTools got there first
    }
    apply(wc, m);
    onReattach?.();
  }

  /**
   * Keep a page's hints naming Kite, and its new iframes' and workers' too. Whoever detaches the
   * debugger (Claude's tools finishing with the tab), it comes back, and so does what onReattach
   * puts back on the page.
   */
  function keep(wc: WebContents, onReattach?: () => void) {
    if (kept.has(wc)) return;
    kept.add(wc);
    const dbg = wc.debugger;
    dbg.on('message', (_e, method, params: { sessionId?: string; targetInfo?: { type?: string } }) => {
      if (method !== 'Target.attachedToTarget' || !meta || !params.sessionId) return;
      apply(wc, meta, params.sessionId);
    });
    dbg.on('detach', () => setTimeout(() => !wc.isDestroyed() && void attach(wc, onReattach), 50));
    // A few sites get a different user agent (see main.ts): switch it as the tab heads there or leaves.
    wc.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument && meta && dbg.isAttached() && plain(d.url) !== plain(wc.getURL())) apply(wc, meta, undefined, d.url);
    });
    void attach(wc);
  }

  return { learn, keep };
}
