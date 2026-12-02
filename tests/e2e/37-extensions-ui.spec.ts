import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, savedState, MOD } from './fixtures';

const hooks = <T>(page: Page, fn: string, arg?: unknown) => page.evaluate(([f, a]) => new Function('t', 'arg', `return ${f}`)((window as any).__kiteTest, a), [fn, arg] as const) as Promise<T>;

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const STORE = `https://chromewebstore.google.com/detail/dark-pages/${ID}`;
const base = { source: 'store', version: '2.1.0', description: 'Dark mode everywhere', manifestVersion: 3, access: ['Save its own settings'], sites: ['All websites'], limits: [], hasPopup: true, hasOptions: true };
const preview = { ...base, token: 'tok1', name: 'Dark Pages', access: ['Read and change everything on every website you visit', 'Save its own settings'], limits: ['Uses right-click menu items, which Kite can’t provide'] };
const installed = (id: string, name: string, over: Record<string, unknown> = {}) => ({ ...base, id, name, enabled: true, installedAt: Date.now(), ...over });

const openExtensions = async (page: Page) => {
  await page.keyboard.press(`${MOD}+t`);
  await page.getByTestId('cb-input').fill('Extensions');
  await page.getByTestId('cb-result-action').first().click();
  await expect(page.getByTestId('extensions')).toBeVisible();
};

test.describe('Add to Kite bar', () => {
  test('shows on a store detail page, and not on a lookalike or another store page', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://chromewebstore.google.com.evil.com/detail/dark-pages/' + ID);
    await expect(page.getByTestId('store-bar')).toHaveCount(0);
    await newTab(page, 'http://chromewebstore.google.com/detail/dark-pages/' + ID);
    await expect(page.getByTestId('store-bar')).toHaveCount(0);
    await newTab(page, 'https://chromewebstore.google.com/category/extensions');
    await expect(page.getByTestId('store-bar')).toHaveCount(0);
    await newTab(page, STORE);
    await expect(page.getByTestId('store-bar')).toContainText('Add this extension to Kite');
    await newTab(page, `https://chrome.google.com/webstore/detail/dark-pages/${ID}`);
    await expect(page.getByTestId('store-bar-add')).toBeVisible();
  });

  test('Add shows the same review, confirm installs, and the bar then says it is added', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', preview);
    await newTab(page, STORE);
    await page.getByTestId('store-bar-add').click();
    await expect(page.getByTestId('ext-review')).toContainText('Add “Dark Pages”?');
    await expect(page.getByTestId('ext-access')).toContainText('every website');
    await expect(page.getByTestId('ext-limits')).toContainText('right-click');
    await page.getByTestId('ext-cancel').click();
    await expect(page.getByTestId('ext-review')).toHaveCount(0);
    await page.getByTestId('store-bar-add').click();
    await page.getByTestId('ext-install').click();
    await expect(page.getByTestId('toast').last()).toContainText('“Dark Pages” installed');
    await expect(page.getByTestId('store-bar-added')).toBeVisible();
    await page.getByTestId('store-bar-open').click();
    await expect(page.getByTestId('ext-x-1')).toBeVisible();
  });

  test('a store error shows inline', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', 'The Chrome Web Store didn’t answer.');
    await newTab(page, STORE);
    await page.getByTestId('store-bar-add').click();
    await expect(page.getByTestId('store-bar').getByTestId('ext-error')).toContainText('didn’t answer');
  });
});

test.describe('Extensions page', () => {
  const seed = (page: Page) => hooks(page, 't.setExtensions(arg)', [
    installed('x-1', 'Dark Pages', { storeId: ID, updatedAt: Date.now() - 2 * 86_400_000 }),
    installed('x-2', 'Tidy Tabs', { source: 'folder', hasPopup: false, hasOptions: false, sites: ['example.com'], access: ['Read and change pages on 1 site'], description: '' }),
    installed('x-3', 'Page Notes', { source: 'store', pendingUpdate: { version: '3.0.0', access: ['Read your browsing history'], sites: ['notes.example.org'] } }),
  ]);

  test('cards show name, version, source, updated time; Details explains access', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page);
    await expect(page.getByTestId('ext-grid').locator('article')).toHaveCount(3);
    await expect(page.getByTestId('ext-x-1')).toContainText('Dark Pages 2.1.0');
    await expect(page.getByTestId('ext-x-1').getByTestId('ext-source')).toHaveText('Web Store');
    await expect(page.getByTestId('ext-x-2').getByTestId('ext-source')).toHaveText('Unpacked');
    await expect(page.getByTestId('ext-x-1').getByTestId('ext-updated')).toHaveText('Updated 2 days ago');
    await expect(page.getByTestId('ext-x-2').getByTestId('ext-options')).toHaveCount(0);
    await page.getByTestId('ext-x-1').getByTestId('ext-details').click();
    await expect(page.getByTestId('ext-details-view')).toContainText('Dark Pages');
    await expect(page.getByTestId('ext-access')).toContainText('Save its own settings');
    await expect(page.getByTestId('ext-store-page')).toBeVisible();
    await page.getByTestId('ext-details-back').click();
    await expect(page.getByTestId('ext-grid')).toBeVisible();
    await page.getByTestId('ext-x-2').getByTestId('ext-details').click();
    await expect(page.getByTestId('ext-store-page')).toHaveCount(0);
    await expect(page.getByTestId('ext-sites')).toContainText('example.com');
  });

  test('an update that asks for more waits for a yes: dismiss keeps it, allow applies it', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page);
    const card = page.getByTestId('ext-x-3');
    await expect(card.getByTestId('ext-update')).toContainText('Needs your OK');
    await expect(card.getByTestId('ext-update-asks')).toContainText('Read your browsing history');
    await expect(card.getByTestId('ext-update-asks')).toContainText('notes.example.org');
    await card.getByTestId('ext-update-dismiss').click();
    await expect(card.getByTestId('ext-update')).toHaveCount(0);
    await expect(card).toContainText('2.1.0');
    await hooks(page, 't.setExtensions(arg)', [installed('x-3', 'Page Notes', { pendingUpdate: { version: '3.0.0', access: ['Read your browsing history'], sites: [] } })]);
    await card.getByTestId('ext-update-allow').click();
    await expect(page.getByTestId('toast').last()).toContainText('updated to 3.0.0');
    await expect(card.getByTestId('ext-update')).toHaveCount(0);
    await expect(card.getByTestId('ext-name')).toContainText('3.0.0');
    await expect(card.getByTestId('ext-updated')).toContainText('just now');
  });

  test('check for updates tells what happened', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page);
    await page.getByTestId('ext-check-updates').click();
    await expect(page.getByTestId('toast').last()).toContainText('All up to date');
    await hooks(page, 't.extensionUpdate = arg', { updated: 2, waiting: 1, failed: 0 });
    await page.getByTestId('ext-check-updates').click();
    await expect(page.getByTestId('toast').last()).toContainText('Updated 2 · 1 waiting for your OK');
  });

  test('the empty page points to the Web Store', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await expect(page.getByTestId('ext-empty')).toContainText('Add to Kite');
    await page.getByTestId('ext-open-store').click();
    await expect(page.getByTestId('extensions')).toHaveCount(0);
    await expect(page.locator('.row[data-active]')).toContainText(/chromewebstore/i);
  });
});

test.describe('Extensions button', () => {
  test('hidden with nothing installed; the menu lists what is on, pins, and manages', async ({ page }) => {
    await openApp(page);
    await expect(page.getByTestId('btn-extensions')).toHaveCount(0);
    await hooks(page, 't.setExtensions(arg)', [
      installed('x-1', 'Dark Pages'),
      installed('x-2', 'Tidy Tabs', { hasPopup: false, hasOptions: true }),
      installed('x-3', 'Off One', { enabled: false }),
    ]);
    await page.getByTestId('btn-extensions').click();
    const menu = page.getByTestId('ext-menu');
    await expect(menu.locator('.ext-menu-name')).toHaveText(['Dark Pages', 'Tidy Tabs']);
    await menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-open').click();
    await expect(menu).toHaveCount(0);
    await page.getByTestId('btn-extensions').click();
    await menu.getByTestId('ext-menu-x-2').getByTestId('ext-menu-open').click();
    expect(await hooks<string[]>(page, 't.calls')).toEqual(expect.arrayContaining(['extOpen:x-1:popup', 'extOpen:x-2:options']));

    await page.getByTestId('btn-extensions').click();
    await menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin').click();
    await expect(menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    expect((await savedState(page)).settings.pinnedExtensions).toEqual(['x-1']);
    await page.getByTestId('ext-pinned-x-1').click();
    expect(await hooks<string[]>(page, 't.calls')).toContain('extOpen:x-1:popup');

    await page.getByTestId('btn-extensions').click();
    await menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin').click();
    await expect(page.getByTestId('ext-pinned-x-1')).toHaveCount(0);
    await menu.getByTestId('ext-menu-manage').click();
    await expect(page.getByTestId('extensions')).toBeVisible();
  });

  test('a pin for an extension that was removed is forgotten', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages'), installed('x-2', 'Tidy Tabs')]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-2').getByTestId('ext-menu-pin').click();
    await page.keyboard.press('Escape');
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages')]);
    await expect(page.getByTestId('ext-pinned-x-2')).toHaveCount(0);
    expect((await savedState(page)).settings.pinnedExtensions).toEqual([]);
  });
});
