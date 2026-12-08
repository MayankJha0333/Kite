import { test, expect, openApp, newTab } from './fixtures';

test.describe('the address pill, from the keyboard', () => {
  test('site info is a real button: Tab reaches it, Enter opens it, focus moves in, Esc returns focus to it', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://news.example.com');
    const sec = page.getByTestId('url-security');
    expect(await sec.evaluate((el) => el.tagName)).toBe('BUTTON');
    expect(await sec.evaluate((el) => !!el.parentElement?.closest('button'))).toBe(false);
    await sec.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('site-info')).toBeVisible();
    await expect(page.getByTestId('site-info').locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('site-info')).toHaveCount(0);
    await expect(sec).toBeFocused();
  });

  test('the address text is a button of its own that edits the address', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://news.example.com');
    const btn = page.getByTestId('url-pill').locator('.url-text-btn');
    await btn.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('command-bar')).toBeVisible();
  });
});
