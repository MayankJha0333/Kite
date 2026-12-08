// Claude's Space as the tools see it, on Electron: which tabs it holds (pushed by the UI), their pages,
// and asking the UI to open, close or wake one. Nothing here reaches a tab outside that list.

import type { WebContents } from 'electron';
import type { ClaudeRequest, ClaudeSpaceView } from '../../shared/claude';
import type { OpenRequest } from '../../shared/ipc';
import { ToolError, type ClaudeBrowser, type TabPage } from './tools';

const OUTSIDE = "That tab isn't in the Claude Space.";
const CDP_TIMEOUT = 30_000;

export interface BrowserDeps {
  /** The page of a tab, if it has one right now. */
  pageOf(tabId: string): WebContents | undefined;
  /** Tell the UI (the main window) to do something. */
  send(channel: 'open-request' | 'claude-request', payload: OpenRequest | ClaudeRequest): void;
  /** Called with each page as it registers. Returns a way to stop listening. */
  onPage(cb: () => void): () => void;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ElectronBrowser implements ClaudeBrowser {
  private view: ClaudeSpaceView = null;
  private watchers = new Set<() => void>();
  private attached = new Set<WebContents>();
  /** One tab opened at a time, so a new tab can only be the one just asked for. */
  private opening: Promise<unknown> = Promise.resolve();

  constructor(private d: BrowserDeps) {}

  /** The UI says what Claude's Space holds now. */
  setView(view: ClaudeSpaceView): void {
    this.view = view;
    for (const w of [...this.watchers]) w();
  }

  getView(): ClaudeSpaceView {
    return this.view;
  }

  tabs() {
    return this.view?.tabs ?? [];
  }

  private until<T>(check: () => T | undefined, ms: number, ping: (cb: () => void) => () => void): Promise<T | undefined> {
    const now = check();
    if (now !== undefined) return Promise.resolve(now);
    return new Promise((resolve) => {
      let stop = () => {};
      const done = (v: T | undefined) => {
        clearTimeout(timer);
        stop();
        resolve(v);
      };
      const timer = setTimeout(() => done(check()), ms);
      stop = ping(() => {
        const v = check();
        if (v !== undefined) done(v);
      });
    });
  }

  private viewChanges = (cb: () => void) => {
    this.watchers.add(cb);
    return () => void this.watchers.delete(cb);
  };

  async page(tabId: string): Promise<TabPage> {
    if (!this.tabs().some((t) => t.tabId === tabId)) throw new ToolError(OUTSIDE);
    const find = () => {
      const wc = this.d.pageOf(tabId);
      return wc && !wc.isDestroyed() ? wc : undefined;
    };
    let wc = find();
    if (!wc) {
      // Not loaded this run (or asleep): ask the UI to load it, and wait for its page.
      this.d.send('claude-request', { kind: 'wake', tabId });
      wc = await this.until(find, 15_000, this.d.onPage);
      if (!wc) throw new ToolError('That tab did not load.');
    }
    return new Tab(wc, (w) => this.attached.has(w), (w) => this.attached.add(w), (w) => this.attached.delete(w));
  }

  open(url: string): Promise<string> {
    const run = async () => {
      const view = this.view;
      if (!view) throw new ToolError('Claude’s Space is not set up. Turn Claude on in Kite’s Settings.');
      const known = new Set(view.tabs.map((t) => t.tabId));
      this.d.send('open-request', { url, disposition: 'background-tab', sourceTabId: null, spaceId: view.spaceId });
      const id = await this.until(() => this.tabs().find((t) => !known.has(t.tabId))?.tabId, 10_000, this.viewChanges);
      if (!id) throw new ToolError('Kite did not open the tab.');
      return id;
    };
    const result = this.opening.then(run, run);
    this.opening = result.catch(() => undefined);
    return result;
  }

  async close(tabId: string): Promise<void> {
    const wc = this.d.pageOf(tabId);
    if (wc) this.release(wc);
    this.d.send('claude-request', { kind: 'close', tabId });
    await this.until(() => (this.tabs().some((t) => t.tabId === tabId) ? undefined : true), 5000, this.viewChanges);
  }

  private release(wc: WebContents) {
    try {
      if (!wc.isDestroyed() && wc.debugger.isAttached() && this.attached.has(wc)) wc.debugger.detach();
    } catch {
      /* already detached */
    }
    this.attached.delete(wc);
  }

  /** Claude is turned off: let go of every page. */
  releaseAll(): void {
    for (const wc of [...this.attached]) this.release(wc);
    this.view = null;
  }
}

class Tab implements TabPage {
  constructor(
    private wc: WebContents,
    private held: (wc: WebContents) => boolean,
    private mark: (wc: WebContents) => void,
    private unmark: (wc: WebContents) => void,
  ) {}

  private attach(): void {
    const dbg = this.wc.debugger;
    if (this.held(this.wc)) return;
    // Kite keeps every page's debugger attached (its client hints): Claude takes it over, and its detach when done hands it back.
    try {
      if (!dbg.isAttached()) dbg.attach('1.3');
    } catch (err) {
      if (/already attached/i.test((err as Error).message)) throw new ToolError('Something else is using this tab’s debugger (probably DevTools). Close DevTools for this tab and try again.');
      throw err;
    }
    this.mark(this.wc);
    this.wc.once('destroyed', () => this.unmark(this.wc));
    dbg.once('detach', () => this.unmark(this.wc));
    // A tab nobody is looking at still behaves as if it had focus (focus-dependent pages, input).
    void dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  }

  async cdp(method: string, params: Record<string, unknown> = {}): Promise<any> {
    this.attach();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.wc.debugger.sendCommand(method, params),
        new Promise((_, no) => (timer = setTimeout(() => no(new ToolError(`The page did not answer ${method} in time. It may be showing a dialog.`)), CDP_TIMEOUT))),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async evaluate(expression: string): Promise<any> {
    const r = await this.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) {
      const msg = String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'The page script failed.').split('\n')[0];
      throw new ToolError(msg.replace(/^Error: /, ''));
    }
    return r.result?.value;
  }

  async screenshot(): Promise<string> {
    const img = await this.wc.capturePage();
    if (img.isEmpty()) throw new ToolError('The tab drew nothing to capture.');
    return img.toPNG().toString('base64');
  }

  async settle(ms = 15_000): Promise<void> {
    // Give a click or a key time to start a navigation, then wait for it to finish.
    await sleep(250);
    if (this.wc.isDestroyed() || !this.wc.isLoading()) return void (await sleep(100));
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wc.off('did-stop-loading', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wc.on('did-stop-loading', done);
    });
    await sleep(150);
  }

  async go(to: { url: string } | { action: 'back' | 'forward' | 'reload' }): Promise<void> {
    if ('url' in to) await this.wc.loadURL(to.url).catch((err: Error) => {
      // A navigation the page answers with a download or redirects (ERR_ABORTED) is not a failure here.
      if (!/ERR_ABORTED/.test(err.message)) throw new ToolError(`Could not load that address: ${err.message}`);
    });
    else if (to.action === 'reload') this.wc.reload();
    else if (to.action === 'back') this.wc.navigationHistory.goBack();
    else this.wc.navigationHistory.goForward();
  }
}
