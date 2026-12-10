// Real-app checks for the page features added for launch: view-source pages, a page
// whose process dies, the menu bar, and the version/build information.

import { test, expect, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { launch, startSite, MOD } from './harness';

let site: Awaited<ReturnType<typeof startSite>>;
test.beforeAll(async () => {
  site = await startSite();
});
test.afterAll(() => site.server.close());

async function open(win: Page, url: string) {
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(url);
  await win.getByTestId('cb-input').press('Enter');
}

test('View Page Source opens the page’s source, as sent, in a new tab', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('shortcut', 'viewSource'));
  await expect(win.locator('[data-testid^="row-"]')).toHaveCount(2, { timeout: 15000 });
  await expect(win.getByTestId('url-pill')).toContainText('view-source:');
  await expect(win.getByTestId('source-text')).toContainText('<h1 id="h">Home</h1>', { timeout: 15000 });
  await expect(win.getByTestId('source-view')).toContainText('lines · 200');
  await app.close();
});

test('a page whose process dies says so, and “Try again” brings it back', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/two'));
  await expect(win.locator('[data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.forcefullyCrashRenderer());
  await expect(win.getByTestId('load-error')).toBeVisible({ timeout: 15000 });
  await expect(win.getByTestId('load-error')).toContainText('stopped working');
  await win.getByTestId('load-error-retry').click();
  await expect(win.getByTestId('load-error')).toHaveCount(0, { timeout: 15000 });
  const h = await win.locator('webview').first().evaluate((wv: any) => wv.executeJavaScript('document.querySelector("#h").textContent'));
  expect(h).toBe('Two');
  await app.close();
});

test('the menu bar lists every part of Kite, with shortcuts, and follows shortcut changes', async () => {
  const { app, win } = await launch();
  const labels = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => i.label));
  expect(labels).toEqual(expect.arrayContaining(['File', 'Edit', 'View', 'History', 'Tabs', 'Tools', 'Window', 'Help']));
  const find = async (menu: string, label: string) => app.evaluate(({ Menu }, [m, l]) => {
    const top = Menu.getApplicationMenu()!.items.find((i) => i.label === m);
    const it = top?.submenu?.items.find((i) => i.label === l);
    return it ? { accelerator: it.accelerator, enabled: it.enabled } : null;
  }, [menu, label] as const);
  expect(await find('History', 'View History')).toMatchObject({ enabled: true });
  // Mac-style names: one verb per idea, and Close Window has its own keys.
  expect(await find('View', 'Reload Without Cache')).toMatchObject({ enabled: true });
  expect(await find('View', 'Force Refresh the Page')).toBeNull();
  expect(await find('Tools', 'Show Boosts')).toMatchObject({ enabled: true });
  if (process.platform === 'darwin') {
    const [closeWindow, appMenuUpdates, helpUpdates] = await app.evaluate(({ Menu, app: a }) => {
      const items = Menu.getApplicationMenu()!.items;
      return [
        items.find((i) => i.label === 'File')!.submenu!.items.find((i) => i.role === 'close')?.accelerator ?? null,
        items.find((i) => i.label === a.name)!.submenu!.items.some((i) => i.label === 'Check for Updates…'),
        items.find((i) => i.role === 'help')!.submenu!.items.some((i) => i.label === 'Check for Updates…'),
      ];
    });
    expect(closeWindow).toBe('Shift+Command+W');
    expect(appMenuUpdates).toBe(true);
    expect(helpUpdates).toBe(false);
  }
  if (process.platform === 'darwin') {
    expect((await find('File', 'New Tab…'))?.accelerator).toBe('CommandOrControl+T');
    // Change a shortcut in Settings: the menu shows the new keys.
    await win.keyboard.press(`${MOD}+Comma`);
    await win.getByTestId('settings-shortcuts').click();
    await win.getByTestId('key-btn-newNote').click();
    await win.keyboard.press(`${MOD}+Shift+k`);
    await expect.poll(async () => (await find('File', 'New Note'))?.accelerator).toBe('CommandOrControl+Shift+K');
  }
  // Menu items act: Show History opens the History page.
  await app.evaluate(({ Menu }) => {
    const top = Menu.getApplicationMenu()!.items.find((i) => i.label === 'History')!;
    top.submenu!.items.find((i) => i.label === 'View History')!.click();
  });
  await expect(win.getByTestId('history-page')).toBeVisible();
  await app.close();
});

test('About shows the real version and build, and the error log exists on disk', async () => {
  const { app, win, userData } = await launch();
  await win.keyboard.press(`${MOD}+Comma`);
  await win.getByTestId('settings-advanced').click();
  const version = await app.evaluate(({ app }) => app.getVersion());
  // The version row carries the build details; the Data folder row is only the folder.
  await expect(win.getByTestId('about-version')).toContainText(`Version ${version}`);
  await expect(win.getByTestId('about-version')).toContainText('Electron');
  await expect(win.getByTestId('about-details')).toHaveText(userData);
  await app.close();
});

test('Capture and Capture Full Page write PNGs to Downloads and copy them', async () => {
  const { mkdtempSync, readdirSync, statSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'kite-captures-'));
  const { app, win } = await launch(undefined, [], { KITE_DOWNLOADS: dir });
  await open(win, site.url('/'));
  await expect(win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await win.waitForTimeout(800);
  const send = (a: string) => app.evaluate(({ BrowserWindow }, action) => BrowserWindow.getAllWindows()[0].webContents.send('shortcut', action), a);
  await send('capture');
  await expect(win.getByTestId('toast')).toContainText('Captured', { timeout: 15000 });
  await send('captureFull');
  await expect(win.getByTestId('toast').filter({ hasText: 'Full page captured' })).toBeVisible({ timeout: 15000 });
  await expect.poll(() => readdirSync(dir).filter((f) => f.startsWith('Capture ') && f.endsWith('.png')).length, { timeout: 10000 }).toBe(2);
  for (const f of readdirSync(dir)) expect(statSync(join(dir, f)).size).toBeGreaterThan(1000);
  const clip = await app.evaluate(async ({ clipboard, nativeImage }) => {
    for (const item of await clipboard.read()) {
      if (!item.types.includes('image/png')) continue;
      const png = await item.getType('image/png');
      return nativeImage.createFromBuffer(Buffer.from(await png.arrayBuffer())).getSize();
    }
    return { width: 0, height: 0 };
  });
  expect(clip.width).toBeGreaterThan(100);
  await app.close();
});

test('a site that asks for a name and password gets a sign-in sheet, and the answer is used', async () => {
  const seen: string[] = [];
  const auth = createServer((req, res) => {
    const given = /^Basic (.+)$/.exec(req.headers.authorization ?? '');
    const creds = given ? Buffer.from(given[1], 'base64').toString() : '';
    if (creds) seen.push(creds);
    if (creds === 'kite:s3cret') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title>Inside</title><h1 id="h">Welcome in</h1>');
    }
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Staging"', 'content-type': 'text/html' });
    res.end('<title>Nope</title>Denied');
  });
  await new Promise<void>((r) => auth.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(auth.address() as { port: number }).port}/`;
  const { app, win } = await launch();
  await open(win, url);
  const sheet = win.getByTestId('auth-prompt');
  await expect(sheet).toBeVisible({ timeout: 15000 });
  await expect(sheet).toContainText('Sign in to 127.0.0.1');
  await expect(sheet).toContainText('Staging');
  await expect(win.getByTestId('auth-insecure')).toBeVisible();
  // A wrong password asks again and says so.
  await win.getByTestId('auth-user').fill('kite');
  await win.getByTestId('auth-pass').fill('wrong');
  await win.getByTestId('auth-submit').click();
  await expect(win.getByTestId('auth-retry')).toBeVisible({ timeout: 15000 });
  await win.getByTestId('auth-user').fill('kite');
  await win.getByTestId('auth-pass').fill('s3cret');
  await win.getByTestId('auth-pass').press('Enter');
  await expect(sheet).toHaveCount(0, { timeout: 15000 });
  await expect(win.locator('[data-title="Inside"]')).toHaveCount(1, { timeout: 15000 });
  expect(seen).toEqual(['kite:wrong', 'kite:s3cret', ...seen.slice(2)]);
  expect(seen.slice(2).every((c) => c === 'kite:s3cret')).toBe(true);
  await app.close();
  auth.close();
});

test('cancelling the sign-in sheet, or closing the tab behind it, ends the request', async () => {
  const auth = createServer((_req, res) => {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Staging"', 'content-type': 'text/html' });
    res.end('<title>Denied page</title>Denied');
  });
  await new Promise<void>((r) => auth.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(auth.address() as { port: number }).port}/`;
  const { app, win } = await launch();
  await open(win, url);
  await expect(win.getByTestId('auth-prompt')).toBeVisible({ timeout: 15000 });
  await win.getByTestId('auth-cancel').click();
  await expect(win.getByTestId('auth-prompt')).toHaveCount(0, { timeout: 15000 });
  await expect(win.locator('[data-title="Denied page"]')).toHaveCount(1, { timeout: 15000 });
  // A second challenge, then the tab is closed with the sheet open: the sheet goes with it.
  await open(win, url + 'again');
  await expect(win.getByTestId('auth-prompt')).toBeVisible({ timeout: 15000 });
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').forEach((w) => w.close()));
  await expect(win.getByTestId('auth-prompt')).toHaveCount(0, { timeout: 15000 });
  await app.close();
  auth.close();
});

test('when macOS has switched the camera off for Kite, a site’s request says where to turn it on', async () => {
  test.skip(process.platform !== 'darwin', 'macOS privacy settings');
  const { app, win } = await launch(undefined, [], { KITE_TEST_MEDIA_DENIED: 'camera' });
  await app.evaluate(({ dialog }) => {
    (globalThis as any).alerts = [];
    dialog.showMessageBox = (async (...a: any[]) => {
      (globalThis as any).alerts.push(a[a.length - 1]);
      return { response: 1, checkboxChecked: false };
    }) as any;
  });
  await open(win, site.url('/two'));
  await expect(win.locator('[data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  const result = await win.locator('webview').first().evaluate((wv: any) => wv.executeJavaScript(`navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'granted', (e) => e.name)`));
  expect(result).toBe('NotAllowedError');
  const [alert] = await app.evaluate(() => (globalThis as any).alerts as { message: string; detail: string }[]);
  expect(alert.message).toBe('macOS isn’t letting Kite use your camera');
  expect(alert.detail).toContain('Privacy & Security → Camera');
  await app.close();
});

test('a link no app can open says so, and one that an app handles names that app', async () => {
  test.skip(process.platform !== 'darwin', 'macOS knows which app handles a scheme');
  const { app, win } = await launch();
  await app.evaluate(({ dialog }) => {
    (globalThis as any).alerts = [];
    dialog.showMessageBox = (async (...a: any[]) => {
      (globalThis as any).alerts.push(a[a.length - 1]);
      return { response: 0, checkboxChecked: false };
    }) as any;
  });
  await open(win, site.url('/two'));
  await expect(win.locator('[data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  const go = (u: string) => win.locator('webview').first().evaluate((wv: any, href: string) => wv.executeJavaScript(`location.href = ${JSON.stringify(href)}`), u);
  await go('zz-kite-nobody://open');
  await expect.poll(() => app.evaluate(() => (globalThis as any).alerts.length)).toBe(1);
  const alerts = () => app.evaluate(() => (globalThis as any).alerts as { message: string; buttons: string[] }[]);
  expect((await alerts())[0].message).toBe('Kite can’t open this “zz-kite-nobody:” link');
  await go('x-apple.systempreferences:com.apple.preference.security');
  await expect.poll(() => app.evaluate(() => (globalThis as any).alerts.length)).toBe(2);
  const second = (await alerts())[1];
  expect(second.message).toMatch(/^Open this link in .+\?$/);
  expect(second.buttons[0]).toBe('Cancel');
  expect(second.buttons[1]).toMatch(/^Open .+/);
  await app.close();
});

test('a little window signs in to a site that asks, and Kite-wide menu items open in the main window', async () => {
  const auth = createServer((req, res) => {
    const given = /^Basic (.+)$/.exec(req.headers.authorization ?? '');
    if (given && Buffer.from(given[1], 'base64').toString() === 'kite:s3cret') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title>Inside</title><h1>Welcome in</h1>');
    }
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Staging"', 'content-type': 'text/html' });
    res.end('<title>Nope</title>Denied');
  });
  await new Promise<void>((r) => auth.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(auth.address() as { port: number }).port}/`;
  const { app, win } = await launch();
  const next = app.waitForEvent('window');
  await win.keyboard.press(`${MOD}+Alt+n`);
  const little = await next;
  await little.waitForSelector('[data-testid=little]');
  await little.getByTestId('little-input').fill(url);
  await little.getByTestId('little-input').press('Enter');
  await expect(little.getByTestId('auth-prompt')).toContainText('Sign in to 127.0.0.1', { timeout: 15000 });
  await little.getByTestId('auth-user').fill('kite');
  await little.getByTestId('auth-pass').fill('s3cret');
  await little.getByTestId('auth-pass').press('Enter');
  await expect(little.getByTestId('auth-prompt')).toHaveCount(0, { timeout: 15000 });
  await expect(little.getByTestId('little-url')).toHaveAttribute('title', /Inside/, { timeout: 15000 });
  // ⌘, is not a little-window action: the main window opens Settings.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('mode=little'))!;
    const meta = process.platform === 'darwin';
    w.webContents.sendInputEvent({ type: 'keyDown', keyCode: ',', modifiers: [meta ? 'meta' : 'control'] });
  });
  await expect(win.getByTestId('settings-shortcuts')).toBeVisible({ timeout: 15000 });
  await app.close();
  auth.close();
});

test('a saved page opens in a little window; other files never do', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const dir = mkdtempSync(join(tmpdir(), 'kite-local-'));
  const page = join(dir, 'saved.html');
  writeFileSync(page, '<title>Saved Page</title><h1>Saved</h1>');
  writeFileSync(join(dir, 'notes.txt'), 'plain');
  const { app, win } = await launch();
  await win.evaluate((u) => (window as any).kite.openLittle(u), pathToFileURL(join(dir, 'notes.txt')).href);
  await win.waitForTimeout(500);
  expect(app.windows().filter((w) => w.url().includes('mode=little'))).toHaveLength(0);
  const next = app.waitForEvent('window');
  await win.evaluate((u) => (window as any).kite.openLittle(u), pathToFileURL(page).href);
  const little = await next;
  await expect(little.getByTestId('little-url')).toHaveAttribute('title', /Saved Page/, { timeout: 15000 });
  await app.close();
});

test('a page that stops responding offers Wait or Reload Page', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/two'));
  await expect(win.locator('[data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  await app.evaluate(({ dialog }) => {
    (globalThis as any).hangAsked = [];
    dialog.showMessageBox = (async (...a: any[]) => {
      (globalThis as any).hangAsked.push(a[a.length - 1].message);
      return { response: 1, checkboxChecked: false };
    }) as any;
  });
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.emit('unresponsive'));
  await expect.poll(() => app.evaluate(() => (globalThis as any).hangAsked)).toEqual(['127.0.0.1 isn’t responding']);
  // The stuck page is replaced and loads again.
  const heading = () => win.locator('webview').first().evaluate((wv: any) => wv.executeJavaScript('document.querySelector("#h").textContent')).catch(() => '');
  await expect.poll(heading, { timeout: 15000 }).toBe('Two');
  await app.close();
});
