import { test, expect } from '@playwright/test';
import { openApp } from './fixtures';

test.describe('sidebar polish', () => {
  test('a Space with separate logins still shows its name', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-new-space').click();
    await page.getByTestId('space-name-input').fill('Home');
    await page.getByTestId('space-isolated').click();
    await page.getByTestId('space-done').click();
    const badge = page.getByTestId('space-isolated-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('aria-label', 'Separate logins');
    const w = await page.getByTestId('space-name').evaluate((n) => n.getBoundingClientRect().width);
    expect(w).toBeGreaterThan(48);
  });
});
