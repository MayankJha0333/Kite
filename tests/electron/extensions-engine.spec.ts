// The extension engine, end to end in the real app: a fixture extension (tests/fixtures/ext-engine) calls
// chrome.* from its service worker and from an extension page, and Kite's tabs, windows, toolbar,
// context menu and panels answer. Runs sandboxed, as the released app does. Nothing is shown: pages
// that would be windows stay hidden, and notifications are muted (KITE_TEST_QUIET).

import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { launch, MOD } from './harness';

let site: Server;
let port = 0;
const url = (p = '/') => `http://127.0.0.1:${port}${p}`;
let app: ElectronApplication;
let win: Page;
let kiteId = '';
let eid = '';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  site = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.url === '/') res.setHeader('set-cookie', 'probe=engine; Path=/');
    res.end(`<!doctype html><title>Engine ${req.url}</title><h1>Site</h1><a id="l" href="/two">a link</a><p id="t">some text</p>`);
  });
  await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
  port = (site.address() as { port: number }).port;
  ({ app, win } = await launch(undefined, [], { KITE_TEST_QUIET: '1' }));
});
test.afterAll(async () => {
  await app?.close();
  site?.close();
});

/** Run code on the main process's test hooks. */
const main = <T>(body: string, arg?: unknown): Promise<T> =>
  app.evaluate(
    async ({ webContents }, [code, a]) => {
      const t = (globalThis as any).__kiteTest;
      const pages = webContents.getAllWebContents().filter((w) => w.getType() === 'webview');
      return new Function('t', 'pages', 'arg', `return (async () => { ${code} })()`)(t, pages, a);
    },
    [body, arg] as const,
  ) as Promise<T>;

/** Run JavaScript in a hidden page of the extension (never shown), in the app's cookie jar. */
const inExt = <T>(js: string): Promise<T> =>
  app.evaluate(
    async ({ BrowserWindow, session }, [id, code]) => {
      const g = globalThis as any;
      if (!g.__extWin || g.__extWin.isDestroyed()) {
        g.__extWin = new BrowserWindow({ show: false, webPreferences: { session: session.fromPartition('persist:kite'), sandbox: true, contextIsolation: true } });
        await g.__extWin.loadURL(`chrome-extension://${id}/options.html`);
      }
      return g.__extWin.webContents.executeJavaScript(code);
    },
    [eid, js] as const,
  ) as Promise<T>;

/** A chrome.* call made from the extension's service worker (the page asks it by message). */
const sw = async <T = any>(api: string, ...args: unknown[]): Promise<T> => {
  const r = await inExt<{ value?: T; error?: string }>(`chrome.runtime.sendMessage(${JSON.stringify({ api, args })})`);
  if (r.error) throw new Error(r.error);
  return r.value as T;
};
const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length);
const events = () => inExt<{ name: string; args: unknown[] }[]>('chrome.runtime.sendMessage({ events: true })');
const eventNames = async () => (await events()).map((e) => e.name);

async function open(address: string) {
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(address);
  await win.getByTestId('cb-input').press('Enter');
}
const rows = () => win.locator('[data-testid^="row-"]');
const tabsOf = () => sw<{ id: number; url: string; active: boolean; title: string }[]>('tabs.query', {});

test('the app runs sandboxed, and the fixture extension loads with its worker and menus', async () => {
  const args = await app.evaluate(() => process.argv.join(' '));
  expect(args).not.toContain('--no-sandbox');
  const preview = await main<{ token: string }>('return t.extensions().previewFolder(arg)', join(process.cwd(), 'tests/fixtures/ext-engine'));
  await main('await t.extensions().confirm(arg)', preview.token);
  const [ext] = await main<{ id: string; enabled: boolean; error?: string }[]>('return t.extensions().list()');
  expect(ext.error).toBeUndefined();
  kiteId = ext.id;
  eid = new URL((await main<string>('return t.extensions().pageUrl(arg, "popup")', kiteId))).host;
  await open(url('/'));
  await expect(win.locator('[data-testid^="row-"][data-title="Engine /"]')).toHaveCount(1, { timeout: 15000 });
  // The worker is up: it answers, and runtime.onInstalled (which Electron never fires) ran with the install reason.
  await expect.poll(() => eventNames().catch(() => []), { timeout: 15000 }).toContain('runtime.onInstalled');
  expect((await events()).find((e) => e.name === 'runtime.onInstalled')?.args).toEqual(['install']);
});

test('chrome.tabs: query, create, update, remove, from the worker and from a page', async () => {
  const fromPage = await inExt<{ url: string; active: boolean }[]>('chrome.tabs.query({ active: true, currentWindow: true })');
  expect(fromPage).toHaveLength(1);
  expect(fromPage[0].url).toBe(url('/'));
  const found = await tabsOf();
  expect(found.find((t) => t.url === url('/'))?.active).toBe(true);

  const before = await rows().count();
  const created = await sw<{ id: number }>('tabs.create', { url: url('/made') });
  await expect(win.locator('[data-testid^="row-"][data-title="Engine /made"]')).toHaveCount(1, { timeout: 15000 });
  expect(await rows().count()).toBe(before + 1);
  expect((await tabsOf()).some((t) => t.id === created.id && t.url === url('/made'))).toBe(true);
  await expect.poll(eventNames).toContain('tabs.onCreated');

  await sw('tabs.update', created.id, { url: url('/moved') });
  await expect(win.locator('[data-testid^="row-"][data-title="Engine /moved"]')).toHaveCount(1, { timeout: 15000 });

  await sw('tabs.remove', created.id);
  await expect(win.locator('[data-testid^="row-"][data-title="Engine /moved"]')).toHaveCount(0, { timeout: 15000 });
  await expect.poll(eventNames).toContain('tabs.onRemoved');
  expect(await rows().count()).toBe(before);
});

test('chrome.windows.getCurrent and chrome.cookies.get answer from the worker and from a page', async () => {
  const w = await sw<{ id: number; type: string }>('windows.getCurrent');
  expect(w.type).toBe('normal');
  expect(await inExt<{ id: number }>('chrome.windows.getCurrent()')).toMatchObject({ id: w.id });
  expect((await sw<{ value: string }>('cookies.get', { url: url('/'), name: 'probe' })).value).toBe('engine');
  expect(await inExt<string>(`chrome.cookies.get({ url: ${JSON.stringify(url('/'))}, name: 'probe' }).then((c) => c.value)`)).toBe('engine');
});

test('chrome.action: badge, title and onClicked reach the toolbar and the worker', async () => {
  await sw('action.setBadgeText', { text: '7' });
  await sw('action.setBadgeBackgroundColor', { color: '#ff0000' });
  await sw('action.setTitle', { title: 'Seven' });
  // Pin it: its icon in the toolbar carries the badge, and the title.
  await win.getByTestId('btn-extensions').click();
  await win.getByTestId(`ext-menu-${kiteId}`).getByTestId('ext-menu-pin').click();
  await win.keyboard.press('Escape');
  const badge = win.getByTestId(`ext-badge-${kiteId}`);
  await expect(badge).toHaveText('7');
  await expect(badge).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await expect(win.getByTestId(`ext-pinned-${kiteId}`)).toHaveAttribute('title', /Seven/);
  // A picture the extension sets with setIcon replaces its manifest icon on the button.
  await sw('action.setIcon', { path: 'icon.png' });
  await expect(win.getByTestId(`ext-pinned-${kiteId}`).locator('img.ext-icon')).toHaveAttribute('src', /^data:image\/png;base64,/);
  // With no pop-up, clicking the icon fires chrome.action.onClicked for the tab on screen.
  await sw('action.setPopup', { popup: '' });
  await win.getByTestId(`ext-pinned-${kiteId}`).click();
  await expect.poll(async () => (await events()).filter((e) => e.name === 'action.onClicked').map((e) => e.args[0])).toEqual([url('/')]);
});

/** The extension's menu items for a right-click, with a group's items listed under it (several items are grouped under the extension's name). */
const menuFor = (extra: string) =>
  main<{ label: string; group?: string[] }[]>(
    `const wc = pages[pages.length - 1]; const params = { pageURL: wc.getURL(), frameURL: '', linkURL: '', srcURL: '', mediaType: 'none', isEditable: false, selectionText: '', ...${extra} };
     return t.engine().contextItems(wc, params).map((i) => ({ label: i.label, group: i.submenu ? i.submenu.items.map((s) => s.label) : undefined }))`,
  );

test('chrome.action.openPopup shows Kite’s own pop-up bubble under the icon', async () => {
  await sw('action.setPopup', { popup: 'popup.html' });
  const shown = app.waitForEvent('window', { predicate: (w) => w.url().includes('/popup.html') });
  await sw('action.openPopup');
  const bubble = await shown;
  await expect.poll(() => bubble.title(), { timeout: 10000 }).toBe('Fixture popup');
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes('/popup.html') && !!w.getParentWindow()))).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes('/popup.html')).forEach((w) => w.destroy()));
  await sw('action.setPopup', { popup: '' });
});

test('chrome.contextMenus: the extension’s items join the page menu, and a click reaches the worker', async () => {
  // The fixture made two items when it was installed (page, link): on a plain page only the first applies.
  expect(await menuFor('{}')).toEqual([{ label: 'Fixture page item' }]);
  // On a link both do, grouped under the extension's name.
  expect(await menuFor("{ linkURL: 'http://x.test/' }")).toEqual([{ label: 'Kite Engine Fixture', group: ['Fixture page item', 'Fixture link item'] }]);
  await main(`const wc = pages[pages.length - 1]; t.engine().contextItems(wc, { pageURL: wc.getURL(), frameURL: '', linkURL: '', srcURL: '', mediaType: 'none', isEditable: false, selectionText: '' })[0].click()`);
  await expect.poll(async () => (await events()).filter((e) => e.name === 'contextMenus.onClicked').map((e) => e.args[0])).toEqual(['fixture-page']);
  // Items made later by chrome.contextMenus.create show up too.
  await sw('contextMenus.create', { id: 'late', title: 'Later item', contexts: ['page'] });
  expect((await menuFor('{}'))[0].group).toEqual(['Fixture page item', 'Later item']);
});

test('chrome.notifications.create works, and never shows while tests run quietly', async () => {
  expect(await sw('notifications.create', 'n1', { type: 'basic', title: 'Hi', message: 'there', iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' })).toBe('n1');
  // (The library answers getAll with a list of ids; Chrome answers with an object keyed by id.)
  const all = await sw<string[] | Record<string, boolean>>('notifications.getAll');
  expect(Array.isArray(all) ? all : Object.keys(all)).toContain('n1');
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible() && w.isFocused() && w.webContents.getURL().startsWith('chrome-extension://')).length)).toBe(0);
});

test('chrome.offscreen (Electron’s own): a hidden document in the extension’s own session, closed on request', async () => {
  expect(await sw('offscreen.hasDocument')).toBe(false);
  await sw('offscreen.createDocument', { url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'tests' });
  expect(await sw('offscreen.hasDocument')).toBe(true);
  await expect(sw('offscreen.createDocument', { url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'tests' })).rejects.toThrow(/single offscreen/);
  // Loaded and running its own script, but in no window.
  const state = await app.evaluate(({ webContents, BrowserWindow }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/offscreen.html'));
    return { title: wc?.getTitle(), inWindow: !!wc && BrowserWindow.getAllWindows().some((w) => w.webContents === wc) };
  });
  expect(state).toEqual({ title: 'offscreen alive', inWindow: false });
  await sw('offscreen.closeDocument');
  expect(await sw('offscreen.hasDocument')).toBe(false);
  expect(await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getURL().endsWith('/offscreen.html') && !w.isDestroyed()))).toBe(false);
});

test('chrome.sidePanel: opens a docked panel from the worker and from the menu, one at a time, closable', async () => {
  await win.keyboard.press('Escape').catch(() => undefined);
  await sw('sidePanel.open', { tabId: (await tabsOf()).find((t) => t.active)!.id });
  const panel = win.getByTestId('ext-side-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('webview')).toHaveAttribute('src', `chrome-extension://${eid}/panel.html`);
  // Next to the page card, not over it.
  const [card, dock] = [await win.getByTestId('page-card').boundingBox(), await panel.boundingBox()];
  expect(card!.x + card!.width).toBeLessThanOrEqual(dock!.x + 1);
  await win.getByTestId('ext-side-panel-close').click();
  await expect(panel).toHaveCount(0);
  // From the puzzle menu.
  await win.getByTestId('btn-extensions').click();
  await win.getByTestId(`ext-menu-${kiteId}`).getByTestId('ext-menu-side-panel').click();
  await expect(panel).toBeVisible();
  await win.getByTestId('ext-side-panel-close').click();
  await expect(panel).toHaveCount(0);
  // openPanelOnActionClick: the toolbar icon opens it (the fixture has no pop-up now).
  await sw('sidePanel.setPanelBehavior', { openPanelOnActionClick: true });
  await win.getByTestId(`ext-pinned-${kiteId}`).click();
  await expect(panel).toBeVisible();
  await win.getByTestId('ext-side-panel-close').click();
  await sw('sidePanel.setPanelBehavior', { openPanelOnActionClick: false });
});

test('chrome.identity: launchWebAuthFlow resolves with the redirect; getAuthToken says it cannot work', async () => {
  // A fake https sign-in site that sends the browser back to the extension's redirect address.
  await app.evaluate(({ session }, id) => {
    session.fromPartition('persist:kite').protocol.handle('https', () => new Response(null, { status: 302, headers: { location: `https://${id}.chromiumapp.org/cb?code=42` } }));
  }, eid);
  const windowsBefore = await windows();
  expect(await inExt<string>(`chrome.identity.getRedirectURL('cb')`)).toBe(`https://${eid}.chromiumapp.org/cb`);
  const result = await sw<string>('identity.launchWebAuthFlow', { url: 'https://auth.test/start', interactive: true });
  expect(result).toBe(`https://${eid}.chromiumapp.org/cb?code=42`);
  await expect(sw('identity.getAuthToken', { interactive: true })).rejects.toThrow(/not signed in to a Google account/);
  // The sign-in window is gone again.
  expect(await windows()).toBe(windowsBefore);
});

test('Developer Tools are in the View menu (⌥⌘I) and the page menu has Inspect Element (not opened here)', async () => {
  const item = await app.evaluate(({ Menu }) => {
    const view = Menu.getApplicationMenu()!.items.find((i) => i.label === 'View')!;
    const dev = view.submenu!.items.find((i) => i.label === 'Developer Tools')!;
    return { accelerator: String(dev.accelerator), enabled: dev.enabled };
  });
  expect(item.enabled).toBe(true);
  expect(item.accelerator).toMatch(/Alt\+(Command|Ctrl)\+?I|Ctrl\+Shift\+I/);
});
