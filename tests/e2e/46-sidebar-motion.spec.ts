import { test, expect, openApp, newTab, settledRows, todayRows, MOD } from './fixtures';
import type { Page } from '@playwright/test';
import { sidebarState } from './sidebarState';

/** A settled sidebar with no first-run hints. */
const seeded = async (page: Page, opts: Parameters<typeof sidebarState>[0] = {}, settings: Record<string, unknown> = {}) => {
  const { ids, ...state } = sidebarState(opts);
  Object.assign(state.settings, settings);
  await page.addInitScript(() => {
    localStorage.setItem('kite-taught', JSON.stringify({ pinned: true, today: true }));
    localStorage.setItem('kite.favoritesHintClosed', '1');
  });
  await openApp(page, { state });
  await settledRows(page);
  return ids;
};

const card = (page: Page) => page.getByTestId('tab-preview');

/** Point at a row and say how long (ms) the card took, timed inside the page so a busy machine cannot blur it. */
async function waitedFor(page: Page, rowId: string) {
  const waited = page.evaluate(
    (id) =>
      new Promise<number>((resolve) => {
        let since = 0;
        document.querySelector(`[data-testid="row-${id}"]`)!.addEventListener('pointerover', (e) => (since ||= e.timeStamp));
        new MutationObserver((_, o) => {
          if (!document.querySelector('[data-testid="tab-preview"]')) return;
          o.disconnect();
          resolve(performance.now() - since);
        }).observe(document.querySelector('.app')!, { childList: true, subtree: true });
      }),
    rowId,
  );
  await page.getByTestId(`row-${rowId}`).hover();
  return waited;
}

test.describe('tab preview card', () => {
  test('shows after the pointer rests, beside the sidebar and level with the row', async ({ page }) => {
    const ids = await seeded(page);
    const row = page.getByTestId(`row-${ids.today[1]}`);
    expect(await waitedFor(page, ids.today[1])).toBeGreaterThanOrEqual(440);
    await expect(card(page)).toContainText('Today 1');
    await expect(card(page)).toContainText('t1.example.com');
    await expect(card(page)).toHaveCSS('opacity', '1');
    const [c, r, bar] = [(await card(page).boundingBox())!, (await row.boundingBox())!, (await page.getByTestId('sidebar').boundingBox())!];
    expect(c.x).toBeGreaterThanOrEqual(bar.x + bar.width);
    expect(Math.abs(c.y - r.y)).toBeLessThan(2);
    // It only looks: nothing can point at it or focus it.
    expect(await card(page).evaluate((el) => [getComputedStyle(el).pointerEvents, el.parentElement!.getAttribute('aria-hidden'), el.querySelectorAll('button, a, [tabindex]').length])).toEqual(['none', 'true', 0]);
    // The system tooltip does not come up over it.
    expect(await row.getAttribute('title')).toBeNull();
  });

  test('the same card moves to the next row at once', async ({ page }) => {
    const ids = await seeded(page);
    await page.getByTestId(`row-${ids.today[1]}`).hover();
    await expect(card(page)).toContainText('Today 1');
    await card(page).evaluate((el) => {
      (el as HTMLElement).dataset.same = 'yes';
      // Heard as it starts: the move is short.
      el.parentElement!.addEventListener('transitionrun', (e) => e.target === el.parentElement && ((el as HTMLElement).dataset.travelled = e.propertyName));
    });
    await page.getByTestId(`row-${ids.today[2]}`).hover();
    await expect(card(page)).toContainText('Today 2');
    await expect(card(page)).toHaveAttribute('data-same', 'yes');
    await expect(card(page)).toHaveAttribute('data-travelled', 'transform');
  });

  test('leaves after the pointer does, and waits again once the pointer has been away', async ({ page }) => {
    const ids = await seeded(page);
    await page.getByTestId(`row-${ids.today[1]}`).hover();
    await expect(card(page)).toBeVisible();
    await page.mouse.move(700, 400);
    await expect(card(page)).toHaveCount(0);
    await page.waitForTimeout(350);
    expect(await waitedFor(page, ids.today[2])).toBeGreaterThanOrEqual(440);
    await expect(card(page)).toContainText('Today 2');
  });

  for (const [what, act] of [
    ['a key press', (page: Page) => page.keyboard.press('Shift')],
    ['a click', (page: Page) => page.mouse.down().then(() => page.mouse.up())],
    ['a scroll', (page: Page) => page.mouse.wheel(0, 40)],
    ['a right-click', (page: Page) => page.mouse.down({ button: 'right' }).then(() => page.mouse.up({ button: 'right' }))],
  ] as const) {
    test(`goes at ${what} and stays away from that row`, async ({ page }) => {
      const ids = await seeded(page);
      await page.getByTestId(`row-${ids.today[1]}`).hover();
      await expect(card(page)).toBeVisible();
      await act(page);
      await expect(card(page)).toHaveCount(0);
      await page.waitForTimeout(600);
      await expect(card(page)).toHaveCount(0);
    });
  }

  test('sits to the left of a sidebar on the right', async ({ page }) => {
    const ids = await seeded(page, {}, { sidebarSide: 'right' });
    await page.getByTestId(`row-${ids.today[1]}`).hover();
    await expect(card(page)).toHaveCSS('opacity', '1');
    const [c, bar] = [(await card(page).boundingBox())!, (await page.getByTestId('sidebar').boundingBox())!];
    expect(c.x + c.width).toBeLessThanOrEqual(bar.x);
  });

  test('no card for folders, and none when Settings turns them off (the tooltip is back)', async ({ page }) => {
    const ids = await seeded(page);
    await page.getByTestId(`row-${ids.folder}`).hover();
    await page.waitForTimeout(700);
    await expect(card(page)).toHaveCount(0);
    const other = await page.context().newPage();
    const off = await seeded(other, {}, { tabPreviews: false });
    await other.getByTestId(`row-${off.today[1]}`).hover();
    await other.waitForTimeout(700);
    await expect(card(other)).toHaveCount(0);
    expect(await other.getByTestId(`row-${off.today[1]}`).getAttribute('title')).toContain('t1.example.com');
  });

  test('with reduced motion it fades where it stands', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const ids = await seeded(page);
    await page.getByTestId(`row-${ids.today[1]}`).hover();
    await expect(card(page)).toBeVisible();
    await page.getByTestId(`row-${ids.today[2]}`).hover();
    await expect(card(page)).toContainText('Today 2');
    expect(await card(page).evaluate((el) => el.parentElement!.getAnimations({ subtree: true }).filter((a) => a instanceof CSSTransition && a.transitionProperty === 'transform').length)).toBe(0);
  });
});

test.describe('sidebar movements', () => {
  test('a loading row turns an arc, and the icon that replaces it pops in once', async ({ page }) => {
    await seeded(page);
    await page.keyboard.press(`${MOD}+t`);
    await page.getByTestId('cb-input').fill('slow.example');
    const seen = page.evaluate(
      () =>
        new Promise<{ spin: string[]; pop: boolean }>((resolve) => {
          let spin: string[] = [];
          new MutationObserver((_, o) => {
            const ring = document.querySelector('.row-pending');
            if (ring && !spin.length) spin = ring.getAnimations({ subtree: true }).map((a) => `${(a as CSSAnimation).animationName} ${a.effect!.getTiming().iterations}`);
            const icon = document.querySelector('.row[data-arrived] > :first-child');
            if (!icon) return;
            o.disconnect();
            resolve({ spin, pop: icon.getAnimations().some((a) => (a as CSSAnimation).animationName === 'row-icon-pop') });
          }).observe(document.querySelector('.sidebar')!, { childList: true, subtree: true, attributes: true });
        }),
    );
    await page.getByTestId('cb-input').press('Enter');
    expect(await seen).toEqual({ spin: ['row-turn Infinity'], pop: true });
    await expect(todayRows(page).first()).not.toHaveAttribute('data-arrived', 'true');
  });

  test('a tab made a Favorite pops into its tile', async ({ page }) => {
    const ids = await seeded(page, { favorites: 2 });
    await page.getByTestId(`row-${ids.today[1]}`).click({ button: 'right' });
    await page.getByTestId('menu-favorite').click();
    const tile = page.getByTestId(`fav-${ids.today[1]}`);
    expect(await tile.evaluate((el) => el.getAnimations().map((a) => (a.effect as KeyframeEffect).getKeyframes()[0].transform))).toContain('scale(0.6)');
  });

  test('Reload turns its arrow once', async ({ page }) => {
    await seeded(page);
    await page.getByTestId('btn-reload').click();
    const turns = await page.getByTestId('btn-reload').evaluate((el) => el.firstElementChild!.getAnimations().map((a) => a.effect!.getTiming().duration));
    expect(turns).toContain(500);
  });

  test('the sidebar peeking out slides away again as the same floating sheet', async ({ page }) => {
    await seeded(page);
    await page.keyboard.press(`${MOD}+s`);
    await page.mouse.move(600, 400);
    await page.mouse.move(3, 400, { steps: 4 });
    const sidebar = page.getByTestId('sidebar');
    await expect(sidebar).toHaveCSS('opacity', '1');
    const seen = page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const el = document.querySelector('.sidebar')!;
          new MutationObserver((_, o) => {
            if (document.querySelector('.app')!.hasAttribute('data-sidebar-peek')) return;
            o.disconnect();
            resolve([el.getAttribute('data-unpeek')!, getComputedStyle(el).zIndex, getComputedStyle(el).borderTopWidth, getComputedStyle(el).pointerEvents]);
          }).observe(document.querySelector('.app')!, { attributes: true });
        }),
    );
    await page.mouse.move(700, 400);
    expect(await seen).toEqual(['true', '30', '1px', 'none']);
    await expect(sidebar).not.toHaveAttribute('data-unpeek', 'true');
  });

  test('a fill slides to the tool picked in the rail', async ({ page }) => {
    await seeded(page);
    await newTab(page, 'a.com');
    await page.getByTestId('rail-history').focus();
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => Math.abs((await page.locator('.sb-rail > .glider').boundingBox())!.y - (await page.getByTestId('rail-history').boundingBox())!.y))
      .toBeLessThan(1);
  });
});

test.describe('a tab\'s row arriving and leaving', () => {
  const landed = (page: Page) => page.locator('.sb-scroll .row[data-landed]');
  const newRows = (page: Page) => page.evaluate(() => document.querySelectorAll('.row-ghost').length);

  test('a new row is crossed by one light, inside its own edges, and the mark is taken away', async ({ page }) => {
    await seeded(page);
    await expect(landed(page)).toHaveCount(0); // nothing lands at launch
    const seen = page.evaluate(
      () =>
        new Promise<{ sweep: unknown; clip: string }>((resolve) => {
          new MutationObserver((_, o) => {
            const row = document.querySelector<HTMLElement>('.row[data-landed]');
            if (!row) return;
            o.disconnect();
            const sweep = row.getAnimations({ subtree: true }).find((a) => (a as CSSAnimation).animationName === 'row-sweep')!;
            resolve({ sweep: sweep.effect!.getTiming().duration, clip: getComputedStyle(row).overflow });
          }).observe(document.querySelector('.sb-scroll')!, { childList: true, subtree: true, attributes: true });
        }),
    );
    await newTab(page, 'c.com');
    const { sweep, clip } = await seen;
    expect(Math.round(sweep as number)).toBe(448);
    expect(clip).toBe('clip');
    await expect(landed(page)).toHaveCount(0);
  });

  test('pinning a tab only glides it: it is not news', async ({ page }) => {
    const ids = await seeded(page);
    await page.getByTestId(`row-${ids.today[1]}`).click();
    await page.keyboard.press(`${MOD}+d`);
    await expect(page.getByTestId('pinned-list').getByTestId(`row-${ids.today[1]}`)).toHaveCount(1);
    await expect(landed(page)).toHaveCount(0);
  });

  test('the rows below start closing a beat after the closed one starts to go, on a spring', async ({ page }) => {
    const ids = await seeded(page);
    const timing = await page.evaluate(async (below) => {
      document.querySelector<HTMLElement>('.row[data-active] .row-close')!.click();
      await Promise.resolve();
      const a = document.querySelector(`[data-testid="row-${below}"]`)!.getAnimations().find((x) => x.id === 'flip')!;
      const t = a.effect!.getTiming();
      return { delay: t.delay, fill: t.fill, spring: String(t.easing).startsWith('linear(') };
    }, ids.today[1]);
    expect(timing).toEqual({ delay: 60, fill: 'backwards', spring: true });
  });

  test('closing several in a row never piles copies up, and leaves none behind', async ({ page }) => {
    await seeded(page);
    const peak = await page.evaluate(async () => {
      let max = 0;
      for (let i = 0; i < 4; i++) {
        document.querySelector<HTMLElement>('.row[data-active] .row-close')!.click();
        await new Promise((r) => setTimeout(r, 20));
        max = Math.max(max, document.querySelectorAll('.row-ghost').length);
      }
      return max;
    });
    expect(peak).toBe(1); // they all left from the same slot
    await expect.poll(() => newRows(page)).toBe(0);
  });

  test('a tab archived from its menu leaves as a closed one does', async ({ page }) => {
    const ids = await seeded(page);
    // The macOS menu is native; the test stands in for it and picks Archive Tab.
    await page.evaluate(() => Object.assign((window as any).__kiteTest.nativeMenu, { enabled: true, pick: 'Archive Tab' }));
    const seen = page.evaluate(
      () =>
        new Promise<unknown>((resolve) => {
          new MutationObserver((_, o) => {
            const ghost = document.querySelector('.row-ghost');
            if (!ghost) return;
            o.disconnect();
            resolve(ghost.getAnimations()[0].effect!.getTiming().duration);
          }).observe(document.querySelector('.sb-scroll')!, { childList: true });
        }),
    );
    await page.getByTestId(`row-${ids.today[1]}`).click({ button: 'right' });
    expect(await seen).toBe(200);
  });

  test('archiving every tab sends each row off the same way', async ({ page }) => {
    await seeded(page);
    const count = await page.evaluate(async () => {
      document.querySelector<HTMLElement>('[data-testid="btn-clear-today"]')!.click();
      await Promise.resolve();
      return document.querySelectorAll('.row-ghost').length;
    });
    expect(count).toBe(5);
    await expect.poll(() => newRows(page)).toBe(0);
  });
});
