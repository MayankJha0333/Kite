import { test, expect, openApp, newTab } from './fixtures';

const STORE = 'https://chromewebstore.google.com/detail/dark-pages/abcdefghijklmnopabcdefghijklmnop';

test.describe('page overlays leave without moving under Reduce Motion', () => {
  test('the Favorite popover only fades as it leaves', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openApp(page);
    await page.getByTestId('btn-new-tab').click();
    await page.getByTestId('start-add-shortcut').click();
    const pop = page.getByTestId('shortcut-editor');
    await expect(pop).toBeVisible();
    await page.waitForTimeout(300);
    // Read it in the same task as the click: the fade is over in 120ms.
    const seen = await pop.evaluate(async (e) => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(r));
      return { leaving: e.hasAttribute('data-leaving'), transform: getComputedStyle(e).transform };
    });
    expect(seen).toEqual({ leaving: true, transform: 'none' });
    await expect(pop).toHaveCount(0);
  });
});

test.describe('the store bar', () => {
  test('hides by fading out, then goes', async ({ page }) => {
    await openApp(page);
    await newTab(page, STORE);
    const bar = page.getByTestId('store-bar');
    await expect(bar).toBeVisible();
    await page.waitForTimeout(300);
    const leaving = await bar.evaluate(async (e) => {
      document.querySelector<HTMLElement>('[data-testid=store-bar-close]')!.click();
      await new Promise((r) => requestAnimationFrame(r));
      return e.hasAttribute('data-leaving');
    });
    expect(leaving).toBe(true);
    await expect(bar).toHaveCount(0);
  });
});
