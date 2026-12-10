import { test, expect, type Page } from '@playwright/test';
import { openApp, settledRows } from './fixtures';
import { sidebarState } from './sidebarState';

/** A saved state whose folder holds `kids` tabs (more than the three rows a glide may start away). */
const seeded = async (page: Page, kids: number, opts: Parameters<typeof sidebarState>[0] = {}) => {
  const { ids, ...state } = sidebarState(opts);
  const items = state.items as Record<string, { children?: string[] }>;
  for (let i = 0; i < kids; i++) {
    const id = `tab_extra${String(i).padStart(5, '0')}`;
    items[id] = { id, kind: 'tab', url: `https://x${i}.example.com`, title: `Extra ${i}`, createdAt: Date.now(), lastActiveAt: Date.now() } as never;
    items[ids.folder].children!.push(id);
  }
  await page.addInitScript(() => {
    localStorage.setItem('kite-taught', JSON.stringify({ pinned: true, today: true }));
    localStorage.setItem('kite.favoritesHintClosed', '1');
  });
  await openApp(page, { state });
  await settledRows(page);
  return ids;
};

/** The distance each gliding element starts from its place, read on the first frame a glide exists. */
const firstGlide = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, number>>((resolve) => {
        const look = () => {
          const out: Record<string, number> = {};
          document.querySelectorAll<HTMLElement>('.sb-scroll [data-flip]').forEach((el) => {
            const a = el.getAnimations().find((x) => x.id === 'flip');
            const t = a && (a.effect as KeyframeEffect).getKeyframes()[0].transform;
            if (t && t !== 'none') out[el.dataset.flip!] = Math.abs(new DOMMatrixReadOnly(String(t)).m42);
          });
          Object.keys(out).length ? resolve(out) : requestAnimationFrame(look);
        };
        look();
      }),
  );

test.describe('sidebar motion, round 2', () => {
  test('everything that makes room starts the same distance away, whatever its height', async ({ page }) => {
    const ids = await seeded(page, 8);
    const closing = firstGlide(page);
    await page.getByTestId(`row-${ids.folder}`).click();
    const start = await closing;
    expect(Object.keys(start)).toContain('sb-head');
    expect(new Set(Object.values(start).map((d) => Math.round(d))).size).toBe(1);
  });
});

test.describe('a drop', () => {
  test('the neighbours make room on the same timing as the dropped row', async ({ page }) => {
    const ids = await seeded(page, 0);
    const first = page.getByTestId(`row-${ids.today[0]}`);
    const target = page.getByTestId(`row-${ids.today[3]}`);
    const a = (await first.boundingBox())!;
    const b = (await target.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, a.y + 20, { steps: 3 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height - 3, { steps: 10 });
    await page.mouse.up();
    const timings = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.sb-scroll [data-flip]')].flatMap((el) =>
        el.getAnimations().filter((x) => x.id === 'flip').map((x) => `${(x.effect as KeyframeEffect).getTiming().duration} ${(x.effect as KeyframeEffect).getTiming().easing}`),
      ),
    );
    expect(timings.length).toBeGreaterThan(1);
    expect(new Set(timings).size).toBe(1);
  });
});

test.describe('a folder closing', () => {
  test('its rows fold away first, then the list closes up over the space', async ({ page }) => {
    const ids = await seeded(page, 3);
    const kids = page.getByTestId(`folder-children-${ids.folder}`);
    const below = page.getByTestId(`row-${ids.pinned[1]}`);
    const y0 = (await below.boundingBox())!.y;
    await page.getByTestId(`row-${ids.folder}`).click();
    await expect(kids).toHaveAttribute('data-leaving', 'true');
    expect(await kids.evaluate((el) => el.getAnimations().length)).toBe(1);
    expect(Math.abs((await below.boundingBox())!.y - y0)).toBeLessThan(1);
    await expect(kids).toHaveCount(0);
    await expect(page.getByTestId('row-' + ids.kids[0])).toHaveCount(0);
    await settledRows(page);
    expect((await below.boundingBox())!.y).toBeLessThan(y0 - 40);
  });

  test('opened again while it folds, it unfolds from where it is', async ({ page }) => {
    const ids = await seeded(page, 3);
    const kids = page.getByTestId(`folder-children-${ids.folder}`);
    await page.getByTestId(`row-${ids.folder}`).click();
    await expect(kids).toHaveAttribute('data-leaving', 'true');
    await page.getByTestId(`row-${ids.folder}`).click();
    await expect(kids).not.toHaveAttribute('data-leaving', 'true');
    await page.waitForTimeout(500);
    await expect(kids).toHaveCount(1);
    expect(await kids.evaluate((el) => el.getAnimations().length)).toBe(0);
  });

  test('its rows leave the keyboard and the pointer at once', async ({ page }) => {
    const ids = await seeded(page, 3);
    await page.getByTestId(`row-${ids.folder}`).click();
    const kids = page.getByTestId(`folder-children-${ids.folder}`);
    await expect(kids).toHaveAttribute('data-leaving', 'true');
    expect(await kids.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
    expect(await kids.evaluate((el) => el.hasAttribute('inert') && el.getAttribute('aria-hidden'))).toBe('true');
  });

  test('with reduced motion the rows are gone in the same frame', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const ids = await seeded(page, 3);
    await page.getByTestId(`row-${ids.folder}`).click();
    await expect(page.getByTestId(`folder-children-${ids.folder}`)).toHaveCount(0);
  });
});

test.describe('picked rows', () => {
  test('in a dark Space the open tab keeps its picked edge', async ({ page }) => {
    const { ids, ...state } = sidebarState();
    (state.spaces[0].theme as { mode: string }).mode = 'dark';
    await openApp(page, { state });
    await settledRows(page);
    const open = page.getByTestId(`row-${ids.today[0]}`);
    await open.click({ modifiers: ['Meta'] });
    await page.getByTestId(`row-${ids.today[1]}`).click({ modifiers: ['Meta'] });
    await expect(open).toHaveAttribute('data-picked', 'true');
    const shadow = await open.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(shadow).toContain('inset');
  });
});

test.describe('the Space header', () => {
  test('a long name uses the room the hidden buttons would take, and fades under them when pointed at', async ({ page }) => {
    const { ids: _ids, ...state } = sidebarState();
    state.spaces[0].name = 'A very long Space name that cannot fit';
    await openApp(page, { state });
    await page.mouse.move(600, 500);
    const name = page.getByTestId('space-name');
    const rest = (await name.boundingBox())!.width;
    await page.getByTestId('space-header').hover();
    await expect.poll(async () => (await name.boundingBox())!.width).toBeLessThan(rest - 20);
    await expect(page.getByTestId('space-menu')).toBeVisible();
    expect(await name.evaluate((el) => getComputedStyle(el).maskImage)).toContain('linear-gradient');
  });

  test('Tab reaches the Space menu button once, not the header as well', async ({ page }) => {
    await openApp(page);
    expect(await page.getByTestId('space-header').getAttribute('tabindex')).toBe('-1');
    await page.getByTestId('space-menu').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
  });
});
