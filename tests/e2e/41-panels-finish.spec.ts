import type { Page } from '@playwright/test';
import { test, expect, openApp } from './fixtures';

async function openRouting(page: Page) {
  await page.keyboard.press('Meta+t');
  await page.getByTestId('cb-input').fill('link routing');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('routing-panel')).toBeVisible();
}

test.describe('panels: one way in, one way out', () => {
  test('Done leaves the way Esc does: the sheet is drawn leaving, then goes', async ({ page }) => {
    await openApp(page);
    await openRouting(page);
    // Watch the DOM for the leaving state: it lasts about 140ms, too short to poll.
    await page.evaluate(() => {
      (window as unknown as { __left: boolean }).__left = false;
      new MutationObserver(() => {
        if (document.querySelector('.sheet-scrim[data-leaving]')) (window as unknown as { __left: boolean }).__left = true;
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('routing-panel')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __left: boolean }).__left)).toBe(true);
  });

  test('a sheet opened from a Settings row sits over Settings; Esc closes only the sheet and Settings is not redrawn', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('Meta+Comma');
    await expect(page.getByTestId('settings')).toBeVisible();
    await page.getByTestId('settings-open-routing').click();
    await expect(page.getByTestId('routing-panel')).toBeVisible();
    // Settings is still there, under the sheet.
    await expect(page.getByTestId('settings')).toBeVisible();
    await page.getByTestId('settings').evaluate((el) => ((el as HTMLElement & { __same?: boolean }).__same = true));
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('routing-panel')).toHaveCount(0);
    await expect(page.getByTestId('settings')).toBeVisible();
    // The same element: it was never unmounted, so it did not fade in again.
    expect(await page.getByTestId('settings').evaluate((el) => (el as HTMLElement & { __same?: boolean }).__same)).toBe(true);
  });
});
