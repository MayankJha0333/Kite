import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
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

/** Kite with two tabs: a video page, and a second page that never goes full screen itself. */
async function twoTabs() {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await open(win, site.url('/video'));
  await expect(win.locator('[data-title="Video Page"]')).toHaveCount(1, { timeout: 15000 });
  await expect(win.locator('webview')).toHaveCount(2);
  return { app, win, window: await app.browserWindow(win) };
}

function video(app: ElectronApplication, js: string) {
  return app.evaluate(async ({ webContents }, js) => {
    const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/video'))!;
    return wc.executeJavaScript(js, true);
  }, js);
}

async function enterVideoFullScreen(app: ElectronApplication) {
  await video(app, `document.getElementById('v').requestFullscreen().then(() => true)`);
  await expect.poll(() => video(app, '!!document.fullscreenElement'), { timeout: 10000 }).toBe(true);
}

// Native full screen needs a real macOS desktop; CI runners have none.
const NO_DESKTOP = !!process.env.CI || process.platform !== 'darwin';

test('leaving a full-screen video keeps a full-screen window full screen', async () => {
  test.skip(NO_DESKTOP, 'needs a real macOS desktop for native full screen');
  const { app, window } = await twoTabs();
  // Wait for macOS to finish the full-screen animation: isFullScreen() is already true while it runs.
  await window.evaluate((w) => new Promise<void>((done) => { w.once('enter-full-screen', () => done()); w.setFullScreen(true); }));
  await app.evaluate(({ BrowserWindow }) => {
    (globalThis as { leftFullScreen?: boolean }).leftFullScreen = false;
    BrowserWindow.getAllWindows()[0].once('leave-full-screen', () => ((globalThis as { leftFullScreen?: boolean }).leftFullScreen = true));
  });

  await enterVideoFullScreen(app);
  await video(app, `document.exitFullscreen().then(() => true)`);
  await expect.poll(() => video(app, '!!document.fullscreenElement'), { timeout: 10000 }).toBe(false);
  // The window would leave full screen within a second; give it longer than that.
  await new Promise((r) => setTimeout(r, 3000));
  expect(await app.evaluate(() => (globalThis as { leftFullScreen?: boolean }).leftFullScreen)).toBe(false);
  expect(await window.evaluate((w) => w.isFullScreen())).toBe(true);

  await window.evaluate((w) => new Promise<void>((done) => { w.once('leave-full-screen', () => done()); w.setFullScreen(false); }));
  await app.close();
});

test('a full-screen video takes a normal window full screen and back', async () => {
  test.skip(NO_DESKTOP, 'needs a real macOS desktop for native full screen');
  const { app, window } = await twoTabs();
  const windowFullScreen = () => window.evaluate((w) => w.isFullScreen());
  expect(await windowFullScreen()).toBe(false);

  const enteredFullScreen = window.evaluate((w) => new Promise<void>((done) => w.once('enter-full-screen', () => done())));
  await enterVideoFullScreen(app);
  await enteredFullScreen;
  // The video fills the screen, not just the page's old area.
  const [screenWidth, videoWidth] = await Promise.all([
    window.evaluate((w) => w.getBounds().width),
    video(app, `document.getElementById('v').getBoundingClientRect().width`),
  ]);
  expect(videoWidth).toBeGreaterThan(screenWidth * 0.9);

  await video(app, `document.exitFullscreen().then(() => true)`);
  await expect.poll(windowFullScreen, { timeout: 10000 }).toBe(false);
  await app.close();
});
