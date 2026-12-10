import { test, expect, openApp, MOD } from './fixtures';
import type { Page } from '@playwright/test';

/** Every transition running on the page right now, as "selector property". */
const running = (page: Page, root: string) =>
  page.evaluate((r) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll(`${r}, ${r} *`)) for (const a of el.getAnimations()) if (a instanceof CSSTransition) out.push(`${(el as HTMLElement).className} ${a.transitionProperty}`);
    return out;
  }, root);

test.describe('motion: Reduce Motion keeps the keyboard instant', () => {
  for (const how of ['the system setting', "Kite's switch"] as const) {
    test(`command bar selection and menu focus start no fade (${how})`, async ({ page }) => {
      if (how === 'the system setting') await page.emulateMedia({ reducedMotion: 'reduce' });
      await openApp(page);
      if (how !== 'the system setting') {
        await page.keyboard.press(`${MOD}+Comma`);
        await page.getByTestId('settings-general').click();
        await page.getByTestId('set-motion').click();
        await expect(page.getByTestId('app')).toHaveAttribute('data-motion', 'reduced');
        await page.keyboard.press('Escape');
      }
      await page.keyboard.press(`${MOD}+t`);
      await expect(page.getByTestId('cb-input')).toBeVisible();
      await page.waitForTimeout(250);
      await page.keyboard.press('ArrowDown');
      expect(await running(page, '.cb-list')).toEqual([]);
    });
  }
});
