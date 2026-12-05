// Claude's connection to Kite: whether it is on, the local server, and adding Kite to Claude Code.
// The browser itself (the tabs the tools use) is handed in, so this runs, and is tested, without Electron.

import type { ClaudeAction, ClaudeStatus } from '../../shared/claude';
import { addCommand, findClaude, register, unregister, type Runner } from './cli';
import { loadConfig, newToken, saveConfig, type ClaudeConfig } from './config';
import type { Tool } from './mcp';
import { listen, type RunningServer } from './server';

export interface ClaudeServiceDeps {
  configPath: string;
  run: Runner;
  /** The tools, built once; they act on Claude's Space only. */
  tools: readonly Tool[];
  /** Status changed. */
  push(status: ClaudeStatus): void;
  /** Tests: the one place to look for Claude Code. */
  cliOverride?: string;
  exists?: (path: string) => boolean;
  now?: () => number;
}

export class ClaudeService {
  private cfg: ClaudeConfig | null;
  private server: RunningServer | null = null;
  private cli: string | null | undefined; // undefined = not looked for yet
  private lastCallAt: number | null = null;
  /** One action at a time: a double click must not start two servers. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private d: ClaudeServiceDeps) {
    this.cfg = loadConfig(d.configPath);
  }

  status(): ClaudeStatus {
    const cfg = this.cfg;
    if (!cfg?.enabled || !this.server) return { state: 'off' };
    const url = `http://127.0.0.1:${this.server.port}/mcp`;
    return { state: 'on', url, addCommand: addCommand(url, cfg.token), cli: cfg.added ? 'added' : this.cli ? 'found' : 'missing', lastCallAt: this.lastCallAt };
  }

  /** At launch: bring the server back if it was on. */
  start(): Promise<void> {
    return this.queue(async () => {
      if (!this.cfg?.enabled) return;
      // The address changed: what Claude Code has is out of date.
      if (await this.serve()) await this.add();
      this.d.push(this.status());
    });
  }

  act(action: ClaudeAction): Promise<ClaudeStatus> {
    return this.queue(async () => {
      if (action === 'off') await this.turnOff();
      else if (action === 'setup') await this.turnOn();
      else await this.rotate();
      this.d.push(this.status());
      return this.status();
    });
  }

  async stop(): Promise<void> {
    await this.queue(async () => {
      await this.server?.close();
      this.server = null;
    });
  }

  private queue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async findCli(): Promise<string | null> {
    if (this.cli === undefined) this.cli = await findClaude({ run: this.d.run, exists: this.d.exists, override: this.d.cliOverride });
    return this.cli;
  }

  /** Listens on the saved port; if something else has it by now, on a free one. True when the port changed. */
  private async serve(): Promise<boolean> {
    const cfg = this.cfg!;
    if (this.server) return false;
    const options = () => ({
      token: this.cfg!.token,
      tools: this.d.tools,
      onCall: () => {
        this.lastCallAt = (this.d.now ?? Date.now)();
        this.d.push(this.status());
      },
    });
    const before = cfg.port;
    try {
      this.server = await listen(cfg.port, options);
    } catch (err) {
      if (!cfg.port || (err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
      this.server = await listen(0, options);
    }
    cfg.port = this.server.port;
    saveConfig(this.d.configPath, cfg);
    await this.findCli();
    return before !== 0 && before !== cfg.port;
  }

  private async add(): Promise<void> {
    const cfg = this.cfg!;
    const cli = await this.findCli();
    cfg.added = !!cli && (await register(cli, this.d.run, `http://127.0.0.1:${cfg.port}/mcp`, cfg.token));
    saveConfig(this.d.configPath, cfg);
  }

  private async turnOn(): Promise<void> {
    this.cfg = { ...(this.cfg ?? { port: 0, token: newToken() }), enabled: true };
    await this.serve();
    await this.add();
  }

  private async rotate(): Promise<void> {
    if (!this.cfg?.enabled) return this.turnOn();
    this.cfg.token = newToken();
    saveConfig(this.d.configPath, this.cfg);
    await this.add();
  }

  private async turnOff(): Promise<void> {
    if (!this.cfg) return;
    const cli = await this.findCli();
    if (cli) await unregister(cli, this.d.run);
    this.cfg = { ...this.cfg, enabled: false, added: false };
    saveConfig(this.d.configPath, this.cfg);
    await this.server?.close();
    this.server = null;
    this.lastCallAt = null;
  }
}
