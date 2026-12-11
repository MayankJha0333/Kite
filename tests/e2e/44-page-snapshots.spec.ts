import { test, expect, openApp, newTab, todayRows, visibleFrame, MOD } from './fixtures';

const slow = (page: import('@playwright/test').Page, ms: number) => page.evaluate((v) => (window.__kiteTest!.loadDelayMs = v), ms);
const asleep = (page: import('@playwright/test').Page) => todayRows(page).and(page.locator('[data-asleep]'));

test.describe('page snapshots: Back and waking show the page at once', () => {
  test('Back covers the slot with the page as it was, then fades it out once the live page has loaded', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await visibleFrame(page).locator('#same').click();
    await expect(page.getByTestId('url-pill')).toContainText('a.com/page-2');
    await page.waitForTimeout(700);
    await expect(page.getByTestId('page-snapshot')).toHaveCount(0);

    await slow(page, 900);
    await page.getByTestId('btn-back').click();
    const cover = page.getByTestId('page-snapshot');
    await expect(cover).toBeVisible();
    // It is the picture of the page being returned to, not the one being left.
    const src = decodeURIComponent((await cover.getAttribute('src'))!);
    expect(src).toContain('a.com');
    expect(src).not.toContain('page-2');
    await expect(cover).toHaveCount(0, { timeout: 4000 });
    await expect(page.getByTestId('url-pill')).toHaveText('a.com');
  });

  test('a tab that was asleep shows its last picture while its page loads', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-general').click();
    await page.getByTestId('set-awake').fill('3');
    await page.keyboard.press('Escape');
    for (const site of ['a.com', 'b.com', 'c.com', 'd.com', 'e.com']) {
      await newTab(page, site);
      await page.waitForTimeout(700); // the page settles and is pictured
    }
    await expect(asleep(page)).toHaveCount(2);
    await slow(page, 900);
    await asleep(page).first().click();
    await expect(page.getByTestId('page-snapshot')).toBeVisible();
    await expect(page.getByTestId('page-snapshot')).toHaveCount(0, { timeout: 4000 });
  });

  test('a page that was never pictured shows no cover, and the string still runs while it streams in', async ({ page }) => {
    await openApp(page);
    await slow(page, 900);
    await newTab(page, 'f.com');
    await expect(page.getByTestId('page-snapshot')).toHaveCount(0);
    await expect(page.getByTestId('page-thread')).toBeVisible();
  });
});
