import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab } from './fixtures';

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

  test('moving from one sheet to the next keeps the window dimmed: the scrim does not fade in again', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'news.example.com');
    await page.keyboard.press('Meta+Alt+b');
    await expect(page.getByTestId('boost-editor')).toBeVisible();
    await page.getByRole('button', { name: 'All Boosts' }).click();
    await expect(page.getByTestId('boosts-list')).toBeVisible();
    const scrim = await page.locator('.sheet-scrim').evaluate((el) => ({ anims: el.getAnimations().length, opacity: getComputedStyle(el).opacity }));
    expect(scrim).toEqual({ anims: 0, opacity: '1' });
  });

  test('the Archive can be undone: one row and the whole Archive both come back', async ({ page }) => {
    await openApp(page);
    for (const u of ['alpha.com', 'beta.com', 'gamma.com']) await newTab(page, u);
    await page.getByTestId('btn-clear-today').click();
    await page.keyboard.press('Meta+y');
    await expect(page.getByTestId('archive-row')).toHaveCount(3);
    await page.getByTestId('archive-row').first().hover();
    await page.getByTestId('archive-row').first().getByTestId('archive-delete').click();
    await expect(page.getByTestId('archive-row')).toHaveCount(2);
    await page.getByTestId('toast').filter({ hasText: 'Removed from the Archive' }).getByText('Undo').click();
    await expect(page.getByTestId('archive-row')).toHaveCount(3);
    await page.getByTestId('archive-clear').click();
    await page.getByTestId('archive-clear-confirm').click();
    await expect(page.getByTestId('archive-empty')).toBeVisible();
    await page.getByTestId('toast').filter({ hasText: 'Cleared the Archive (3 items)' }).getByText('Undo').click();
    await expect(page.getByTestId('archive-row')).toHaveCount(3);
  });

  test('the sign-in sheet keeps space between its notices and fields', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.__kiteTest!.authRequest({ id: 'auth-gap', host: 'router.local', realm: 'Admin', isProxy: false, secure: false, retry: true }));
    const box = (id: string) => page.getByTestId(id).boundingBox();
    const retry = (await box('auth-retry'))!;
    const insecure = (await box('auth-insecure'))!;
    const user = (await page.getByTestId('auth-user').locator('xpath=ancestor::label[1]').boundingBox())!;
    expect(insecure.y - (retry.y + retry.height)).toBeGreaterThanOrEqual(6);
    expect(user.y - (insecure.y + insecure.height)).toBeGreaterThanOrEqual(10);
  });

  test('the sign-in error is red text on the neutral well, with an icon, not a red field', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.__kiteTest!.authRequest({ id: 'auth-err', host: 'router.local', realm: '', isProxy: false, secure: true, retry: true }));
    const retry = page.getByTestId('auth-retry');
    await expect(retry.locator('svg')).toHaveCount(1);
    const [fill, plain] = await page.evaluate(() => {
      const a = getComputedStyle(document.querySelector('[data-testid="auth-retry"]')!).backgroundColor;
      const b = getComputedStyle(document.querySelector('.sheet-sub')!.parentElement!).backgroundColor;
      return [a, b];
    });
    expect(fill).not.toBe(plain);
    expect(fill).not.toMatch(/^rgba?\(\s*(1[7-9]\d|2\d\d)\s*,\s*(\d{1,2}),\s*(\d{1,2})/); // never a red plate
  });
});
