import { test, expect } from '@playwright/test';
import { openApp, settledRows, MOD } from './fixtures';
import { sidebarState } from './sidebarState';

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


const seeded = async (page: import('@playwright/test').Page, opts: Parameters<typeof sidebarState>[0] = {}) => {
  const { ids, ...state } = sidebarState(opts);
  await page.addInitScript(() => {
    localStorage.setItem('kite-taught', JSON.stringify({ pinned: true, today: true }));
    localStorage.setItem('kite.favoritesHintClosed', '1');
  });
  await openApp(page, { state });
  await settledRows(page);
  return ids;
};
const flipping = (page: import('@playwright/test').Page) =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sb-scroll [data-flip]')].filter((el) => el.getAnimations().some((a) => a.id === 'flip')).map((el) => el.dataset.flip));

test.describe('sidebar motion', () => {
  test('the divider and New Tab row travel with the rows when a tab is pinned', async ({ page }) => {
    await seeded(page);
    await page.getByTestId('today-list').locator('[data-testid^="row-"]').first().click();
    await page.keyboard.press(`${MOD}+d`);
    const moving = await flipping(page);
    expect(moving).toContain('sb-head');
    expect(moving).toContain('new-tab');
  });

  test('a dropped row settles from under the pointer, not from where it was picked up', async ({ page }) => {
    const ids = await seeded(page, { today: 6 });
    const first = page.getByTestId(`row-${ids.today[0]}`);
    const last = page.getByTestId(`row-${ids.today[5]}`);
    const a = (await first.boundingBox())!;
    const b = (await last.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, a.y + 20, { steps: 3 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height - 3, { steps: 10 });
    await page.mouse.up();
    const start = await first.evaluate((el) => {
      const anim = el.getAnimations().find((x) => x.id === 'flip');
      const kf = anim && (anim.effect as KeyframeEffect).getKeyframes()[0];
      const m = kf && new DOMMatrixReadOnly(String(kf.transform));
      return m ? { y: m.m42, flying: el.hasAttribute('data-flying') } : null;
    });
    expect(start).not.toBeNull();
    // The old slot was five rows (~200px) above its new one; the pointer was at the new one.
    expect(Math.abs(start!.y)).toBeLessThan(100);
    expect(start!.flying).toBe(true);
    await settledRows(page);
    await expect(first).not.toHaveAttribute('data-flying', /.*/);
  });

  test('opening a folder reveals its rows once, in step with the rows below', async ({ page }) => {
    const ids = await seeded(page, { collapsed: true });
    await page.getByTestId(`row-${ids.folder}`).click();
    const reveal = await page.getByTestId(`folder-children-${ids.folder}`).evaluate((el) => el.getAnimations().length);
    expect(reveal).toBe(1);
    const kidFades = await page.getByTestId(`row-${ids.kids[0]}`).evaluate((el) => el.getAnimations().length);
    expect(kidFades).toBe(0);
  });
});

test.describe('sidebar Spaces', () => {
  test('switching to a Space with no Favorites does not flash the drop card', async ({ page }) => {
    await seeded(page, { favorites: 2, extraSpace: true });
    const peak = await page.evaluate(async () => {
      document.querySelector<HTMLElement>('[data-testid="space-space_0000000001"]')!.click();
      let max = 0;
      const t0 = performance.now();
      while (performance.now() - t0 < 300) {
        await new Promise((r) => requestAnimationFrame(r));
        const card = document.querySelector('.favorites-empty');
        if (card) max = Math.max(max, Number(getComputedStyle(card).opacity));
      }
      return max;
    });
    expect(peak).toBe(0);
  });
});

test.describe('sidebar keyboard', () => {
  test('Ctrl+Tab brings the selected row into view', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 480 });
    const ids = await seeded(page, { today: 14 });
    await page.getByTestId(`row-${ids.today[13]}`).scrollIntoViewIfNeeded();
    await page.getByTestId(`row-${ids.today[13]}`).click();
    await page.keyboard.press('Control+Tab');
    await expect(page.getByTestId(`row-${ids.today[13]}`)).not.toHaveAttribute('data-active', 'true');
    await expect.poll(() =>
      page.evaluate(() => {
        const r = document.querySelector('.row[data-active]')!.getBoundingClientRect();
        const s = document.querySelector('.sb-scroll')!.getBoundingClientRect();
        return r.top >= s.top - 1 && r.bottom <= s.bottom + 1;
      }),
    ).toBe(true);
  });

  test('with a Favorite open, Tab can still reach the tab list', async ({ page }) => {
    const ids = await seeded(page, { favorites: 2 });
    await page.getByTestId(`fav-${ids.favorites[0]}`).click();
    await expect(page.locator('.sb-scroll [role="treeitem"][tabindex="0"]')).toHaveCount(1);
  });
});
