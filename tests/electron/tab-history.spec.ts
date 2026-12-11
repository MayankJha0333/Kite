import { test, expect } from '@playwright/test';
import { launch, startSite, MOD } from './harness';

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

test('switching to another tab and back keeps the page and its Back history', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-testid^="row-"][data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  // Follow a link inside the tab: it now has a page to go back to.
  const pageA = () =>
    app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && /\/(two)?$/.test(w.getURL()) && !w.getURL().includes('?b'));
      return wc ? { id: wc.id, url: wc.getURL(), back: wc.navigationHistory.canGoBack() } : null;
    });
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview')!;
    void wc.executeJavaScript(`location.href = '/two'`, true); // as if you clicked a link
  });
  await expect(win.locator('[data-testid^="row-"][data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  const before = await pageA();
  expect(before?.back).toBe(true);

  // Another tab, then back to the first.
  await open(win, site.url('/?b'));
  await expect(win.locator('[data-testid^="row-"][data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await win.locator('[data-testid^="row-"][data-title="Page Two"]').click();
  await win.waitForTimeout(1500);

  const after = await pageA();
  expect(after?.id).toBe(before?.id); // the same live page, not a fresh load
  expect(after?.back).toBe(true);
  await app.close();
});

test('Back steps through a tab a link opened, then returns to the tab the link came from', async () => {
  const { app, win } = await launch();
  const click = (urlPart: string, sel: string) =>
    app.evaluate(({ webContents }, [u, s]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(u))!;
      void wc.executeJavaScript(`document.querySelector('${s}').click()`, true); // as if you clicked
    }, [urlPart, sel] as const);
  const go = (urlPart: string, to: string) =>
    app.evaluate(({ webContents }, [u, t]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(u))!;
      void wc.executeJavaScript(`location.href = '${t}'`, true);
    }, [urlPart, to] as const);
  const shown = () => win.locator('[data-testid^="row-"][data-active="true"]').getAttribute('data-title');

  // Where it all started: a results page.
  await open(win, site.url('/'));
  await expect(win.locator('[data-testid^="row-"][data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  // A result opens in a new tab, and you read on from there.
  await click('127.0.0.1', '#blank');
  await expect(win.locator('[data-testid^="row-"][data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  await go('/two', '/article');
  await expect(win.locator('[data-testid^="row-"][data-title^="Article on"]')).toHaveCount(1, { timeout: 15000 });
  // A look at another tab, then back to reading.
  await open(win, site.url('/two?elsewhere'));
  await expect(win.locator('[data-testid^="row-"][data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  await win.locator('[data-testid^="row-"][data-title^="Article on"]').click();
  await win.waitForTimeout(800);

  await win.keyboard.press(`${MOD}+[`);
  await expect(win.locator('[data-testid^="row-"][data-title="Page Two"]')).toHaveCount(2, { timeout: 10000 }); // the reading tab is back on its first page
  await win.waitForTimeout(800);
  await win.keyboard.press(`${MOD}+[`);
  await expect.poll(shown, { timeout: 10000 }).toBe('Kite Test Home'); // back where it all started
  await app.close();
});
