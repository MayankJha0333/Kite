import { test, expect, type Page } from '@playwright/test';
import { MOD, activeRowTitle, newTab, openApp, settingsTab, todayRows, visibleFrame } from './fixtures';

/** Record ⌘← as Go Back in Settings → Shortcuts, as the owner did. */
async function recordBackAsCmdLeft(page: Page) {
  await page.keyboard.press(`${MOD}+Comma`);
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.getByTestId(`settings-${settingsTab('keys')}`).click();
  await page.getByTestId('key-btn-back').click();
  await page.keyboard.press(`${MOD}+ArrowLeft`);
  await expect(page.getByTestId('key-caps-back')).toContainText('←');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings')).toHaveCount(0);
}

test.describe('Back returns to the tab a link came from', () => {
  test('⌘← in a tab a link opened shows the first tab and closes the new one; Reopen Closed Tab brings it back', async ({ page }) => {
    await openApp(page);
    await recordBackAsCmdLeft(page);
    await newTab(page, 'a.com');
    await visibleFrame(page).locator('#blank').click();
    await expect(todayRows(page)).toHaveCount(2);
    expect(await activeRowTitle(page)).toBe('newtab.test');
    await expect(page.getByTestId('btn-back')).toBeEnabled();

    await visibleFrame(page).locator('body').click();
    await page.keyboard.press(`${MOD}+ArrowLeft`);
    await expect(todayRows(page)).toHaveCount(1);
    expect(await activeRowTitle(page)).toBe('a.com');
    await expect(page.getByTestId('url-pill')).toHaveText('a.com');

    await page.keyboard.press(`${MOD}+Shift+t`);
    await expect(todayRows(page)).toHaveCount(2);
    expect(await activeRowTitle(page)).toBe('newtab.test');
  });

  test('a tab with its own history goes back in the page first, then to the tab it came from', async ({ page }) => {
    await openApp(page);
    await recordBackAsCmdLeft(page);
    await newTab(page, 'a.com');
    await visibleFrame(page).locator('#blank').click();
    expect(await activeRowTitle(page)).toBe('newtab.test');
    await visibleFrame(page).locator('#same').click();
    await expect(page.getByTestId('url-pill')).toContainText('newtab.test/page-2');

    await page.keyboard.press(`${MOD}+ArrowLeft`);
    await expect(page.getByTestId('url-pill')).toHaveText('newtab.test');
    await expect(todayRows(page)).toHaveCount(2);
    await expect(page.getByTestId('btn-back')).toBeEnabled();

    await page.getByTestId('btn-back').click();
    await expect(todayRows(page)).toHaveCount(1);
    expect(await activeRowTitle(page)).toBe('a.com');
  });

  test('a tab opened from the command bar has nowhere to go back to', async ({ page }) => {
    await openApp(page);
    await recordBackAsCmdLeft(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await expect(page.getByTestId('btn-back')).toBeDisabled();
    await page.keyboard.press(`${MOD}+ArrowLeft`);
    await expect(todayRows(page)).toHaveCount(2);
    expect(await activeRowTitle(page)).toBe('b.com');
  });
  test('⌘← while typing in one of Kite\u2019s own fields moves the caret and leaves the page where it is', async ({ page }) => {
    await openApp(page);
    await recordBackAsCmdLeft(page);
    await newTab(page, 'a.com');
    await visibleFrame(page).locator('#blank').click();
    await expect(todayRows(page)).toHaveCount(2);
    // The command bar's field has the focus: the key is its own (start of the line), not Go Back.
    await page.keyboard.press(`${MOD}+l`);
    const input = page.getByTestId('cb-input');
    await expect(input).toBeFocused();
    await input.fill('some words');
    await page.keyboard.press(`${MOD}+ArrowLeft`);
    await expect(todayRows(page)).toHaveCount(2);
    expect(await activeRowTitle(page)).toBe('newtab.test');
    await page.keyboard.press('Escape');
    // With the focus back on the page, the same key goes back.
    await visibleFrame(page).locator('body').click();
    await page.keyboard.press(`${MOD}+ArrowLeft`);
    await expect(todayRows(page)).toHaveCount(1);
    expect(await activeRowTitle(page)).toBe('a.com');
  });
});
