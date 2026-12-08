import { test, expect, openApp, MOD } from './fixtures';

test.describe('import from another browser (web build: no main process)', () => {
  test('the panel opens from the command bar and finds nothing', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+t`);
    await page.getByTestId('cb-input').fill('import from another browser');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('import-browser')).toBeVisible();
    await expect(page.getByTestId('import-browser-none')).toBeVisible();
    await expect(page.getByTestId('import-browser-run')).toBeDisabled();
  });

  test('Settings links to it', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+,`);
    await page.getByTestId('settings-search').fill('import');
    await page.getByTestId('settings-import-browser').click();
    await expect(page.getByTestId('import-browser')).toBeVisible();
  });
});
