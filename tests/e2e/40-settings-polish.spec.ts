import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, savedState, MOD, settingsTab } from './fixtures';

async function openSettings(page: Page, section?: string) {
  await page.keyboard.press(`${MOD}+Comma`);
  await expect(page.getByTestId('settings')).toBeVisible();
  if (section) await page.getByTestId(`settings-${settingsTab(section)}`).click();
}

const undo = (page: Page) => page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click();

test.describe('settings: nothing is lost in one click', () => {
  test('Clear history can be undone', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await openSettings(page, 'privacy');
    await page.getByTestId('set-clear-history').click();
    expect((await savedState(page)).history).toEqual([]);
    await undo(page);
    await expect.poll(async () => (await savedState(page)).history.length).toBeGreaterThan(0);
  });

  test('Reset layout can be undone', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'layout');
    await page.getByTestId('set-side-right').click();
    await page.getByTestId('set-reset-appearance').click();
    await expect(page.getByTestId('app')).toHaveAttribute('data-side', 'left');
    await undo(page);
    await expect(page.getByTestId('app')).toHaveAttribute('data-side', 'right');
  });

  test('Delete rule can be undone', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('Meta+t');
    await page.getByTestId('cb-input').fill('link routing');
    await page.keyboard.press('Enter');
    await page.getByTestId('route-add').click();
    await page.getByTestId('route-delete').click();
    await expect(page.getByTestId('route-row')).toHaveCount(0);
    await undo(page);
    await expect(page.getByTestId('route-row')).toHaveCount(1);
  });

  test('Delete Boost can be undone', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'news.example.com');
    await page.keyboard.press(`${MOD}+Alt+b`);
    await page.getByTestId('boost-delete').click();
    await expect(page.getByTestId('boost-row')).toHaveCount(0);
    await undo(page);
    await expect(page.getByTestId('boost-row')).toHaveCount(1);
  });
});
