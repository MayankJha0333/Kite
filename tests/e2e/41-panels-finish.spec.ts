import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, settled, todayRows } from './fixtures';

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
    // The editor is still fading out beside it for a moment: look at the list's own dim.
    const scrim = await page.locator('.sheet-scrim:not([data-leaving])').evaluate((el) => ({ anims: el.getAnimations().length, opacity: getComputedStyle(el).opacity }));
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
    await settled(page, 'auth-prompt');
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

  test('the Archive page closed in the middle of its entrance, or reopened in the middle of its exit, never jumps', async ({ page }) => {
    await openApp(page);
    // Opacity of the page on every frame, with the time each key was pressed.
    await page.evaluate(() => {
      const w = window as unknown as { __op: number[]; __marks: Record<string, number> };
      w.__op = [];
      w.__marks = {};
      const tick = () => {
        const el = document.querySelector('.lib-page');
        w.__op.push(el ? Number(getComputedStyle(el).opacity) : 0);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const mark = (name: string) => page.evaluate((n) => ((window as unknown as { __marks: Record<string, number> }).__marks[n] = (window as unknown as { __op: number[] }).__op.length), name);
    await page.keyboard.press('Meta+y');
    await page.waitForTimeout(70);
    await mark('esc');
    await page.keyboard.press('Escape');
    // Turning round is a retargeted transition on the same element, never a new keyframe animation.
    expect(await page.evaluate(() => document.querySelector('.lib-page')?.getAnimations().map((a) => a.constructor.name) ?? [])).not.toContain('CSSAnimation');
    await page.waitForTimeout(40);
    await mark('reopen');
    await page.keyboard.press('Meta+y');
    await page.waitForTimeout(500);
    const { op, marks } = await page.evaluate(() => ({ op: (window as unknown as { __op: number[] }).__op, marks: (window as unknown as { __marks: Record<string, number> }).__marks }));
    const atEsc = op[marks.esc - 1];
    const afterEsc = op.slice(marks.esc, marks.reopen);
    // Closing mid-entrance: it turns around from where it is, never above that.
    expect(Math.max(...afterEsc)).toBeLessThanOrEqual(atEsc + 0.3);
    // Reopening mid-exit: it turns around, never drops below where it was.
    const atReopen = op[marks.reopen - 1];
    expect(Math.min(...op.slice(marks.reopen))).toBeGreaterThanOrEqual(atReopen - 0.3);
    expect(op[op.length - 1]).toBe(1);
  });

  test('the sign-in sheet leaves with its exit on Cancel and on Sign In, then answers', async ({ page }) => {
    await openApp(page);
    for (const [id, button, answer] of [['auth-a', 'auth-cancel', null], ['auth-b', 'auth-submit', { user: 'kite', pass: '' }]] as const) {
      await page.evaluate((i) => window.__kiteTest!.authRequest({ id: i, host: 'router.local', realm: '', isProxy: false, secure: true, retry: false }), id);
      await page.getByTestId('auth-user').fill(answer ? 'kite' : '');
      await page.evaluate(() => {
        (window as unknown as { __left: boolean }).__left = false;
        new MutationObserver(() => {
          if (document.querySelector('.sheet-scrim[data-leaving]')) (window as unknown as { __left: boolean }).__left = true;
        }).observe(document.body, { subtree: true, childList: true, attributes: true });
      });
      await page.getByTestId(button).click();
      await expect(page.getByTestId('auth-prompt')).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { __left: boolean }).__left)).toBe(true);
      const answers = await page.evaluate(() => window.__kiteTest!.authAnswers);
      expect(answers[answers.length - 1]).toEqual({ id, answer });
    }
  });

  test('Settings takes keyboard focus when it opens and gives it back when it closes', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await todayRows(page).first().focus();
    await page.keyboard.press('Meta+Comma');
    await expect(page.getByTestId('settings')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('kite-page') || !!document.activeElement?.closest('.kite-page'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings')).toHaveCount(0);
    await expect(todayRows(page).first()).toBeFocused();
  });

  test('removing a History row with the keyboard keeps focus in the list', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://alpha.com/one');
    await newTab(page, 'https://beta.com');
    await page.keyboard.press('Meta+Shift+h');
    const rows = page.getByTestId('history-row');
    await expect(rows).toHaveCount(2);
    await rows.first().getByTestId('history-delete').focus();
    await page.keyboard.press('Space');
    await expect(rows).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.lib-page'))).toBe(true);
  });

  test('the words next to the Boosts master switch click it', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'news.example.com');
    await page.keyboard.press('Meta+Alt+b');
    await page.getByRole('button', { name: 'All Boosts' }).click();
    const master = page.getByTestId('boosts-master');
    await expect(master).toHaveAttribute('aria-checked', 'true');
    await page.getByText('Boosts on', { exact: true }).click();
    await expect(master).toHaveAttribute('aria-checked', 'false');
  });

  test('an empty Downloads panel is a line of text, with no header and no contour field', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.keyboard.press('Meta+t');
    await page.getByTestId('cb-input').fill('downloads');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('downloads-empty')).toBeVisible();
    await expect(page.locator('[data-testid="downloads"] [data-testid="downloads-clear"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="downloads"] .section-label', { hasText: 'Recent' })).toHaveCount(0);
    await expect(page.locator('[data-testid="downloads"] .contour-field')).toHaveCount(0);
  });

  test('red ghost buttons stay red on hover', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://alpha.com/one');
    await page.keyboard.press('Meta+Shift+h');
    const clear = page.getByTestId('history-clear');
    const rest = await clear.evaluate((el) => getComputedStyle(el).color);
    await clear.hover();
    expect(await clear.evaluate((el) => getComputedStyle(el).color)).toBe(rest);
  });

  test('the zap hint fades out instead of vanishing', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'news.example.com');
    await page.keyboard.press('Meta+Alt+b');
    await page.getByTestId('boost-zap').click();
    await expect(page.getByTestId('zap-hint')).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __left: boolean }).__left = false;
      new MutationObserver(() => {
        if (document.querySelector('.zap-hint[data-leaving]')) (window as unknown as { __left: boolean }).__left = true;
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('zap-hint')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __left: boolean }).__left)).toBe(true);
  });
});
