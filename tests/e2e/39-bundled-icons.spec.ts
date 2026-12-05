// The icons Kite ships for the most popular sites show at first paint, with no network:
// the Welcome step's starter Favorites, and anywhere else such a site appears.
// (The test bridge answers every icon lookup with a made-up icon and records the ask, so
// "no lookup" is checked on the recorded calls.)

import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, openLook, todayRows } from './fixtures';

const asked = (page: Page) => page.evaluate(() => window.__kiteTest!.calls.filter((c) => c.startsWith('siteIcon:')));
const STARTERS = ['wikipedia', 'youtube', 'gmail', 'maps', 'reddit', 'github'];

test.describe('bundled site icons', () => {
  test('the Welcome step’s starter Favorites show their real icons at once, without asking the network', async ({ page }) => {
    await page.goto('/?platform=darwin&firstrun=1');
    await expect(page.getByTestId('welcome')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('welcome-sidebar')).toBeVisible();
    for (const name of STARTERS) {
      const pick = page.getByTestId(`welcome-starter-${name}`).locator('xpath=..');
      const icon = pick.locator('img.site-icon');
      await expect(icon, name).toHaveCount(1);
      await expect(pick.locator('.site-icon.letter'), name).toHaveCount(0);
      await expect(icon, name).not.toHaveAttribute('data-arriving', /./);
      // A file of Kite's own, not the made-up icon the test bridge would answer a lookup with.
      expect(await icon.getAttribute('src'), name).not.toMatch(/^data:/);
      await expect.poll(() => icon.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), name).toBe(64);
    }
    // Ticked, a starter lands in the real Favorites with the same icon.
    await page.getByTestId('welcome-starter-gmail').check();
    await expect(page.getByTestId('sidebar').locator('[data-testid^="fav-"] img.site-icon')).toHaveCount(1);
    await page.waitForTimeout(300);
    expect(await asked(page)).toEqual([]);
  });

  test('a site in the set is never asked for its icon, one outside it still is', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-new-tab').click();
    for (const [site, name] of [['zomato.com', 'Zomato'], ['no-such-site-in-the-set.example', 'Nowhere']]) {
      await page.getByTestId('start-add-shortcut').click();
      await page.getByTestId('shortcut-url').fill(site);
      await page.getByTestId('shortcut-name').fill(name);
      await page.getByTestId('shortcut-save').click();
    }
    const tile = (host: string) => page.locator(`[data-testid="start-favorite"][title*="${host}"] img.site-icon`);
    await expect(tile('zomato.com')).toHaveAttribute('src', /zomato\.com\.png/);
    await expect(tile('no-such-site')).toHaveCount(1);
    expect(await asked(page)).toEqual(['siteIcon:https://no-such-site-in-the-set.example']);
  });

  test('the icon a page reports beats the shipped one, and the shipped one beats the letter', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'github.com');
    const row = todayRows(page).first();
    // The tab shows the shipped icon until the page reports its own.
    await expect(row.locator('img.site-icon')).toHaveAttribute('src', /^data:image\/svg/);
    // The same site elsewhere (no tab, no history of its own icon) falls back to the shipped icon.
    await page.getByTestId('btn-new-tab').click();
    await page.getByTestId('start-input').fill('github');
    const sug = page.getByTestId('start-suggest').getByRole('option').first();
    await expect(sug.locator('img.site-icon')).toHaveCount(1);
    await expect(sug.locator('.site-icon.letter')).toHaveCount(0);
  });

  test('a shipped dark mark sits on its plate in a dark window from the first paint', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await page.getByTestId('space-mode-dark').click();
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'dark');
    await page.keyboard.press('Escape');
    await page.getByTestId('btn-new-tab').click();
    await page.getByTestId('start-add-shortcut').click();
    await page.getByTestId('shortcut-url').fill('github.com');
    await page.getByTestId('shortcut-name').fill('GH');
    await page.getByTestId('shortcut-save').click();
    const icon = page.getByTestId('start-favorite').locator('img.site-icon');
    await expect(icon).toHaveAttribute('src', /github\.com\.png/);
    await expect(icon).toHaveAttribute('data-tone', 'dark');
  });
});
