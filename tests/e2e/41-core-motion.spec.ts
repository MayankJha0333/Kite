import { test, expect, openApp, openCustomize, newTab, todayRows, MOD } from './fixtures';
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

test.describe('motion: the segmented control slides its pill', () => {
  const pill = (page: Page, id: string) =>
    page.getByTestId(id).evaluate((el) => {
      const cs = getComputedStyle(el, '::before');
      const track = el.getBoundingClientRect();
      const m = new DOMMatrix(cs.transform);
      return { x: m.m41, width: parseFloat(cs.width), track: track.width, running: el.getAnimations({ subtree: true }).some((a) => a instanceof CSSTransition && a.transitionProperty === 'transform') };
    });

  test('choosing a segment moves one pill to it and keeps aria-checked', async ({ page }) => {
    await openApp(page);
    await openCustomize(page);
    const before = await pill(page, 'cz-density');
    expect(before.x).toBeCloseTo(before.width * 1, 0); // "Comfortable" is the middle of three
    await page.getByTestId('cz-density-roomy').click();
    await expect(page.getByTestId('cz-density-roomy')).toHaveAttribute('aria-checked', 'true');
    // In motion right after the click, and at rest on the last segment.
    expect((await pill(page, 'cz-density')).running).toBe(true);
    await page.waitForTimeout(400);
    const after = await pill(page, 'cz-density');
    expect(after.running).toBe(false);
    expect(after.x).toBeCloseTo(after.width * 2, 0);
    expect(after.width * 3).toBeCloseTo(after.track - 4, 0);
  });

  test('under Reduce Motion the pill changes place at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openApp(page);
    await openCustomize(page);
    await page.getByTestId('cz-density-roomy').click();
    expect((await pill(page, 'cz-density')).running).toBe(false);
  });
  test('the toast’s Undo sinks under the pointer like every other button', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    const row = todayRows(page).first();
    await row.hover();
    await row.locator('[data-testid^="close-"]').click();
    const undo = page.getByTestId('toast').getByText('Undo');
    await undo.hover();
    await page.mouse.down();
    await expect.poll(() => undo.evaluate((el) => getComputedStyle(el).scale + '|' + getComputedStyle(el).transform)).toMatch(/0\.97|matrix\(0\.97/);
    await page.mouse.up();
  });
});
