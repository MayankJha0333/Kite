import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClaudeStatus } from '@shared/claude';
import { addArgs, addCommand, findClaude, removeArgs, type Runner } from '../../src/main/claude/cli';
import { parseConfig } from '../../src/main/claude/config';
import { ClaudeService } from '../../src/main/claude/service';

const running: ClaudeService[] = [];
afterEach(async () => {
  while (running.length) await running.pop()!.stop();
});

function setup(o: { cli?: string | null; addFails?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kite-claude-'));
  const calls: { file: string; args: string[] }[] = [];
  const run: Runner = async (file, args) => {
    calls.push({ file, args });
    return { code: args[1] === 'add' && o.addFails ? 1 : 0, stdout: '', stderr: '' };
  };
  const pushed: ClaudeStatus[] = [];
  const configPath = join(dir, 'claude.json');
  const make = () => {
    const svc = new ClaudeService({ configPath, run, tools: [], push: (s) => pushed.push(s), cliOverride: o.cli === null ? '/nowhere/claude' : '/fake/claude', exists: (p) => (o.cli === null ? false : p === '/fake/claude') });
    running.push(svc);
    return svc;
  };
  return { make, calls, pushed, configPath };
}
const on = (s: ClaudeStatus) => {
  if (s.state !== 'on') throw new Error('expected on');
  return s;
};

describe('Claude setup', () => {
  it('turns on, then removes any old entry and adds Kite with the CLI, as separate arguments', async () => {
    const t = setup();
    const svc = t.make();
    const s = on(await svc.act('setup'));
    const cfg = JSON.parse(readFileSync(t.configPath, 'utf8'));
    expect(cfg.token).toMatch(/^[0-9a-f]{64}$/);
    expect(s.url).toBe(`http://127.0.0.1:${cfg.port}/mcp`);
    expect(s.cli).toBe('added');
    expect(t.calls).toEqual([
      { file: '/fake/claude', args: ['mcp', 'remove', 'kite', '--scope', 'user'] },
      { file: '/fake/claude', args: ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'kite', s.url, '--header', `Authorization: Bearer ${cfg.token}`] },
    ]);
    expect(t.calls[0].args).toEqual(removeArgs);
    expect(t.calls[1].args).toEqual(addArgs(s.url, cfg.token));
    expect(statSync(t.configPath).mode & 0o777).toBe(0o600);
  });

  it('when Claude Code is not found, says so and gives the command to copy', async () => {
    const t = setup({ cli: null });
    const s = on(await t.make().act('setup'));
    expect(s.cli).toBe('missing');
    expect(s.addCommand).toMatch(/^claude mcp add --transport http --scope user kite http:\/\/127\.0\.0\.1:\d+\/mcp --header "Authorization: Bearer [0-9a-f]{64}"$/);
    expect(t.calls).toEqual([]);
  });

  it('when claude mcp add fails, it is found but not added', async () => {
    const t = setup({ addFails: true });
    expect(on(await t.make().act('setup')).cli).toBe('found');
  });

  it('is the same on a second click: same port and key, one server', async () => {
    const t = setup();
    const svc = t.make();
    const a = on(await svc.act('setup'));
    const b = on(await svc.act('setup'));
    expect(b.url).toBe(a.url);
    expect(b.addCommand).toBe(a.addCommand);
  });

  it('a new key replaces the old one in the server and in Claude Code', async () => {
    const t = setup();
    const svc = t.make();
    const a = on(await svc.act('setup'));
    const b = on(await svc.act('rotate'));
    expect(b.addCommand).not.toBe(a.addCommand);
    const token = (c: string) => /Bearer ([0-9a-f]+)/.exec(c)![1];
    const call = (tok: string) => fetch(a.url, { method: 'POST', headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }).then((r) => r.status);
    expect(await call(token(a.addCommand))).toBe(401);
    expect(await call(token(b.addCommand))).toBe(200);
    expect(t.calls.at(-1)!.args).toEqual(addArgs(b.url, token(b.addCommand)));
  });

  it('turning off stops the server and removes Kite from Claude Code', async () => {
    const t = setup();
    const svc = t.make();
    const a = on(await svc.act('setup'));
    t.calls.length = 0;
    expect(await svc.act('off')).toEqual({ state: 'off' });
    expect(t.calls).toEqual([{ file: '/fake/claude', args: ['mcp', 'remove', 'kite', '--scope', 'user'] }]);
    await expect(fetch(a.url, { method: 'POST' })).rejects.toThrow();
  });

  it('comes back on at launch with the same port and key, and says when Claude last called', async () => {
    const t = setup();
    const first = t.make();
    const a = on(await first.act('setup'));
    await first.stop();
    const again = t.make();
    expect(again.status()).toEqual({ state: 'off' });
    await again.start();
    const b = on(again.status());
    expect(b.url).toBe(a.url);
    expect(b.addCommand).toBe(a.addCommand);
    expect(b.lastCallAt).toBeNull();
  });
});

describe('finding Claude Code', () => {
  const noRun: Runner = async () => ({ code: 1, stdout: '', stderr: '' });
  it('looks in the usual places first, in order', async () => {
    expect(await findClaude({ run: noRun, home: '/h', exists: (p) => p === '/opt/homebrew/bin/claude' || p === '/usr/local/bin/claude' })).toBe('/opt/homebrew/bin/claude');
    expect(await findClaude({ run: noRun, home: '/h', exists: (p) => p === '/h/.local/bin/claude' || p === '/usr/local/bin/claude' })).toBe('/h/.local/bin/claude');
  });
  it('then asks the login shell, since an app started from the Dock has a thin PATH', async () => {
    const seen: string[][] = [];
    const run: Runner = async (file, args) => (seen.push([file, ...args]), { code: 0, stdout: '/somewhere/bin/claude\n', stderr: '' });
    expect(await findClaude({ run, home: '/h', exists: (p) => p === '/bin/zsh' || p === '/somewhere/bin/claude' })).toBe('/somewhere/bin/claude');
    expect(seen).toEqual([['/bin/zsh', '-lc', 'command -v claude']]);
    expect(await findClaude({ run: noRun, home: '/h', exists: () => false })).toBeNull();
  });
});

describe('the saved connection', () => {
  it('accepts what Kite wrote and nothing else', () => {
    const ok = { enabled: true, port: 4000, token: 'a'.repeat(64) };
    expect(parseConfig(ok)).toEqual(ok);
    expect(parseConfig({ ...ok, token: 'short' })).toBeNull();
    expect(parseConfig({ ...ok, port: -1 })).toBeNull();
    expect(parseConfig({ ...ok, port: 'x' })).toBeNull();
    expect(parseConfig(null)).toBeNull();
    expect(parseConfig({ ...ok, enabled: 'yes' })?.enabled).toBe(false);
  });
  it('quotes the copyable command', () => {
    expect(addCommand('http://127.0.0.1:1/mcp', 'k')).toBe('claude mcp add --transport http --scope user kite http://127.0.0.1:1/mcp --header "Authorization: Bearer k"');
  });
});
