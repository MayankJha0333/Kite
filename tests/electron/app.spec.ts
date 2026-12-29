import { test, expect } from '@playwright/test';
import { launch, startSite, MOD } from './harness';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let site: Awaited<ReturnType<typeof startSite>>;
test.beforeAll(async () => {
  site = await startSite();
});
test.afterAll(() => site.server.close());

async function open(win: import('@playwright/test').Page, url: string) {
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(url);
  await win.getByTestId('cb-input').press('Enter');
}

// App-switching and floating-video checks need a real, interactive desktop. CI runners have
// no window focus to give or take, so those checks run on a developer's machine only.
const NO_DESKTOP = !!process.env.CI;

test('real pages load in a webview and report their title', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-testid^="row-"][data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await expect(win.locator('webview')).toHaveCount(1);
  await app.close();
});

test('state is saved to disk and restored on next launch', async () => {
  const first = await launch();
  await open(first.win, site.url('/'));
  await expect(first.win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await first.win.waitForTimeout(800);
  await first.app.close();
  const second = await launch(first.userData);
  await expect(second.win.locator('[data-title="Kite Test Home"]')).toHaveCount(1);
  await second.app.close();
});

test('web pages cannot reach Node or Kite APIs', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  const result = await win.locator('webview').evaluate(async (wv: any) =>
    wv.executeJavaScript('[typeof require, typeof process, typeof window.kite].join(",")'),
  );
  expect(result).toBe('undefined,undefined,undefined');
  await app.close();
});

test('keyboard shortcuts typed inside a page reach Kite', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  // Send a real key press into the page's own web contents (as the OS would).
  await expect(async () => {
    await app.evaluate(async ({ webContents }) => {
      const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview')!;
      const mod = process.platform === 'darwin' ? 'meta' : 'control';
      guest.focus();
      await new Promise((r) => setTimeout(r, 100));
      guest.sendInputEvent({ type: 'keyDown', keyCode: 'T', modifiers: [mod] });
      guest.sendInputEvent({ type: 'keyUp', keyCode: 'T', modifiers: [mod] });
    });
    await expect(win.getByTestId('command-bar')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await app.close();
});

test('target=_blank links open a new Kite tab', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await win.locator('webview').evaluate((wv: any) => wv.executeJavaScript('document.getElementById("blank").click()'));
  await expect(win.locator('[data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  await app.close();
});

test('Peek: a pinned tab’s link to another site opens in Peek (real page)', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await win.keyboard.press(`${MOD}+d`);
  await expect(win.locator('[data-testid="pinned-list"] [data-title]')).toHaveCount(1);
  // Real click inside the page (goes through the injected link catcher).
  const wv = win.locator('.surface-slot[data-visible] webview');
  // The link helper runs hidden from the page, so we can't inspect it; just retry the click
  // until the updated rules have reached the page (a person can't click that fast anyway).
  const box = await wv.evaluate((el: any) => el.executeJavaScript('JSON.stringify(document.getElementById("external").getBoundingClientRect())'));
  const r = JSON.parse(box);
  const outer = (await wv.boundingBox())!;
  await expect(async () => {
    if (!(await win.getByTestId('peek').count())) {
      await win.mouse.click(outer.x + r.x + r.width / 2, outer.y + r.y + r.height / 2);
    }
    await expect(win.getByTestId('peek')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15000 });
  await expect(win.getByTestId('peek-url')).toContainText('localhost', { timeout: 10000 });
  await expect(win.getByTestId('url-pill')).toContainText('127.0.0.1');
  await app.close();
});

test('the built UI has a strict Content-Security-Policy', async () => {
  const { app, win } = await launch();
  const csp = await win.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain('unsafe-eval');
  await app.close();
});

test('little window: opens as its own window and hands its page to the main window', async () => {
  const { app, win } = await launch();
  const next = app.waitForEvent('window');
  await win.keyboard.press(`${MOD}+Alt+n`);
  const little = await next;
  await little.waitForSelector('[data-testid=little]');
  await little.getByTestId('little-input').fill(site.url('/'));
  await little.getByTestId('little-input').press('Enter');
  // The bar shows the address; the page's title is in its tooltip once the page has loaded.
  await expect(little.getByTestId('little-url')).toHaveAttribute('title', /Kite Test Home/, { timeout: 15000 });
  const closed = little.waitForEvent('close');
  // The window closes as a result of this click, so don't wait on the click itself.
  await little.getByTestId('little-open-main').click({ noWaitAfter: true }).catch(() => undefined);
  await closed;
  await expect(win.locator('[data-testid="today-list"] [data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await app.close();
});

test('Boosts: CSS and zap work inside a real page', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  const wv = win.locator('.surface-slot[data-visible] webview');
  const inPage = (js: string) => wv.evaluate((el: any, code) => el.executeJavaScript(code), js);
  await win.keyboard.press(`${MOD}+Alt+b`);
  await win.getByTestId('boost-css').fill('#h { color: rgb(1, 2, 3) !important; }');
  await expect.poll(() => inPage('getComputedStyle(document.getElementById("h")).color'), { timeout: 10000 }).toBe('rgb(1, 2, 3)');
  await win.getByTestId('boost-zap').click();
  await expect(win.getByTestId('zap-hint')).toBeVisible();
  const r = JSON.parse(await inPage('JSON.stringify(document.getElementById("ad").getBoundingClientRect())'));
  const outer = (await wv.boundingBox())!;
  await win.mouse.move(outer.x + r.x + 10, outer.y + r.y + 10);
  await win.mouse.click(outer.x + r.x + 10, outer.y + r.y + 10);
  await expect(win.getByTestId('zap-chip')).toHaveCount(1, { timeout: 10000 });
  await expect.poll(() => inPage('getComputedStyle(document.getElementById("ad")).display')).toBe('none');
  await app.close();
});

test('routing: a link handed to Kite at launch opens in a little window (default rule)', async () => {
  const link = site.url('/two');
  const { app } = await launch(undefined, [link]);
  await expect.poll(() => app.windows().length, { timeout: 15000 }).toBe(2);
  const little = app.windows().find((w) => w.url().includes('mode=little'))!;
  await expect(little.getByTestId('little-url')).toContainText('127.0.0.1/two', { timeout: 15000 });
  await expect(little.getByTestId('little-url')).toHaveAttribute('title', /Page Two/, { timeout: 15000 });
  await app.close();
});

test('Arc import: finds StorableSidebar.json at Arc’s real location and imports it', async () => {
  const { mkdtempSync, mkdirSync, copyFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const home = mkdtempSync(join(tmpdir(), 'kite-home-'));
  const arcDir = join(home, 'Library', 'Application Support', 'Arc');
  mkdirSync(arcDir, { recursive: true });
  copyFileSync(join(process.cwd(), 'tests/fixtures/arc-sidebar.json'), join(arcDir, 'StorableSidebar.json'));
  const { app, win } = await launch(undefined, [], { HOME: home });
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill('import from arc');
  await win.keyboard.press('Enter');
  await win.getByTestId('import-auto').click();
  await expect(win.getByTestId('import-space')).toHaveCount(2);
  await expect(win.getByTestId('import-preview')).toContainText('Library/Application Support/Arc/StorableSidebar.json');
  await win.getByTestId('import-run').click();
  await expect(win.getByTestId('space-name')).toHaveText('Work');
  await expect(win.locator('[data-testid^="fav-"]')).toHaveCount(2);
  await app.close();
});


// ---- security -------------------------------------------------------------

async function loaded(win: import('@playwright/test').Page) {
  await open(win, site.url('/'));
  await expect(win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  return (js: string) => win.locator('.surface-slot[data-visible] webview').evaluate((el: any, code) => el.executeJavaScript(code), js);
}

test('security: sites must ask for location/camera, and saying no blocks them', async () => {
  const { app, win } = await launch();
  await app.evaluate(({ dialog }) => {
    (globalThis as any).asked = [];
    dialog.showMessageBox = (async (...args: any[]) => {
      const opts = args.length > 1 ? args[1] : args[0];
      (globalThis as any).asked.push(opts.message);
      return { response: 0, checkboxChecked: false };
    }) as any;
  });
  const inPage = await loaded(win);
  const result = await inPage(`new Promise((ok) => navigator.geolocation.getCurrentPosition(() => ok('granted'), (e) => ok('denied:' + e.code)))`);
  expect(result).toBe('denied:1');
  const asked = await app.evaluate(() => (globalThis as any).asked);
  expect(asked[0]).toMatch(/Allow 127\.0\.0\.1 to know your location\?/);
  await app.close();
});

test('security: pages can’t launch other apps without asking', async () => {
  const { app, win } = await launch();
  await app.evaluate(({ dialog, shell }) => {
    (globalThis as any).asked = [];
    (globalThis as any).opened = [];
    dialog.showMessageBox = (async (...args: any[]) => {
      (globalThis as any).asked.push((args.length > 1 ? args[1] : args[0]).message);
      return { response: 0, checkboxChecked: false };
    }) as any;
    shell.openExternal = (async (u: string) => void (globalThis as any).opened.push(u)) as any;
  });
  const inPage = await loaded(win);
  await inPage(`location.href = 'ms-msdt:/id PCWDiagnostic'; 1`);
  await expect.poll(() => app.evaluate(() => (globalThis as any).asked.length)).toBe(1);
  expect(await app.evaluate(() => (globalThis as any).opened)).toEqual([]);
  await inPage(`location.href = 'mailto:hi@example.com'; 1`);
  await expect.poll(() => app.evaluate(() => (globalThis as any).opened)).toEqual(['mailto:hi@example.com']);
  await app.close();
});

test('security: a page can’t fake Kite’s link messages or open local files', async () => {
  const { app, win } = await launch();
  const inPage = await loaded(win);
  await inPage(`for (let i = 0; i < 20; i++) console.debug('__kite_link__{"decision":"little","url":"https://evil.example/"}'); 1`);
  await inPage(`window.open('file:///etc/passwd'); window.open('data:text/html,hi'); 1`);
  await win.waitForTimeout(1500);
  // No little window was opened and no extra tab appeared.
  expect(app.windows().filter((w) => w.url().includes('mode=little'))).toHaveLength(0);
  await expect(win.locator('[data-testid="today-list"] [data-testid^="row-"]')).toHaveCount(1);
  await app.close();
});

test('security: Kite’s own window can’t be navigated to a website', async () => {
  const { app, win } = await launch();
  await win
    .evaluate(() => {
      location.href = 'https://example.com/';
    })
    .catch(() => undefined);
  await win.waitForTimeout(1500);
  // Ask Electron directly (Playwright keeps waiting for the blocked navigation to "finish").
  const state = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    return { url: w.webContents.getURL(), sidebar: await w.webContents.executeJavaScript('!!document.querySelector("[data-testid=sidebar]")') };
  });
  expect(state.url).toContain('renderer/index.html');
  expect(state.sidebar).toBe(true);
  await app.close();
});

test('security: Kite’s private API only answers Kite’s own UI', async () => {
  const { app, win } = await launch();
  // Pretend a foreign frame calls a private channel: main must refuse.
  const refused = await app.evaluate(async ({ ipcMain }) => {
    const handler = (ipcMain as any)._invokeHandlers?.get?.('state:load');
    if (!handler) return 'no-handler-access';
    try {
      await handler({ senderFrame: { url: 'https://evil.example/' } });
      return 'allowed';
    } catch (e: any) {
      return String(e.message);
    }
  });
  expect(['Not allowed', 'no-handler-access']).toContain(refused);
  await expect(win.getByTestId('sidebar')).toBeVisible();
  await app.close();
});

test('video pop-out: a real playing video floats when you switch tabs or apps, and comes back', async () => {
  test.skip(NO_DESKTOP, 'needs a real desktop with window focus and picture-in-picture, which CI runners do not have');
  const logFile = join(mkdtempSync(join(tmpdir(), 'kite-log-')), 'kite-debug.log');
  const { app, win } = await launch(undefined, [], { KITE_DEBUG_LOG: logFile });
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"]')).toHaveCount(1, { timeout: 15000 });
  const videoPage = () =>
    app.evaluate(async ({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'));
      return wc ? wc.executeJavaScript('!!document.pictureInPictureElement') : null;
    });
  // Kite sees the video playing
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 10000 });
  // Switch tabs -> floating window
  await open(win, site.url('/two'));
  await expect.poll(videoPage, { timeout: 10000 }).toBe(true);
  // Back -> returns to the page
  await win.locator('[data-title="Video Page"]').click();
  await expect.poll(videoPage, { timeout: 10000 }).toBe(false);
  // macOS: Kite stops being the active app -> floating window at once, no round trip to the UI
  await app.evaluate(({ app }) => app.emit('did-resign-active'));
  await expect.poll(videoPage, { timeout: 10000 }).toBe(true);
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"] svg')).toHaveClass(/picture-in-picture/i);
  // Clicking the floating window (Kite active again, main window not focused) keeps it floating
  await app.evaluate(({ app }) => app.emit('did-become-active'));
  await win.waitForTimeout(500);
  expect(await videoPage()).toBe(true);
  // Kite's own window in front again -> returns
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('mode=pip'))!.emit('focus'));
  await expect.poll(videoPage, { timeout: 10000 }).toBe(false);
  // Every attempt is written to the debug log, with the reason
  const log = readFileSync(logFile, 'utf8');
  expect(log).toMatch(/enter \(switch or ⌘⇧P\): tab \S+ → ok/);
  expect(log).toMatch(/leave \(app inactive\): tab \S+ → ok \(\d+ms\)/);
  expect(log).toMatch(/return \(window focus\)/);
  await app.close();
});

test('video pop-out: another app’s window taking focus really triggers it', async () => {
  test.skip(NO_DESKTOP, 'needs a real desktop with window focus and picture-in-picture, which CI runners do not have');
  const { app, win } = await launch();
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 15000 });
  const inPip = () =>
    app.evaluate(async ({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'));
      return wc ? wc.executeJavaScript('!!document.pictureInPictureElement') : null;
    });
  // A window Kite doesn't own stands in for another app.
  await app.evaluate(({ BrowserWindow }) => {
    const other = new BrowserWindow({ width: 300, height: 200, show: true, title: 'Other app' });
    other.loadURL('about:blank');
    other.focus();
    (globalThis as any).other = other;
  });
  await expect.poll(inPip, { timeout: 10000 }).toBe(true);
  await app.evaluate(({ BrowserWindow }) => {
    (globalThis as any).other.close();
    BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Other app')!.focus();
  });
  await expect.poll(inPip, { timeout: 10000 }).toBe(false);
  await app.close();
});

test('video pop-out: works on tab switch even when another video on the page stopped (like YouTube previews)', async () => {
  test.skip(NO_DESKTOP, 'needs a real desktop with window focus and picture-in-picture, which CI runners do not have');
  const { app, win } = await launch();
  await open(win, site.url('/video?busy'));
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 15000 });
  const inPip = () =>
    app.evaluate(async ({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'));
      return wc ? wc.executeJavaScript('!!document.pictureInPictureElement') : null;
    });
  // Wait until the small video has started and stopped again; the main one keeps playing.
  await win.waitForTimeout(3000);
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible();
  await open(win, site.url('/two'));
  await expect.poll(inPip, { timeout: 10000 }).toBe(true);
  // Back to the video, then really pause it: now the page counts as stopped.
  await win.locator('[data-title="Video Page"]').click();
  await expect.poll(inPip, { timeout: 10000 }).toBe(false);
  await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'))!;
    await wc.executeJavaScript("document.getElementById('v').pause()");
  });
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toHaveCount(0, { timeout: 10000 });
  await app.close();
});

test('video pop-out: a video the system paused as you switched apps still pops out, and keeps playing', async () => {
  test.skip(NO_DESKTOP, 'needs a real desktop with window focus and picture-in-picture, which CI runners do not have');
  const { app, win } = await launch();
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 15000 });
  const video = (js: string) =>
    app.evaluate(async ({ webContents }, code) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'));
      return wc ? wc.executeJavaScript(code) : null;
    }, js);
  await win.waitForTimeout(600); // a few "still playing" ticks
  // What Chrome or the site does the moment you switch away or swipe to another desktop:
  // pause it, with no click or key from you (Kite may even still be in front).
  await video("document.getElementById('v').pause(); true");
  expect(await video("document.getElementById('v').paused")).toBe(true);
  await app.evaluate(({ app }) => app.emit('did-resign-active'));
  await expect.poll(() => video('!!document.pictureInPictureElement'), { timeout: 10000 }).toBe(true);
  await expect.poll(() => video("document.getElementById('v').paused"), { timeout: 5000 }).toBe(false);
  await app.close();
});

test('video pop-out: a video you paused yourself does not pop out when you switch apps', async () => {
  test.skip(NO_DESKTOP, 'needs a real desktop with window focus and picture-in-picture, which CI runners do not have');
  const { app, win } = await launch();
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 15000 });
  const video = (js: string) =>
    app.evaluate(async ({ webContents }, code) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'));
      return wc ? wc.executeJavaScript(code) : null;
    }, js);
  // You click pause in the page.
  await video("window.dispatchEvent(new PointerEvent('pointerdown')); document.getElementById('v').pause(); true");
  await win.waitForTimeout(1000); // you paused it, then later switched apps
  await app.evaluate(({ app }) => app.emit('did-resign-active'));
  await win.waitForTimeout(1000);
  expect(await video('!!document.pictureInPictureElement')).toBe(false);
  await app.close();
});

test('floating video controls (design D): play/pause, minimize to the mini player, show video, back to tab, close', async () => {
  test.skip(NO_DESKTOP, 'needs a real desktop with window focus and picture-in-picture, which CI runners do not have');
  const { app, win } = await launch();
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 15000 });
  const video = (js: string) =>
    app.evaluate(async ({ webContents }, code) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'));
      return wc ? wc.executeJavaScript(code) : null;
    }, js);
  const inPip = () => video('!!document.pictureInPictureElement');
  const paused = () => video("document.getElementById('v').paused");
  const frameWin = (fn: string) =>
    app.evaluate(({ BrowserWindow }, f) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('mode=pip'))!;
      return f === 'bounds' ? w.getBounds() : f === 'visible' ? w.isVisible() : f === 'focused' ? w.isFocused() : w.isFocusable();
    }, fn);

  // Pop it out by switching tabs.
  await open(win, site.url('/two'));
  await expect.poll(inPip, { timeout: 10000 }).toBe(true);
  // Chromium's window doesn't notice a pointer it opens under (it would show its own dark controls for seconds).
  if (process.platform === 'darwin') await expect.poll(() => app.evaluate(() => (globalThis as any).__kiteTest.inspectPip()?.tracksMouse), { timeout: 5000 }).toBe(false);

  // The controls (shown by hand here: Linux has no macOS video window to sit on).
  await app.evaluate(() => (globalThis as any).__kiteTest.pipFrame.showForTest({ x: 200, y: 200, width: 480, height: 270 }));
  await expect.poll(() => app.windows().some((p) => p.url().includes('mode=pip'))).toBe(true);
  const frame = app.windows().find((p) => p.url().includes('mode=pip'))!;
  await frame.waitForSelector('[data-testid=pip-frame][data-mode=full]');
  // Covers the video window exactly (Kite does the resizing). It takes the keyboard when clicked
  // (the video's keys), but appearing never takes focus.
  expect(await frameWin('bounds')).toMatchObject({ x: 200, y: 200, width: 480, height: 270 });
  expect(await frameWin('focusable')).toBe(true);
  expect(await frameWin('focused')).toBe(false);
  // It reads the real video: this test video is a live stream, so "Live" and no slider.
  await expect(frame.getByText('Live')).toBeAttached({ timeout: 5000 });

  const press = async (id: string) => {
    await frame.mouse.move(100, 100);
    await frame.mouse.move(110, 105);
    await expect(frame.getByTestId('pip-frame')).toHaveAttribute('data-shown');
    await frame.getByTestId(id).click();
  };

  // Play / pause control the real video.
  await press('pip-play');
  await expect.poll(paused).toBe(true);
  await press('pip-play');
  await expect.poll(paused).toBe(false);

  // The speaker button unmutes and mutes the video itself (this one starts muted); the tab is never muted.
  const tabMuted = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'))!.isAudioMuted());
  await press('pip-mute');
  await expect.poll(() => video("document.getElementById('v').muted")).toBe(false);
  await expect(frame.getByTestId('pip-mute')).toHaveAttribute('aria-label', 'Mute');
  await press('pip-mute');
  await expect.poll(() => video("document.getElementById('v').muted")).toBe(true);
  expect(await tabMuted()).toBe(false);

  // Minimize: the floating window goes away, the video keeps playing, the controls become the mini player.
  await press('pip-frame-minimize');
  await frame.waitForSelector('[data-testid=pip-frame][data-mode=mini]');
  await expect.poll(inPip).toBe(false);
  expect(await paused()).toBe(false);
  expect(await frameWin('bounds')).toMatchObject({ width: 320, height: 90 });
  await frame.getByTestId('pip-play').click();
  await expect.poll(paused).toBe(true);
  await frame.getByTestId('pip-play').click();
  await expect.poll(paused).toBe(false);

  // Show video: the same video pops out again.
  await frame.getByTestId('pip-frame-show').click();
  await expect.poll(inPip, { timeout: 10000 }).toBe(true);

  // Back to tab: Kite shows the video's tab, and the video goes back into it.
  await app.evaluate(() => (globalThis as any).__kiteTest.pipFrame.showForTest({ x: 200, y: 200, width: 480, height: 270 }));
  await frame.waitForSelector('[data-testid=pip-frame][data-mode=full]');
  await press('pip-frame-back');
  await expect(win.locator('[data-title="Video Page"]')).toHaveAttribute('data-active', 'true');
  await expect.poll(inPip, { timeout: 10000 }).toBe(false);

  // Pop out again, then Close: the video goes back into its tab, paused, and the controls disappear.
  await open(win, site.url('/two'));
  await expect.poll(inPip, { timeout: 10000 }).toBe(true);
  await app.evaluate(() => (globalThis as any).__kiteTest.pipFrame.showForTest({ x: 200, y: 200, width: 480, height: 270 }));
  await frame.waitForSelector('[data-testid=pip-frame][data-mode=full]');
  await press('pip-frame-close');
  await expect.poll(inPip, { timeout: 10000 }).toBe(false);
  expect(await paused()).toBe(true);
  expect(await frameWin('visible')).toBe(false);
  await app.close();
});

test('video pop-out: after you close the floating video, leaving Kite does not pop it out again until the page moves on', async () => {
  test.skip(NO_DESKTOP, 'needs a real desktop with window focus and picture-in-picture, which CI runners do not have');
  const { app, win } = await launch();
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 15000 });
  const video = (js: string) =>
    app.evaluate(async ({ webContents }, code) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'));
      return wc ? wc.executeJavaScript(code) : null;
    }, js);
  const inPip = () => video('!!document.pictureInPictureElement');
  const leaveKite = () => app.evaluate(({ app }) => app.emit('did-resign-active'));
  const backToKite = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('mode=pip'))!.emit('focus'));

  await leaveKite();
  await expect.poll(inPip, { timeout: 10000 }).toBe(true);
  await app.evaluate(() => (globalThis as any).__kiteTest.pipFrame.showForTest({ x: 200, y: 200, width: 480, height: 270 }));
  await expect.poll(() => app.windows().some((p) => p.url().includes('mode=pip'))).toBe(true);
  const frame = app.windows().find((p) => p.url().includes('mode=pip'))!;
  await frame.waitForSelector('[data-testid=pip-frame][data-mode=full]');
  await frame.mouse.move(100, 100);
  await frame.mouse.move(110, 105);
  await expect(frame.getByTestId('pip-frame')).toHaveAttribute('data-shown');
  await frame.getByTestId('pip-frame-close').click();
  await expect.poll(inPip, { timeout: 10000 }).toBe(false);

  // The video plays on in its tab (Netflix's player resumes it), then you leave Kite again: it stays put.
  await video("document.getElementById('v').play().then(() => true)");
  await backToKite();
  await leaveKite();
  await win.waitForTimeout(1000);
  expect(await inPip()).toBe(false);

  // The page moves on (the next episode): leaving Kite pops it out again.
  await backToKite();
  await video("location.href = location.pathname + '?next'; true").catch(() => undefined);
  await expect.poll(() => video("location.search === '?next' && !document.getElementById('v').paused"), { timeout: 15000 }).toBe(true);
  await leaveKite();
  await expect.poll(inPip, { timeout: 10000 }).toBe(true);
  await app.close();
});

test('video pop-out: a page that never answers, or answers after you are back, does not stop later pop-outs', async () => {
  test.skip(NO_DESKTOP, 'needs a real desktop with window focus and picture-in-picture, which CI runners do not have');
  const { app, win } = await launch();
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 15000 });
  const video = (js: string) =>
    app.evaluate(async ({ webContents }, code) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'));
      return wc ? wc.executeJavaScript(code) : null;
    }, js);
  const inPip = () => video('!!document.pictureInPictureElement');
  const leaveKite = () => app.evaluate(({ app }) => app.emit('did-resign-active'));
  const backToKite = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('mode=pip'))!.emit('focus'));

  // The Mac slept while the video was popping out: the page answers only once you're back in Kite.
  await video(`{ const real = HTMLVideoElement.prototype.requestPictureInPicture;
    HTMLVideoElement.prototype.requestPictureInPicture = async function () { await new Promise((r) => setTimeout(r, 600)); window.__answered = true; return real.call(this); }; true }`);
  await leaveKite();
  await win.waitForTimeout(150);
  await backToKite();
  await expect.poll(() => video('!!window.__answered'), { timeout: 5000 }).toBe(true);
  await win.waitForTimeout(500);
  expect(await inPip(), 'you are back in Kite, so the video belongs in its page').toBe(false);

  // The page never answers, then reloads.
  await video('HTMLVideoElement.prototype.requestPictureInPicture = () => new Promise(() => {}); true');
  await leaveKite();
  await win.waitForTimeout(150);
  await backToKite();
  await video('location.reload(); true').catch(() => undefined);
  await expect.poll(() => video("!window.__answered && !document.getElementById('v').paused").catch(() => false), { timeout: 15000 }).toBe(true);
  await leaveKite();
  await expect.poll(inPip, { timeout: 5000, message: 'leaving Kite pops the video out again' }).toBe(true);
  await app.close();
});

test('video pop-out: a floating video macOS dropped from the open full-screen apps is put back on them', async () => {
  test.skip(NO_DESKTOP || process.platform !== 'darwin', 'needs a real Mac desktop with picture-in-picture');
  const { app, win, userData } = await launch();
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 15000 });
  await app.evaluate(({ app }) => app.emit('did-resign-active'));
  const inspect = () => app.evaluate(() => (globalThis as any).__kiteTest.inspectPip()) as Promise<{ windowNumber: number; desktops: number[] | null }>;
  await expect.poll(async () => (await inspect())?.desktops?.length ?? 0, { timeout: 10000 }).toBeGreaterThan(0);
  await win.waitForTimeout(500);
  const before = await inspect();
  const desktops = [...before.desktops!].sort();
  if (desktops.length < 2) {
    await app.close();
    test.skip(true, 'needs a second desktop or a full-screen app open');
  }
  // What macOS does by itself after hours of use.
  const dropFrom = (drop: number[]) => app.evaluate((_e, { id, drop, koffiPath }) => {
    const koffi = (process as any).mainModule.require(koffiPath);
    const P = 'uintptr_t';
    const lib = koffi.load('/usr/lib/libobjc.A.dylib');
    const sky = koffi.load('/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight');
    const sel = lib.func('sel_registerName', P, ['str']);
    const cls = lib.func('objc_getClass', P, ['str']);
    const send = lib.func('objc_msgSend', P, [P, P]);
    const sendInt = lib.func('objc_msgSend', P, [P, P, 'int64_t']);
    const sendObj = lib.func('objc_msgSend', 'void', [P, P, P]);
    const list = (ids: number[]) => {
      const arr = send(cls('NSMutableArray'), sel('array'));
      for (const n of ids) sendObj(arr, sel('addObject:'), sendInt(cls('NSNumber'), sel('numberWithLongLong:'), n));
      return arr;
    };
    sky.func('SLSRemoveWindowsFromSpaces', 'void', ['int', P, P])(sky.func('SLSMainConnectionID', 'int', [])(), list([id]), list(drop));
  }, { id: before.windowNumber, drop, koffiPath: join(process.cwd(), 'node_modules/koffi') });
  const joined = async () => [...((await inspect())?.desktops ?? [])].sort();
  await dropFrom(desktops.slice(1));
  await expect.poll(async () => (await joined()).length, { timeout: 1500, intervals: [50] }).toBeLessThan(desktops.length);
  await expect.poll(joined, { timeout: 5000 }).toEqual(desktops);

  // From every desktop: macOS only does that to a hidden window, so while you are back in Kite.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('mode=pip'))!.emit('focus'));
  await expect.poll(async () => (await inspect())?.windowNumber ?? 0, { timeout: 5000 }).toBe(0);
  await win.waitForTimeout(500); // until macOS itself counts it as hidden
  await dropFrom(desktops);
  await app.evaluate(({ app }) => app.emit('did-resign-active'));
  await expect.poll(joined, { timeout: 5000 }).toEqual(desktops);
  expect(readFileSync(join(userData, 'kite-pip.log'), 'utf8')).toContain(`macOS had dropped it from ${desktops.length} desktops`);
  await app.close();
});

test('floating video controls: they come back if their process dies', async () => {
  test.skip(NO_DESKTOP || process.platform !== 'darwin', 'needs a real Mac desktop with picture-in-picture');
  const { app, win } = await launch();
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"] [data-testid^="sound-"]')).toBeVisible({ timeout: 15000 });
  await app.evaluate(({ app }) => app.emit('did-resign-active'));
  /** Do the controls on screen answer? */
  const alive = () =>
    app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('mode=pip'));
      if (!w?.isVisible() || w.webContents.isCrashed()) return false;
      return w.webContents.executeJavaScript("!!document.querySelector('[data-testid=pip-play]')");
    });
  await expect.poll(alive, { timeout: 10000 }).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('mode=pip'))!.webContents.forcefullyCrashRenderer());
  await expect.poll(alive, { timeout: 1000 }).toBe(false);
  await expect.poll(alive, { timeout: 8000, message: 'the controls work again' }).toBe(true);
  await app.close();
});

test('opening a saved .html file with Kite opens it in a tab', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kite-file-'));
  const file = join(dir, 'saved page.html');
  writeFileSync(file, '<!doctype html><title>Saved Page</title><h1>Saved</h1>');
  const { app, win } = await launch();
  await app.evaluate(({ app: a }, f) => a.emit('open-file', { preventDefault() {} }, f), file);
  await expect(win.locator('[data-testid^="row-"][data-title="Saved Page"]')).toHaveCount(1, { timeout: 15000 });
  await app.close();
});

test('the window comes back at the size and place it was left', async () => {
  const env = { KITE_TEST_WINDOW_STATE: '1' };
  const first = await launch(undefined, [], env);
  await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 80, y: 90, width: 900, height: 700 }));
  await first.win.waitForTimeout(800);
  await first.app.close();
  const second = await launch(first.userData, [], env);
  const b = await second.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  expect(b).toMatchObject({ x: 80, y: 90, width: 900, height: 700 });
  await second.app.close();
});

test('an export that can’t be written says so instead of failing silently', async () => {
  const { app, win } = await launch();
  const dir = mkdtempSync(join(tmpdir(), 'kite-export-'));
  await app.evaluate(({ dialog }, target) => {
    (globalThis as any).alerts = [];
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: target })) as any;
    dialog.showMessageBox = (async (...a: any[]) => {
      (globalThis as any).alerts.push(a[a.length - 1]);
      return { response: 0, checkboxChecked: false };
    }) as any;
  }, join(dir, 'missing-folder', 'backup.json'));
  expect(await win.evaluate(() => (window as any).kite.exportFile('backup.json', '{}'))).toBe(false);
  const [alert] = await app.evaluate(() => (globalThis as any).alerts as { message: string; detail: string }[]);
  expect(alert.message).toBe('Couldn’t save “backup.json”');
  expect(alert.detail).toContain('Choose another folder');
  // And a good path still saves.
  await app.evaluate(({ dialog }, target) => (dialog.showSaveDialog = (async () => ({ canceled: false, filePath: target })) as any), join(dir, 'ok.json'));
  expect(await win.evaluate(() => (window as any).kite.exportFile('ok.json', '{"a":1}'))).toBe(true);
  expect(readFileSync(join(dir, 'ok.json'), 'utf8')).toBe('{"a":1}');
  await app.close();
});
