// Claude's Space on Electron: connects the service and its tools to Kite's windows and pages.

import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { join } from 'node:path';
import type { ClaudeAction, ClaudeSpaceView, ClaudeStatus } from '../../shared/claude';
import { ElectronBrowser } from './browser';
import { execRunner } from './cli';
import { ClaudeService } from './service';
import { makeTools } from './tools';

export interface ClaudeDeps {
  userData: string;
  /** The IPC check: the message comes from Kite's own UI. */
  fromKite(e: IpcMainEvent | IpcMainInvokeEvent): boolean;
  /** Registered pages: webContents id → tab and its window. */
  pages: Map<number, { tabId: string; host: WebContents }>;
  /** Registered-page callbacks (see openPageTab in main.ts). */
  pageWaiters: Set<(wc: WebContents) => void>;
  allWebContents: { fromId(id: number): WebContents | undefined };
  mainWindow(): WebContents | null;
  sendToMain(channel: string, payload: unknown): void;
  env: NodeJS.ProcessEnv;
}

const isView = (v: unknown): v is NonNullable<ClaudeSpaceView> =>
  typeof v === 'object' && v !== null && typeof (v as { spaceId?: unknown }).spaceId === 'string' && Array.isArray((v as { tabs?: unknown }).tabs) && (v as { tabs: unknown[] }).tabs.every((t) => typeof t === 'object' && t !== null && typeof (t as { tabId?: unknown }).tabId === 'string');

export function setupClaude(d: ClaudeDeps): { start(): void; stop(): Promise<void> } {
  const browser = new ElectronBrowser({
    pageOf: (tabId) => {
      const host = d.mainWindow();
      for (const [id, p] of d.pages) if (p.tabId === tabId && p.host === host) return d.allWebContents.fromId(id);
      return undefined;
    },
    send: (channel, payload) => d.sendToMain(channel, payload),
    onPage: (cb) => {
      const w = () => cb();
      d.pageWaiters.add(w);
      return () => void d.pageWaiters.delete(w);
    },
  });
  const push = (status: ClaudeStatus) => {
    const win = d.mainWindow();
    if (win && !win.isDestroyed()) win.send('claude-status', status);
  };
  const service = new ClaudeService({
    configPath: join(d.userData, 'claude.json'),
    run: execRunner,
    tools: makeTools(browser),
    push,
    cliOverride: d.env.KITE_TEST ? d.env.KITE_CLAUDE_CLI : undefined,
  });
  ipcMain.handle('claude:status', (e) => {
    if (!d.fromKite(e)) throw new Error('Not allowed');
    return service.status();
  });
  ipcMain.handle('claude:act', async (e, action: ClaudeAction) => {
    if (!d.fromKite(e)) throw new Error('Not allowed');
    if (action !== 'setup' && action !== 'rotate' && action !== 'off') throw new Error('Unknown action');
    const status = await service.act(action);
    if (status.state === 'off') browser.releaseAll();
    return status;
  });
  ipcMain.on('claude:view', (e, view: unknown) => {
    if (d.fromKite(e)) browser.setView(isView(view) ? { spaceId: view.spaceId, tabs: view.tabs.map((t) => ({ tabId: t.tabId, url: String(t.url ?? ''), title: String(t.title ?? '') })) } : null);
  });
  return {
    start: () => void service.start().catch(() => undefined),
    stop: async () => {
      browser.releaseAll();
      await service.stop();
    },
  };
}
