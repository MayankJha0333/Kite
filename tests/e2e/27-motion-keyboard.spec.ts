import { test, expect, openApp, newTab, todayRows, pinnedRows, settledRows, MOD } from './fixtures';
import { sidebarState } from './sidebarState';

/** The entrance of the next Today row to be made, read before it has played. */
const entrance = () =>
  new Promise<{ duration: unknown; from: unknown; opacity: unknown }>((resolve) => {
    const list = document.querySelector('[data-testid="today-list"]')!;
    const before = new Set(list.querySelectorAll('[data-flip]'));
    new MutationObserver((_, seen) => {
      const row = [...list.querySelectorAll<HTMLElement>('[data-flip]')].find((r) => !before.has(r));
      if (!row) return;
      seen.disconnect();
      const a = row.getAnimations().find((x) => !(x instanceof CSSTransition) && !(x instanceof CSSAnimation))!;
      const kf = (a.effect as KeyframeEffect).getKeyframes()[0];
      resolve({ duration: a.effect!.getTiming().duration, from: kf.transform, opacity: kf.opacity });
    }).observe(list, { childList: true });
  });

/** Rows currently gliding (flip.ts) under the sidebar, by their flip key. */
const gliding = (page: import('@playwright/test').Page) =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sb-scroll [data-flip]')].filter((el) => el.getAnimations().some((a) => a.id === 'flip')).map((el) => el.dataset.flip));

test.describe('motion', () => {
  test('pinning a tab glides it into place; the rows it left behind move up', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await newTab(page, 'c.com');
    await expect(todayRows(page)).toHaveCount(3);
    const cId = await todayRows(page).first().getAttribute('data-flip');
    await page.keyboard.press(`${MOD}+d`); // pin c.com (the active, top row)
    await expect(pinnedRows(page)).toHaveCount(1);
    // The pinned row and the rows that moved up are animating, from their old positions.
    const moving = await gliding(page);
    expect(moving).toContain(cId);
    expect(moving.length).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(400);
    expect(await gliding(page)).toEqual([]);
  });

  test('a row made from the keyboard arrives from the sidebar\'s edge; rows closing a gap settle quickly', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await settledRows(page);
    await page.keyboard.press(`${MOD}+t`);
    await page.getByTestId('cb-input').fill('c.com');
    // Read in the commit that makes the row, before any of it has played.
    const entering = page.evaluate(entrance);
    await page.getByTestId('cb-input').press('Enter');
    expect(await entering).toEqual({ duration: 150, from: 'translateX(-6px) scale(0.98)', opacity: '0' });
    await expect(todayRows(page)).toHaveCount(3);
    await settledRows(page);
    // Closing it: the rows below move up, and are at rest well inside 300ms.
    await page.keyboard.press(`${MOD}+w`);
    await expect(todayRows(page)).toHaveCount(2);
    await page.waitForTimeout(300);
    expect(await gliding(page)).toEqual([]);
  });

  test('with the sidebar on the right a new row comes from the right', async ({ page }) => {
    const { ids: _ids, ...state } = sidebarState();
    (state.settings as Record<string, unknown>).sidebarSide = 'right';
    await openApp(page, { state });
    await settledRows(page);
    const entering = page.evaluate(entrance);
    await newTab(page, 'c.com');
    expect((await entering).from).toBe('translateX(6px) scale(0.98)');
  });

  test('a closed row leaves as a picture of itself, and is gone from the list at once', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await settledRows(page);
    const seen = await page.evaluate(async () => {
      document.querySelector<HTMLElement>('.row[data-active] .row-close')!.click();
      await Promise.resolve();
      const ghost = document.querySelector<HTMLElement>('.row-ghost')!;
      const anim = ghost.getAnimations()[0];
      return {
        rows: document.querySelectorAll('[data-testid="today-list"] [data-testid^="row-"]').length,
        findable: ghost.querySelectorAll('[data-testid], [data-flip], [id]').length + Number(ghost.matches('[data-testid], [data-flip], [id], [data-active]')),
        text: ghost.textContent,
        inert: [ghost.getAttribute('aria-hidden'), ghost.hasAttribute('inert'), getComputedStyle(ghost).pointerEvents],
        duration: anim.effect!.getTiming().duration,
        to: (anim.effect as KeyframeEffect).getKeyframes()[1].transform,
      };
    });
    expect(seen).toEqual({ rows: 1, findable: 0, text: '', inert: ['true', true, 'none'], duration: 120, to: 'translateX(-6px) scale(0.96)' });
    await expect(page.locator('.row-ghost')).toHaveCount(0);
  });

  test('with reduced motion a row neither travels in nor leaves a picture behind', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    expect(await todayRows(page).first().evaluate((el) => el.getAnimations().filter((a) => !(a instanceof CSSTransition)).length)).toBe(0);
    const ghosts = await page.evaluate(async () => {
      document.querySelector<HTMLElement>('.row[data-active] .row-close')!.click();
      await Promise.resolve();
      return document.querySelectorAll('.row-ghost').length;
    });
    expect(ghosts).toBe(0);
  });

  test('a keyboard-focused row shows a real ring, drawn inside the row', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await todayRows(page).first().focus();
    await page.keyboard.press('ArrowDown');
    const row = todayRows(page).nth(1);
    await expect(row).toBeFocused();
    expect(await row.evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineOffset])).toEqual(['solid', '-2px']);
  });

  test('switching tabs and opening the command bar are instant', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await page.keyboard.press(`${MOD}+t`);
    const cbAnims = await page.locator('.cb').evaluate((el) => el.getAnimations().length);
    expect(cbAnims).toBe(0);
    await page.keyboard.press('Escape');
    await todayRows(page).nth(1).click();
    const slotAnims = await page.locator('.surface-slot[data-visible]').first().evaluate((el) => el.getAnimations().length);
    expect(slotAnims).toBe(0);
  });

  test('reduce motion keeps fades and colour feedback but drops movement', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-general').click();
    await page.getByTestId('set-motion').click();
    await expect(page.getByTestId('app')).toHaveAttribute('data-motion', 'reduced');
    await page.keyboard.press('Escape');
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await page.keyboard.press(`${MOD}+d`);
    expect(await gliding(page)).toEqual([]); // no glide…
    await page.keyboard.press(`${MOD}+y`);
    // …but the Archive page still fades in and out: a transition on opacity alone, no transform.
    const props = await page.getByTestId('library').evaluate((el) => getComputedStyle(el).transitionProperty.split(',').map((p) => p.trim()));
    expect(props).toContain('opacity');
    expect(props).not.toContain('transform');
    await page.keyboard.press('Escape');
    // It is drawn leaving for a moment (a fade), not cut.
    await expect(page.locator('[data-testid="library"][data-leaving]')).toHaveCount(1);
    await expect(page.getByTestId('library')).toHaveCount(0);
  });
});

test.describe('keyboard', () => {
  test('tabs in the sidebar can be reached and opened from the keyboard', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await newTab(page, 'c.com');
    // The selected row is the one tab stop; arrows move, Enter opens.
    await todayRows(page).first().focus();
    await expect(todayRows(page).first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(todayRows(page).nth(1)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(todayRows(page).nth(2)).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('url-pill')).toHaveText('a.com');
    await page.keyboard.press('ArrowUp');
    await expect(todayRows(page).nth(1)).toBeFocused();
  });
});
