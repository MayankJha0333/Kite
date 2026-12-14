import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, MOD } from './harness';

let site: Server;
let port = 0;
const url = (p = '/') => `http://127.0.0.1:${port}${p}`;
let app: ElectronApplication;
let win: Page;
let userData = '';
let kiteId = '';
let eid = '';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  site = createServer((req, res) => {
    if (req.url?.startsWith('/file')) {
      res.setHeader('content-type', 'application/octet-stream');
      res.setHeader('content-disposition', 'attachment; filename="fixture.txt"');
      return res.end(Buffer.alloc(2048, 7));
    }
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="fr"><title>Apis ${req.url}</title><h1>Site ${req.url}</h1>`);
  });
  await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
  port = (site.address() as { port: number }).port;
  ({ app, win, userData } = await launch(undefined, [], { KITE_TEST_QUIET: '1', KITE_DOWNLOADS: mkdtempSync(join(tmpdir(), 'kite-apis-downloads-')) }));
});
test.afterAll(async () => {
  await app?.close();
  site?.close();
});

const main = <T>(body: string, arg?: unknown): Promise<T> =>
  app.evaluate(
    async ({ webContents }, [code, a]) => {
      const t = (globalThis as any).__kiteTest;
      const pages = webContents.getAllWebContents().filter((w) => w.getType() === 'webview');
      return new Function('t', 'pages', 'arg', `return (async () => { ${code} })()`)(t, pages, a);
    },
    [body, arg] as const,
  ) as Promise<T>;

const inExt = <T>(js: string): Promise<T> =>
  app.evaluate(
    async ({ BrowserWindow, session }, [id, code]) => {
      const g = globalThis as any;
      if (!g.__apisWin || g.__apisWin.isDestroyed()) {
        g.__apisWin = new BrowserWindow({ show: false, webPreferences: { session: session.fromPartition('persist:kite'), sandbox: true, contextIsolation: true } });
        await g.__apisWin.loadURL(`chrome-extension://${id}/page.html`);
      }
      return g.__apisWin.webContents.executeJavaScript(code);
    },
    [eid, js] as const,
  ) as Promise<T>;

const sw = async <T = any>(api: string, ...args: unknown[]): Promise<T> => {
  const r = await inExt<{ value?: T; error?: string }>(`chrome.runtime.sendMessage(${JSON.stringify({ api, args })})`);
  if (r.error) throw new Error(r.error);
  return r.value as T;
};
const swCallback = (api: string, ...args: unknown[]) => inExt<{ value: unknown; lastError: string | null }>(`chrome.runtime.sendMessage(${JSON.stringify({ callback: api, args })})`);
const events = () => inExt<{ name: string; args: any[] }[]>('chrome.runtime.sendMessage({ events: true })');
const eventsNamed = async (name: string) => (await events()).filter((e) => e.name === name);
const clearEvents = () => inExt('chrome.runtime.sendMessage({ clear: true })');

async function open(address: string) {
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(address);
  await win.getByTestId('cb-input').press('Enter');
}
/** Alt+Shift and a key, typed into the page on screen as the system would (Playwright's own keys skip before-input-event). */
const press = (key: string) =>
  main(
    `const page = pages.find((p) => p.getURL().startsWith('http'));
     for (const type of ['keyDown', 'keyUp']) page.sendInputEvent({ type, keyCode: arg, modifiers: ['alt', 'shift'] });`,
    key,
  );
const row = (title: string) => win.locator(`[data-testid^="row-"][data-title="${title}"]`);

test('the fixture installs and its worker starts', async () => {
  const preview = await main<{ token: string }>('return t.extensions().previewFolder(arg)', join(process.cwd(), 'tests/fixtures/ext-apis'));
  await main('await t.extensions().confirm(arg)', preview.token);
  const [ext] = await main<{ id: string; error?: string }[]>('return t.extensions().list()');
  expect(ext.error).toBeUndefined();
  kiteId = ext.id;
  eid = await main<string>('return t.extensions().engineIdOf(arg)', kiteId);
  expect(eid).toMatch(/^[a-p]{32}$/);
  await expect.poll(() => events().then(() => true).catch(() => false), { timeout: 15000 }).toBe(true);
});

test('chrome.alarms: kept by Kite, listed, cleared, and onAlarm goes off', async () => {
  await sw('alarms.create', 'soon', { delayInMinutes: 0.01 });
  await sw('alarms.create', 'later', { delayInMinutes: 30, periodInMinutes: 60 });
  const all = await sw<{ name: string; periodInMinutes?: number }[]>('alarms.getAll');
  expect(all.map((a) => a.name).sort()).toEqual(['later', 'soon']);
  expect((await sw<{ periodInMinutes: number }>('alarms.get', 'later')).periodInMinutes).toBe(60);
  await expect.poll(async () => (await eventsNamed('alarms.onAlarm')).map((e) => e.args[0].name), { timeout: 10000 }).toContain('soon');
  expect((await sw<{ name: string }[]>('alarms.getAll')).map((a) => a.name)).toEqual(['later']);
  expect(await sw('alarms.clear', 'nope')).toBe(false);
  expect(await sw('alarms.clearAll')).toBe(true);
  expect(await sw('alarms.getAll')).toEqual([]);
  await expect(sw('alarms.create', 'bad', { when: Date.now(), delayInMinutes: 1 })).rejects.toThrow(/both when and delayInMinutes/);
});

test('native messaging: a host registered for the extension answers, by message and by port; Chrome’s errors otherwise', async () => {
  const dir = join(userData, 'NativeMessagingHosts');
  mkdirSync(dir, { recursive: true });
  const script = join(dir, 'fixture-host.cjs');
  writeFileSync(
    script,
    `const out = (m) => { const b = Buffer.from(JSON.stringify(m)); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); process.stdout.write(Buffer.concat([h, b])); };
let buf = Buffer.alloc(0);
process.stdin.on('data', (c) => {
  buf = Buffer.concat([buf, c]);
  while (buf.length >= 4) {
    const n = buf.readUInt32LE(0);
    if (buf.length < 4 + n) break;
    const m = JSON.parse(buf.subarray(4, 4 + n).toString());
    buf = buf.subarray(4 + n);
    if (m && m.exit) process.exit(0);
    out(m && m.big === true ? { big: 'x'.repeat(300000) } : { echo: m, origin: process.argv[2] });
  }
});
process.stdin.on('end', () => process.exit(0));
`,
  );
  const host = join(dir, 'fixture-host.sh');
  writeFileSync(host, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(host, 0o755);
  writeFileSync(join(dir, 'com.kite.fixture.json'), JSON.stringify({ name: 'com.kite.fixture', description: 'Fixture', path: host, type: 'stdio', allowed_origins: [`chrome-extension://${eid}/`] }));
  writeFileSync(join(dir, 'com.kite.other.json'), JSON.stringify({ name: 'com.kite.other', description: 'Not for it', path: host, type: 'stdio', allowed_origins: ['chrome-extension://abcdefghijklmnopabcdefghijklmnop/'] }));

  expect(await sw('runtime.sendNativeMessage', 'com.kite.fixture', { hi: 'héllo ✓' })).toEqual({ echo: { hi: 'héllo ✓' }, origin: `chrome-extension://${eid}/` });
  expect((await sw<{ big: string }>('runtime.sendNativeMessage', 'com.kite.fixture', { big: true })).big).toHaveLength(300000);
  await expect(sw('runtime.sendNativeMessage', 'com.kite.none', {})).rejects.toThrow('Specified native messaging host not found.');
  await expect(sw('runtime.sendNativeMessage', 'com.kite.other', {})).rejects.toThrow('Access to the specified native messaging host is forbidden.');
  expect((await swCallback('runtime.sendNativeMessage', 'com.kite.none', {})).lastError).toBe('Specified native messaging host not found.');

  const viaPort = (native: string, send: unknown[], expectCount?: number) => inExt<{ got: unknown[]; disconnected: string | null }>(`chrome.runtime.sendMessage(${JSON.stringify({ native, send, expect: expectCount })})`);
  const both = await viaPort('com.kite.fixture', [1, 'two', { three: 3 }], 3);
  expect(both.got).toEqual([1, 'two', { three: 3 }].map((m) => ({ echo: m, origin: `chrome-extension://${eid}/` })));
  expect(both.disconnected).toBeNull();
  expect(await viaPort('com.kite.fixture', [{ exit: true }])).toEqual({ got: [], disconnected: 'Native host has exited.' });
  expect(await viaPort('com.kite.none', ['x'])).toEqual({ got: [], disconnected: 'Specified native messaging host not found.' });
  await expect.poll(() => main<number>('return t.nativePorts()')).toBe(0);
});

test('commands: suggested keys are set up, listed by getAll, changeable, and pressing them fires the command', async () => {
  const mac = process.platform === 'darwin';
  const text = (k: string) => (mac ? `⌥⇧${k}` : `Alt+Shift+${k}`);
  expect(await sw('commands.getAll')).toEqual([
    { name: '_execute_action', description: 'Activate the extension', shortcut: text('Y') },
    { name: 'fixture-command', description: 'Fixture command', shortcut: text('U') },
    { name: 'unbound-command', description: 'No key', shortcut: '' },
  ]);

  await open(url('/commands'));
  await expect(row('Apis /commands')).toBeVisible();
  await clearEvents();
  await press('U');
  await expect.poll(async () => (await eventsNamed('commands.onCommand')).map((e) => e.args[0]), { timeout: 5000 }).toEqual(['fixture-command']);
  const [fired] = await eventsNamed('commands.onCommand');
  expect(fired.args[1]).toMatchObject({ url: url('/commands'), active: true });
  await press('Y');
  await expect.poll(async () => (await eventsNamed('action.onClicked')).map((e) => e.args[0].url), { timeout: 5000 }).toEqual([url('/commands')]);

  await main('t.extensions().setShortcut(arg[0], "unbound-command", "alt+shift+j")', [kiteId]);
  await expect(main('t.extensions().setShortcut(arg[0], "fixture-command", "mod+t")', [kiteId])).rejects.toThrow(/already used/);
  await main('t.extensions().setShortcut(arg[0], "fixture-command", "")', [kiteId]);
  const now = await sw<{ name: string; shortcut: string }[]>('commands.getAll');
  expect(Object.fromEntries(now.map((c) => [c.name, c.shortcut]))).toEqual({ _execute_action: text('Y'), 'fixture-command': '', 'unbound-command': text('J') });
  await clearEvents();
  await press('U');
  await press('J');
  await expect.poll(async () => (await eventsNamed('commands.onCommand')).map((e) => e.args[0]), { timeout: 5000 }).toEqual(['unbound-command']);
});

test('tabs: the sidebar is the tab strip, and extensions move, pin, group, sleep and close its tabs', async () => {
  const titles = (list: 'pinned-list' | 'today-list') => win.getByTestId(list).locator('[data-testid^="row-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-title')));
  type T = { id: number; index: number; title: string; url: string; pinned: boolean; groupId: number; discarded: boolean; status: string };
  const strip = () => sw<T[]>('tabs.query', { currentWindow: true });
  const tab = async (title: string) => (await strip()).find((t) => t.title === title)!;
  for (const p of ['/p1', '/p2', '/p3']) {
    await open(url(p));
    await expect(row(`Apis ${p}`)).toBeVisible();
  }

  const all = await strip();
  expect(all.map((t) => t.index)).toEqual(all.map((_, i) => i));
  expect(all.filter((t) => !t.pinned).map((t) => t.title)).toEqual(await titles('today-list'));
  const [active] = await sw<T[]>('tabs.query', { active: true, currentWindow: true });
  expect(active.title).toBe('Apis /p3');
  expect(active.index).toBe(all.find((t) => t.title === 'Apis /p3')!.index);
  expect((await sw<T[]>('tabs.query', { url: 'http://127.0.0.1/p2*' })).map((t) => t.title)).toEqual(['Apis /p2']);
  expect((await sw<T>('tabs.get', active.id)).title).toBe('Apis /p3');
  await expect(sw('tabs.get', 999999)).rejects.toThrow('No tab with id: 999999.');

  const a = await tab('Apis /p1');
  await clearEvents();
  expect((await sw<T>('tabs.update', a.id, { pinned: true })).pinned).toBe(true);
  await expect.poll(() => titles('pinned-list')).toContain('Apis /p1');
  await expect.poll(async () => (await eventsNamed('tabs.onUpdated')).some((e) => e.args[0] === a.id && e.args[1].pinned === true)).toBe(true);

  const c = await tab('Apis /p3');
  const last = (await strip()).length - 1;
  expect((await sw<T>('tabs.move', c.id, { index: -1 })).index).toBe(last);
  await expect.poll(async () => (await titles('today-list')).at(-1)).toBe('Apis /p3');
  await expect.poll(async () => (await eventsNamed('tabs.onMoved')).some((e) => e.args[0] === c.id && e.args[1].toIndex === last)).toBe(true);

  const b = await tab('Apis /p2');
  const group = await sw<number>('tabs.group', { tabIds: [b.id, c.id] });
  await sw('tabGroups.update', group, { title: 'Fixture group' });
  await expect(row('Fixture group')).toBeVisible();
  expect((await strip()).filter((t) => t.groupId === group).map((t) => t.title).sort()).toEqual(['Apis /p2', 'Apis /p3']);
  expect(await sw('tabGroups.get', group)).toMatchObject({ id: group, title: 'Fixture group', collapsed: false });
  await expect.poll(async () => (await eventsNamed('tabGroups.onCreated')).length).toBeGreaterThan(0);
  await sw('tabs.ungroup', [b.id, c.id]);
  await expect(row('Fixture group')).toHaveCount(0);
  expect(await sw('tabGroups.query', { title: 'Fixture group' })).toEqual([]);

  const slept = await sw<T>('tabs.discard', b.id);
  expect(slept).toMatchObject({ discarded: true, status: 'unloaded', title: 'Apis /p2', url: url('/p2') });
  const woke = await sw<T>('tabs.update', slept.id, { active: true });
  expect(woke.discarded).toBe(false);
  expect((await sw<T>('tabs.get', slept.id)).id).toBe(woke.id);

  const copy = await sw<T>('tabs.duplicate', c.id);
  expect(copy.url).toBe(url('/p3'));
  await expect.poll(async () => (await strip()).filter((t) => t.url === url('/p3')).length).toBe(2);
  await sw('tabs.remove', copy.id);
  await expect.poll(async () => (await strip()).filter((t) => t.url === url('/p3')).length).toBe(1);

  expect(await sw<string>('tabs.captureVisibleTab', null, { format: 'png' })).toMatch(/^data:image\/png;base64,/);
  expect(await sw('tabs.detectLanguage')).toBe('fr');
});

test('history, top sites, recently closed tabs and bookmarks are Kite’s own', async () => {
  type H = { url: string; title: string; visitCount: number };
  await clearEvents();
  await open(url('/visited'));
  await expect(row('Apis /visited')).toBeVisible();

  await expect.poll(async () => (await sw<H[]>('history.search', { text: 'visited' }))[0]?.title).toBe('Apis /visited');
  expect((await sw<H[]>('history.search', { text: 'visited' }))[0]).toMatchObject({ url: url('/visited') });
  await expect.poll(async () => (await eventsNamed('history.onVisited')).some((e) => e.args[0].url === url('/visited'))).toBe(true);
  expect((await sw<H[]>('topSites.get')).some((t) => t.url.startsWith(url('/')))).toBe(true);
  await sw('history.deleteUrl', { url: url('/visited') });
  expect(await sw('history.search', { text: 'visited' })).toEqual([]);
  await expect.poll(async () => (await eventsNamed('history.onVisitRemoved')).some((e) => e.args[0].urls.includes(url('/visited')))).toBe(true);

  const [visited] = await sw<{ id: number }[]>('tabs.query', { url: 'http://127.0.0.1/visited' });
  await sw('tabs.remove', visited.id);
  await expect(row('Apis /visited')).toHaveCount(0);
  const [last] = await sw<{ tab: { sessionId: string; url: string } }[]>('sessions.getRecentlyClosed', { maxResults: 1 });
  expect(last.tab.url).toBe(url('/visited'));
  await sw('sessions.restore', last.tab.sessionId);
  await expect(row('Apis /visited')).toBeVisible();

  type B = { id: string; title: string; url?: string; children?: B[] };
  const [tree] = await sw<B[]>('bookmarks.getTree');
  expect(tree.children!.map((c) => c.title)).toEqual(['Bookmarks bar', 'Other bookmarks']);
  const space = tree.children![0].children![0];
  expect(space.children!.some((n) => n.url === url('/p1'))).toBe(true);
  const made = await sw<B>('bookmarks.create', { parentId: space.id, title: 'Made by fixture', url: url('/made') });
  await expect(win.getByTestId('pinned-list').locator('[data-title="Made by fixture"]')).toBeVisible();
  await expect.poll(async () => (await eventsNamed('bookmarks.onCreated')).some((e) => e.args[0] === made.id)).toBe(true);
  expect((await sw<B[]>('bookmarks.search', 'made by')).map((n) => n.id)).toEqual([made.id]);
  await sw('bookmarks.update', made.id, { title: 'Renamed by fixture' });
  await expect(row('Renamed by fixture')).toBeVisible();
  await sw('bookmarks.remove', made.id);
  await expect(row('Renamed by fixture')).toHaveCount(0);
  await expect(sw('bookmarks.get', made.id)).rejects.toThrow("Can't find bookmark for id.");
  await expect.poll(async () => (await eventsNamed('bookmarks.onRemoved')).some((e) => e.args[0] === made.id)).toBe(true);
});

test('downloads: Kite’s own downloads, with Chrome’s ids and events', async () => {
  type D = { id: number; url: string; filename: string; state: string; bytesReceived: number; exists: boolean };
  await clearEvents();
  const id = await sw<number>('downloads.download', { url: url('/file'), filename: 'from-extension.txt' });
  expect(typeof id).toBe('number');
  await expect.poll(async () => (await sw<D[]>('downloads.search', { id }))[0]?.state, { timeout: 10000 }).toBe('complete');
  const [done] = await sw<D[]>('downloads.search', { id });
  expect(done).toMatchObject({ url: url('/file'), bytesReceived: 2048, exists: true });
  expect(done.filename).toMatch(/from-extension\.txt$/);
  expect(existsSync(done.filename)).toBe(true);
  await expect.poll(async () => (await eventsNamed('downloads.onCreated')).some((e) => e.args[0].id === id)).toBe(true);
  await expect.poll(async () => (await eventsNamed('downloads.onChanged')).some((e) => e.args[0].id === id && e.args[0].state?.current === 'complete')).toBe(true);
  expect(await sw('downloads.erase', { id })).toEqual([id]);
  expect(await sw('downloads.search', { id })).toEqual([]);
  await expect.poll(async () => (await eventsNamed('downloads.onErased')).some((e) => e.args[0] === id)).toBe(true);
  await expect(sw('downloads.pause', id)).rejects.toThrow(`Invalid download id ${id}`);
});

test('the rest of Chrome: idle, system, privacy and proxy settings, the toolbar, menus, debugger, page capture, browsing data, speech', async () => {
  expect(['active', 'idle', 'locked']).toContain(await sw('idle.queryState', 60));
  expect((await sw<{ numOfProcessors: number }>('system.cpu.getInfo')).numOfProcessors).toBeGreaterThan(0);
  expect((await sw<{ capacity: number }>('system.memory.getInfo')).capacity).toBeGreaterThan(0);
  expect((await sw<{ isPrimary: boolean }[]>('system.display.getInfo')).some((d) => d.isPrimary)).toBe(true);
  expect(Array.isArray(await sw('tts.getVoices'))).toBe(true);
  expect(await sw('windows.getLastFocused')).toMatchObject({ type: 'normal' });
  expect((await sw<unknown[]>('windows.getAll')).length).toBe(1);
  expect(await inExt('browser === chrome && typeof browser.windows.getAll')).toBe('function');
  expect(await sw('runtime.requestUpdateCheck')).toEqual({ status: 'no_update' });
  const fonts = await sw<{ fontId: string; displayName: string }[]>('fontSettings.getFontList');
  expect(fonts.length).toBeGreaterThan(0);
  expect(fonts[0].fontId).toBe(fonts[0].displayName);

  const proxy = (v: unknown) => sw('proxy.settings.set', { value: v });
  await proxy({ mode: 'fixed_servers', rules: { singleProxy: { scheme: 'http', host: '127.0.0.1', port: 9 }, bypassList: ['localhost'] } });
  expect(await sw('proxy.settings.get', {})).toMatchObject({ value: { mode: 'fixed_servers' }, levelOfControl: 'controlled_by_this_extension' });
  const resolve = () => app.evaluate(({ session }) => session.fromPartition('persist:kite').resolveProxy('http://example.com/'));
  await expect.poll(resolve).toBe('PROXY 127.0.0.1:9');
  await sw('proxy.settings.clear', {});
  await expect.poll(resolve).toBe('DIRECT');
  expect(await sw('proxy.settings.get', {})).toMatchObject({ value: { mode: 'system' }, levelOfControl: 'controllable_by_this_extension' });

  await clearEvents();
  await sw('privacy.network.webRTCIPHandlingPolicy.set', { value: 'disable_non_proxied_udp' });
  expect(await sw('privacy.network.webRTCIPHandlingPolicy.get', {})).toMatchObject({ value: 'disable_non_proxied_udp' });
  await expect.poll(async () => (await eventsNamed('settings.onChange.privacy.network.webRTCIPHandlingPolicy')).length).toBeGreaterThan(0);
  await sw('privacy.network.webRTCIPHandlingPolicy.clear', {});

  await sw('action.disable');
  expect(await sw('action.isEnabled')).toBe(false);
  await expect.poll(async () => (await main<{ extensionId: string; enabled: boolean }[]>('return t.engine().actions()')).find((a) => a.extensionId === kiteId)?.enabled).toBe(false);
  await sw('action.enable');
  expect(await sw('action.isEnabled')).toBe(true);
  await sw('action.setBadgeTextColor', { color: '#00ff00' });
  expect(await sw('action.getBadgeTextColor', {})).toEqual([0, 255, 0, 255]);

  await sw('contextMenus.create', { id: 'fixture-item', title: 'Before', contexts: ['page'] });
  await sw('contextMenus.update', 'fixture-item', { title: 'After' });
  await expect(sw('contextMenus.update', 'no-such-item', { title: 'x' })).rejects.toThrow('Cannot find menu item with id no-such-item');

  const [shown] = await sw<{ id: number }[]>('tabs.query', { active: true, currentWindow: true });
  await sw('debugger.attach', { tabId: shown.id }, '1.3');
  await expect(sw('debugger.attach', { tabId: shown.id }, '1.3')).rejects.toThrow('Another debugger is already attached');
  expect(await sw('debugger.sendCommand', { tabId: shown.id }, 'Runtime.evaluate', { expression: '6 * 7', returnByValue: true })).toMatchObject({ result: { value: 42 } });
  await clearEvents();
  await sw('debugger.sendCommand', { tabId: shown.id }, 'Runtime.enable');
  await expect.poll(async () => (await eventsNamed('debugger.onEvent')).some((e) => e.args[1] === 'Runtime.executionContextCreated')).toBe(true);
  await sw('debugger.detach', { tabId: shown.id });
  await expect(sw('debugger.sendCommand', { tabId: shown.id }, 'Runtime.enable')).rejects.toThrow('Debugger is not attached');

  expect(await inExt<number>(`chrome.pageCapture.saveAsMHTML({ tabId: ${shown.id} }).then((b) => b.size)`)).toBeGreaterThan(100);

  expect((await sw<unknown[]>('history.search', { text: '', startTime: 0 })).length).toBeGreaterThan(0);
  await sw('browsingData.removeHistory', { since: 0 });
  expect(await sw('history.search', { text: '', startTime: 0 })).toEqual([]);
});

test('New Tab opens the page an extension puts in its place, and Kite’s own again once it is off', async () => {
  const page = `chrome-extension://${eid}/newtab.html`;
  const shown = () => main<string>(`return pages.find((p) => p.getURL() === arg)?.getTitle() ?? ''`, page);
  await win.getByTestId('btn-new-tab').click();
  await expect.poll(shown).toBe('Fixture New Tab');
  await expect(win.getByTestId('start-page')).toHaveCount(0);

  await main('await t.extensions().setEnabled(arg, false)', kiteId);
  await win.getByTestId('btn-new-tab').click();
  await expect(win.getByTestId('start-page')).toBeVisible();
  await main('await t.extensions().setEnabled(arg, true)', kiteId);
  await app.evaluate(() => (globalThis as any).__apisWin?.destroy());
});

test('omnibox: the extension’s keyword hands the command bar to it, and Enter runs its suggestion', async () => {
  await clearEvents();
  await win.keyboard.press(`${MOD}+t`);
  const input = win.getByTestId('cb-input');
  await input.pressSequentially('fx hello');
  await expect(win.getByTestId('cb-keyword')).toHaveText('Kite APIs Fixture');
  const rows = win.getByTestId('cb-result-extension');
  await expect(rows).toHaveText(['helloKite APIs Fixture', 'First for hello', 'Second']);
  await expect(rows.nth(1).locator('mark')).toHaveText('hello');
  expect((await eventsNamed('omnibox.onInputStarted')).length).toBe(1);
  await expect.poll(async () => (await eventsNamed('omnibox.onInputChanged')).at(-1)?.args).toEqual(['hello']);

  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(win.getByTestId('command-bar')).toHaveCount(0);
  await expect.poll(() => eventsNamed('omnibox.onInputEntered')).toEqual([{ name: 'omnibox.onInputEntered', args: ['hello one', 'newForegroundTab'] }]);
  expect(await eventsNamed('omnibox.onInputCancelled')).toEqual([]);

  await win.keyboard.press(`${MOD}+t`);
  await input.pressSequentially('fx bye');
  await expect(rows.first()).toBeVisible();
  await input.press('Escape');
  await expect.poll(async () => (await eventsNamed('omnibox.onInputCancelled')).length).toBe(1);
  await input.press('Escape');
});
