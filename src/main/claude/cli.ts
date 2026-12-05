// Finds Claude Code and runs `claude mcp add` / `remove` for Kite. Never through a shell string:
// the address and key go in as separate arguments.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}
export type Runner = (file: string, args: string[]) => Promise<RunResult>;

export const execRunner: Runner = (file, args) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: 30_000, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });

export const SERVER_NAME = 'kite';

/**
 * Where Claude Code usually lives, then whatever the login shell finds (an app started from the Dock
 * has a thin PATH). `override` is for tests: the one place to look.
 */
export async function findClaude(o: { run: Runner; exists?: (p: string) => boolean; home?: string; override?: string; platform?: string }): Promise<string | null> {
  const exists = o.exists ?? existsSync;
  if (o.override) return exists(o.override) ? o.override : null;
  if ((o.platform ?? process.platform) === 'win32') return null;
  const home = o.home ?? homedir();
  for (const dir of [join(home, '.local/bin'), join(home, '.claude/local'), '/opt/homebrew/bin', '/usr/local/bin']) {
    const p = join(dir, 'claude');
    if (exists(p)) return p;
  }
  const shell = exists('/bin/zsh') ? '/bin/zsh' : '/bin/sh';
  const r = await o.run(shell, ['-lc', 'command -v claude']);
  const found = r.code === 0 ? r.stdout.trim().split('\n').pop()?.trim() : '';
  return found && found.startsWith('/') && exists(found) ? found : null;
}

export const removeArgs = ['mcp', 'remove', SERVER_NAME, '--scope', 'user'];
export const addArgs = (url: string, token: string) => ['mcp', 'add', '--transport', 'http', '--scope', 'user', SERVER_NAME, url, '--header', `Authorization: Bearer ${token}`];

const quote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, '\\$1')}"`);
/** The same command as text, to copy. */
export const addCommand = (url: string, token: string) => ['claude', ...addArgs(url, token)].map(quote).join(' ');

/** Adds Kite to Claude Code, replacing an older entry. True when Claude Code took it. */
export async function register(cli: string, run: Runner, url: string, token: string): Promise<boolean> {
  await run(cli, removeArgs); // not there yet is fine
  return (await run(cli, addArgs(url, token))).code === 0;
}

export async function unregister(cli: string, run: Runner): Promise<void> {
  await run(cli, removeArgs);
}
