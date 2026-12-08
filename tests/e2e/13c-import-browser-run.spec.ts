import type { Page } from '@playwright/test';
import { test, expect, openApp } from './fixtures';

// The web build has no main process: these tests replace the bridge's import methods, like the real app would answer them.
const PROFILE = { browser: 'chrome', profileDir: 'Default', profileName: 'Person 1', counts: { bookmarks: 2, tabs: 1, history: 3, passwords: 4, cookies: 5, extensions: 2 } };
const DATA = {
  bookmarks: [{ kind: 'tab', title: 'Example', url: 'https://example.com' }],
  tabs: { pinned: [], open: [{ url: 'https://news.example', title: 'News' }] },
  history: [{ url: 'https://h.example', title: 'h', visits: 1, lastVisitAt: 1 }],
  search: null,
};

/** Run code against the app's own bridge and store modules. */
const withApp = <T,>(page: Page, body: string, arg?: unknown) =>
  page.evaluate(
    async ([b, a]) => {
      const find = (name: string) => performance.getEntriesByType('resource').map((r) => r.name).find((n) => new URL(n).pathname === name) ?? name;
      const platform = await import(/* @vite-ignore */ find('/platform.ts'));
      const store = await import(/* @vite-ignore */ find('/store.ts'));
      return new Function('bridge', 'store', 'arg', `return (async () => { ${b} })()`)(platform.bridge, store, a);
    },
    [body, arg] as const,
  ) as Promise<T>;

async function openImport(page: Page, setup: string) {
  await openApp(page);
  await withApp(page, `bridge.findBrowsers = async () => [arg.p]; bridge.readBrowser = async () => arg.d; ${setup}; store.setUi({ panel: 'import-browser' })`, { p: PROFILE, d: DATA });
  await expect(page.getByTestId('import-browser-profile')).toBeVisible();
}

const sidebarCount = (page: Page, text: string) => page.getByTestId('sidebar').getByText(text, { exact: true }).count();

test.describe('import from another browser (faked main process)', () => {
  test('after the Keychain is denied, only passwords and logins stay ticked, so running again adds nothing twice', async ({ page }) => {
    await openImport(page, `bridge.importBrowserSecrets = async () => ({ error: 'keychain_denied' }); bridge.importBrowserExtensions = async () => ({ installed: 2, failed: 0 })`);
    await page.getByTestId('import-browser-run').click();
    await expect(page.getByTestId('import-browser-note')).toContainText('Press Import to try just those again');
    for (const k of ['bookmarks', 'tabs', 'history', 'extensions']) await expect(page.getByTestId(`import-kind-${k}`).locator('input')).not.toBeChecked();
    for (const k of ['passwords', 'cookies']) await expect(page.getByTestId(`import-kind-${k}`).locator('input')).toBeChecked();
    expect(await sidebarCount(page, 'Chrome bookmarks')).toBe(1);
    await page.getByTestId('import-browser-run').click();
    await expect(page.getByTestId('import-browser-note')).toContainText('Press Import');
    expect(await sidebarCount(page, 'Chrome bookmarks')).toBe(1);
  });

  test('every problem is told, not only the first', async ({ page }) => {
    await openImport(page, `bridge.importBrowserSecrets = async () => ({ error: 'keychain_denied' }); bridge.importBrowserExtensions = async () => ({ installed: 5, failed: 2 })`);
    await page.getByTestId('import-browser-run').click();
    const note = page.getByTestId('import-browser-note');
    await expect(note).toContainText('Passwords and logins were skipped');
    await expect(note).toContainText('2 extensions couldn’t be installed');
    // The sheet stays open, so the result is in the note and no toast covers the Import button.
    await expect(note).toContainText('Imported from Chrome');
    await expect(page.getByTestId('toast').filter({ hasText: 'Imported from' })).toHaveCount(0);
  });

  test('closing the sheet mid-run still tells the problem, in a toast', async ({ page }) => {
    await openImport(page, `window.__release = null; bridge.importBrowserSecrets = () => new Promise((r) => { window.__release = () => r({ error: 'keychain_denied' }); }); bridge.importBrowserExtensions = async () => ({ installed: 1, failed: 0 })`);
    await page.getByTestId('import-browser-run').click();
    await expect(page.getByTestId('import-progress')).toContainText('macOS may ask');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('import-browser')).toHaveCount(0);
    await page.evaluate(() => (window as any).__release());
    await expect(page.getByTestId('toast').last()).toContainText('Passwords and logins were skipped');
  });

  test('a run that only touches the sidebar offers Undo, and Undo takes it back', async ({ page }) => {
    await openImport(page, '');
    for (const k of ['passwords', 'cookies', 'extensions']) await page.getByTestId(`import-kind-${k}`).locator('input').uncheck();
    await page.getByTestId('import-browser-run').click();
    const toast = page.getByTestId('toast').last();
    await expect(toast).toContainText('Imported from Chrome');
    expect(await sidebarCount(page, 'Chrome bookmarks')).toBe(1);
    await toast.getByRole('button', { name: 'Undo' }).click();
    expect(await sidebarCount(page, 'Chrome bookmarks')).toBe(0);
  });

  test('a run with passwords has no Undo: those are not in the sidebar', async ({ page }) => {
    await openImport(page, `bridge.importBrowserSecrets = async () => ({ passwords: 4, cookies: 5 }); bridge.importBrowserExtensions = async () => ({ installed: 2, failed: 0 })`);
    await page.getByTestId('import-browser-run').click();
    await expect(page.getByTestId('toast').last()).toContainText('Imported from Chrome');
    await expect(page.getByTestId('toast').last().getByRole('button', { name: 'Undo' })).toHaveCount(0);
  });
});

test.describe('import from another browser: words', () => {
  test('it says it is looking, counts in words, and tells what it can bring when nothing is found', async ({ page }) => {
    await openApp(page);
    await withApp(page, `window.__found = null; bridge.findBrowsers = () => new Promise((r) => { window.__found = r; }); store.setUi({ panel: 'import-browser' })`);
    await expect(page.getByTestId('import-browser-looking')).toBeVisible();
    await page.evaluate(() => (window as any).__found([{ browser: 'chrome', profileDir: 'Default', profileName: 'Person 1', counts: { bookmarks: 1, history: 18234, passwords: 1, cookies: 1840 } }]));
    await expect(page.getByTestId('import-browser-looking')).toHaveCount(0);
    await expect(page.getByTestId('import-browser-profile')).toContainText('1 bookmark · 18,234 history pages · 1 password · 1,840 site cookies');
    await expect(page.getByTestId('import-kind-cookies')).toContainText('Website logins (1,840 cookies)');
  });

  test('nothing found names the browsers it can bring in', async ({ page }) => {
    await openApp(page);
    await withApp(page, `bridge.findBrowsers = async () => []; store.setUi({ panel: 'import-browser' })`);
    await expect(page.getByTestId('import-browser-none')).toContainText('Safari can’t be imported yet');
    await expect(page.getByTestId('import-browser-run')).toBeDisabled();
  });
});

test.describe('the browser list', () => {
  test('is a radio group that reads as one, and the Arc entry is a styled row under a heading', async ({ page }) => {
    await openApp(page);
    await withApp(page, `bridge.findBrowsers = async () => arg; bridge.readDefaultArcFile = async () => ({ path: 'x', text: '{}' }); store.setUi({ panel: 'import-browser' })`, [PROFILE, { ...PROFILE, browser: 'brave' }]);
    const radios = page.getByTestId('import-browser-list').locator('input[type=radio]');
    await expect(radios).toHaveCount(2);
    expect(await radios.first().evaluate((e) => getComputedStyle(e).borderTopLeftRadius)).not.toBe('5px');
    // The unpicked row is not dimmed.
    expect(await page.getByTestId('import-browser-profile').nth(1).locator('.list-row-text').evaluate((e) => getComputedStyle(e).opacity)).toBe('1');
    await expect(page.getByTestId('import-arc-sidebar')).toContainText('Spaces, pinned tabs and folders');
    expect(await page.getByTestId('import-arc-sidebar').evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe('0px');
    await expect(page.getByText('From Arc', { exact: true })).toBeVisible();
  });
});
