// Claude's Space, in the real app: set it up from Settings (with a fake `claude` command, so nothing
// of the real Claude Code setup is touched), then drive it over HTTP the way Claude Code does.

import { test, expect, type Page } from '@playwright/test';
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, MOD } from './harness';

const FIXTURE = `<!doctype html><title>Claude Fixture</title><body>
<h1>Claude Fixture</h1>
<button id="b" onclick="document.getElementById('out').textContent='clicked '+(++n)">Press me</button>
<label for="name">Your name</label><input id="name">
<form onsubmit="event.preventDefault();document.getElementById('out').textContent='sent '+document.getElementById('q').value"><input id="q" aria-label="Search"></form>
<a id="blank" href="/two" target="_blank">New window</a>
<p id="out">idle</p><p id="echo"></p>
<div style="height:300px;background:#c2187a;color:#fff">magenta block</div>
<div style="height:3000px"></div><p id="far">The far end</p>
<script>var n=0;document.getElementById('name').addEventListener('input',function(e){document.getElementById('echo').textContent='hello '+e.target.value})</script>`;

let server: Server;
let base = '';
test.beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(req.url?.startsWith('/two') ? '<title>Second</title><h1>Second page</h1>' : FIXTURE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(() => server.close());

/** A stand-in for the `claude` command: writes down the arguments it was run with. */
function fakeClaude() {
  const dir = mkdtempSync(join(tmpdir(), 'kite-fake-claude-'));
  const bin = join(dir, 'claude');
  const log = join(dir, 'log.txt');
  writeFileSync(bin, '#!/bin/sh\nprintf "%s\\n" "--" "$@" >> "$KITE_CLAUDE_LOG"\n');
  chmodSync(bin, 0o755);
  writeFileSync(log, '');
  return { bin, log, runs: () => readFileSync(log, 'utf8').split('--\n').filter(Boolean).map((r) => r.trimEnd().split('\n')) };
}

class Mcp {
  private n = 0;
  constructor(public url: string, public token: string) {}
  raw(body: unknown, headers: Record<string, string> = {}) {
    return fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });
  }
  async rpc(method: string, params?: unknown) {
    const r = await this.raw({ jsonrpc: '2.0', id: ++this.n, method, params }, { authorization: `Bearer ${this.token}` });
    return (await r.json()) as { result?: any; error?: { code: number; message: string } };
  }
  async call(name: string, args: Record<string, unknown> = {}) {
    const r = await this.rpc('tools/call', { name, arguments: args });
    const result = r.result as { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
    return { ...result, text: result.content.map((c) => c.text ?? '').join('\n') };
  }
}

const space = (win: Page) => win.getByTestId('space-name');

/** Does a PNG (base64) hold magenta from the fixture's block? Decoded in the page, so no new dependencies. */
const hasMagenta = (win: Page, b64: string) =>
  win.evaluate(async (data) => {
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], { type: 'image/png' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const x = c.getContext('2d')!;
    x.drawImage(bmp, 0, 0);
    const px = x.getImageData(0, 0, bmp.width, bmp.height).data;
    const colours = new Set<number>();
    let magenta = 0;
    for (let i = 0; i < px.length; i += 4 * 7) {
      colours.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
      if (Math.abs(px[i] - 0xc2) < 12 && Math.abs(px[i + 1] - 0x18) < 12 && Math.abs(px[i + 2] - 0x7a) < 12) magenta++;
    }
    return { width: bmp.width, height: bmp.height, colours: colours.size, magenta };
  }, b64);

test('set up Claude in Settings, then use its Space over MCP without leaving yours', async () => {
  const cli = fakeClaude();
  const env = { KITE_TEST_QUIET: '1', KITE_CLAUDE_CLI: cli.bin, KITE_CLAUDE_LOG: join(cli.bin, '..', 'log.txt') };
  const { app, win, userData } = await launch(undefined, [], env);
  const shots = process.env.KITE_SHOTS;

  // Off: the one sentence and the button. The command bar's "Set up Claude…" lands here.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('shortcut', 'claudeSetup'));
  await expect(win.getByTestId('claude-group')).toContainText('Give Claude its own Space. Claude Code can open, read and use the tabs there, and nothing else in Kite.');
  if (shots) {
    await win.waitForTimeout(900); // the panel finishes sliding in
    await win.getByTestId('claude-group').screenshot({ path: join(shots, 'claude-off.png') });
  }
  await expect(space(win)).toHaveText('Home');

  await win.getByTestId('claude-setup').click();
  await expect(win.getByTestId('claude-added')).toBeVisible({ timeout: 15000 });
  if (shots) await win.getByTestId('claude-group').screenshot({ path: join(shots, 'claude-on.png') });
  await expect(space(win)).toHaveText('Home'); // setting up does not take you to Claude's Space

  // The CLI was run as separate arguments: remove, then add with the key.
  const runs = cli.runs();
  const cfg = JSON.parse(readFileSync(join(userData, 'claude.json'), 'utf8'));
  expect(statSync(join(userData, 'claude.json')).mode & 0o777).toBe(0o600);
  const url = `http://127.0.0.1:${cfg.port}/mcp`;
  expect(runs).toEqual([
    ['mcp', 'remove', 'kite', '--scope', 'user'],
    ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'kite', url, '--header', `Authorization: Bearer ${cfg.token}`],
  ]);

  const mcp = new Mcp(url, cfg.token);
  // The door is locked: no key, a wrong key, or a web page's Origin.
  expect((await mcp.raw({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
  expect((await mcp.raw({ jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: 'Bearer nope' })).status).toBe(401);
  expect((await mcp.raw({ jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: `Bearer ${cfg.token}`, origin: 'https://evil.example' })).status).toBe(403);
  expect((await mcp.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result.serverInfo.name).toBe('kite');
  const names = (await mcp.rpc('tools/list')).result.tools.map((t: { name: string }) => t.name);
  expect(names).toEqual(['list_tabs', 'open_tab', 'close_tab', 'navigate', 'snapshot', 'click', 'type', 'press_key', 'scroll', 'screenshot', 'evaluate', 'wait_for']);

  // A tab of the user's own, which Claude must not reach.
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(`${base}/two`);
  await win.getByTestId('cb-input').press('Enter');
  await expect(win.locator('[data-title="Second"]')).toHaveCount(1, { timeout: 15000 });
  const homeRow = await win.locator('[data-testid^="row-"]').first().getAttribute('data-testid');
  const homeTab = homeRow!.slice(4);

  // Open a page in Claude's Space while staying in Home.
  expect((await mcp.call('list_tabs')).text).toContain('No tabs are open');
  const opened = await mcp.call('open_tab', { url: `${base}/` });
  expect(opened.isError).toBeFalsy();
  const tabId = /Opened tab (\S+)\./.exec(opened.text)![1];
  expect(opened.text).toContain('Title: Claude Fixture');
  expect(opened.text).toContain('# Claude Fixture');
  expect(opened.text).toMatch(/\[\d+\] button "Press me"/);
  await expect(space(win)).toHaveText('Home');
  await expect(win.locator('[data-title="Second"]')).toHaveCount(1); // still the user's tab on screen
  await expect(win.locator('[data-testid^="row-"]')).toHaveCount(1); // nothing was added to Home
  expect(JSON.parse((await mcp.call('list_tabs')).text.split('\n')[0])).toMatchObject({ tabId, title: 'Claude Fixture' });

  // Click by ref.
  const ref = (text: string, what: RegExp) => Number(what.exec(text)![1]);
  const clicked = await mcp.call('click', { tabId, ref: ref(opened.text, /\[(\d+)\] button "Press me"/) });
  expect(clicked.text).toContain('clicked 1');
  // Type into a field, replacing what is there, then into a form and submit.
  const typed = await mcp.call('type', { tabId, ref: ref(opened.text, /\[(\d+)\] textbox "Your name"/), text: 'Ada' });
  expect(typed.isError).toBeFalsy();
  expect((await mcp.call('evaluate', { tabId, expression: 'document.getElementById("echo").textContent' })).text).toBe('"hello Ada"');
  await mcp.call('type', { tabId, ref: ref(opened.text, /\[(\d+)\] textbox "Your name"/), text: 'Bo' });
  expect((await mcp.call('evaluate', { tabId, expression: 'document.getElementById("name").value' })).text).toBe('"Bo"');
  const sent = await mcp.call('type', { tabId, ref: ref(opened.text, /\[(\d+)\] textbox "Search"/), text: 'kites', submit: true });
  expect(sent.text).toContain('sent kites');
  // Keys, scrolling and waiting.
  expect((await mcp.call('press_key', { tabId, key: 'Control+a' })).isError).toBeFalsy();
  const scrolled = await mcp.call('scroll', { tabId, direction: 'down' });
  expect(scrolled.text).toMatch(/Scrolled to [1-9]\d* of/);
  expect((await mcp.call('wait_for', { tabId, text: 'THE FAR END', timeoutMs: 3000 })).isError).toBeFalsy();
  expect((await mcp.call('wait_for', { tabId, text: 'never here', timeoutMs: 300 })).isError).toBe(true);
  // A click that opens a new window lands in Claude's Space too, not in Home.
  const blank = await mcp.call('click', { tabId, ref: ref((await mcp.call('snapshot', { tabId })).text, /\[(\d+)\] link "New window"/) });
  expect(blank.isError).toBeFalsy();
  await expect.poll(async () => (await mcp.call('list_tabs')).text.split('\n').length, { timeout: 10000 }).toBe(2);
  await expect(space(win)).toHaveText('Home');
  await expect(win.locator('[data-testid^="row-"]')).toHaveCount(1);
  // Navigate in the tab.
  const nav = await mcp.call('navigate', { tabId, url: `${base}/two` });
  expect(nav.text).toContain('Second page');
  expect((await mcp.call('navigate', { tabId, action: 'back' })).text).toContain('Claude Fixture');

  // A screenshot of a tab nobody is looking at is a real picture of it.
  await mcp.call('scroll', { tabId, ref: ref((await mcp.call('snapshot', { tabId })).text, /\[(\d+)\] button "Press me"/) });
  const shot = await mcp.call('screenshot', { tabId });
  expect(shot.isError, shot.text).toBeFalsy();
  const png = shot.content[0] as unknown as { type: string; data: string; mimeType: string };
  expect(png.mimeType).toBe('image/png');
  const look = await hasMagenta(win, png.data);
  expect(look.width).toBeGreaterThan(200);
  expect(look.colours).toBeGreaterThan(3);
  expect(look.magenta).toBeGreaterThan(0);

  // Tabs outside Claude's Space are refused, the user's own and made-up ones alike.
  for (const id of [homeTab, 'tab_nope']) {
    for (const [name, args] of [['snapshot', {}], ['click', { ref: 1 }], ['type', { ref: 1, text: 'x' }], ['press_key', { key: 'a' }], ['scroll', { direction: 'down' }], ['screenshot', {}], ['evaluate', { expression: '1' }], ['navigate', { url: 'https://example.com' }], ['wait_for', { text: 'x' }], ['close_tab', {}]] as const) {
      const r = await mcp.call(name, { tabId: id, ...args });
      expect(r.isError, `${name} ${id}`).toBe(true);
      expect(r.text).toBe("That tab isn't in the Claude Space.");
    }
  }
  await expect(win.locator('[data-title="Second"]')).toHaveCount(1); // the user's tab is untouched
  await expect(space(win)).toHaveText('Home');

  // Settings shows when Claude last used it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('shortcut', 'claudeSetup'));
  await expect(win.getByTestId('claude-last')).toHaveText('just now');

  // Closing a Claude tab leaves the user's alone.
  const extra = (await mcp.call('list_tabs')).text.split('\n').map((l) => JSON.parse(l).tabId).find((id: string) => id !== tabId);
  expect((await mcp.call('close_tab', { tabId: extra })).isError).toBeFalsy();
  expect((await mcp.call('list_tabs')).text.split('\n')).toHaveLength(1);
  await app.close();

  // After a restart, the same key works and a tab nobody has loaded this run wakes when Claude uses it.
  const again = await launch(userData, [], env);
  const cfg2 = JSON.parse(readFileSync(join(userData, 'claude.json'), 'utf8'));
  expect(cfg2.token).toBe(cfg.token);
  expect(cfg2.port).toBe(cfg.port);
  const mcp2 = new Mcp(`http://127.0.0.1:${cfg2.port}/mcp`, cfg2.token);
  await expect.poll(async () => (await mcp2.call('list_tabs')).text, { timeout: 10000 }).toContain(tabId);
  const woke = await mcp2.call('snapshot', { tabId });
  expect(woke.isError).toBeFalsy();
  expect(woke.text).toContain('Title: Claude Fixture');
  await expect(again.win.getByTestId('space-name')).toHaveText('Home');

  // A new key cuts off the old one; Turn off stops the server and removes Kite from Claude Code.
  await again.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('shortcut', 'claudeSetup'));
  await again.win.getByTestId('claude-rotate').click();
  await expect.poll(() => mcp2.rpc('ping').then((r) => r.result, () => 'down')).not.toEqual({});
  const cfg3 = JSON.parse(readFileSync(join(userData, 'claude.json'), 'utf8'));
  expect(cfg3.token).not.toBe(cfg.token);
  await expect.poll(() => cli.runs().at(-1)).toEqual(['mcp', 'add', '--transport', 'http', '--scope', 'user', 'kite', url, '--header', `Authorization: Bearer ${cfg3.token}`]);
  await again.win.getByTestId('claude-off').click();
  await expect(again.win.getByTestId('claude-setup')).toBeVisible({ timeout: 10000 });
  await expect.poll(() => cli.runs().at(-1)).toEqual(['mcp', 'remove', 'kite', '--scope', 'user']);
  await expect(fetch(url, { method: 'POST' })).rejects.toThrow();
  await again.app.close();
});
