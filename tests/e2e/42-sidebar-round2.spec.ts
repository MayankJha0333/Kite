import { test, expect, type Page } from '@playwright/test';
import { openApp, newTab, settledRows } from './fixtures';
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
  test('its rows fold away as the list closes up, from the same distance and on the same timing', async ({ page }) => {
    const ids = await seeded(page, 3);
    const below = page.getByTestId(`row-${ids.pinned[1]}`);
    const y0 = (await below.boundingBox())!.y;
    // Read in the frame of the click, before anything has had time to play.
    const seen = await page.evaluate(async ([folder, row]) => {
      document.querySelector<HTMLElement>(`[data-testid="row-${folder}"]`)!.click();
      await Promise.resolve();
      const body = document.querySelector(`[data-testid="folder-children-${folder}"]`)!;
      const slide = document.querySelector(`[data-testid="row-${row}"]`)!.getAnimations().find((a) => a.id === 'flip')!;
      const fold = body.getAnimations()[0];
      const t = (a: Animation) => `${(a.effect as KeyframeEffect).getTiming().duration} ${(a.effect as KeyframeEffect).getTiming().easing}`;
      return { leaving: body.getAttribute('data-leaving'), out: getComputedStyle(body).position, same: t(fold) === t(slide) };
    }, [ids.folder, ids.pinned[1]]);
    expect(seen).toEqual({ leaving: 'true', out: 'absolute', same: true });
    await expect(page.getByTestId(`folder-children-${ids.folder}`)).toHaveCount(0);
    await settledRows(page);
    expect((await below.boundingBox())!.y).toBeLessThan(y0 - 40);
  });

  test('opened again while it folds, it unfolds from where it is', async ({ page }) => {
    const ids = await seeded(page, 3);
    const seen = await page.evaluate(async (folder) => {
      const row = () => document.querySelector<HTMLElement>(`[data-testid="row-${folder}"]`)!;
      const body = () => document.querySelector(`[data-testid="folder-children-${folder}"]`)!;
      row().click();
      await new Promise((r) => setTimeout(r, 60));
      const midway = body().getAttribute('data-leaving');
      row().click();
      await Promise.resolve();
      const reopened = body().getAttribute('data-leaving');
      await new Promise((r) => setTimeout(r, 500));
      return { midway, reopened, after: [document.querySelectorAll(`[data-testid="folder-children-${folder}"]`).length, body().getAnimations().length] };
    }, ids.folder);
    expect(seen).toEqual({ midway: 'true', reopened: null, after: [1, 0] });
  });

  test('its rows leave the keyboard and the pointer at once', async ({ page }) => {
    const ids = await seeded(page, 3);
    const seen = await page.evaluate(async (folder) => {
      document.querySelector<HTMLElement>(`[data-testid="row-${folder}"]`)!.click();
      await Promise.resolve();
      const kids = document.querySelector(`[data-testid="folder-children-${folder}"]`)!;
      return [getComputedStyle(kids).pointerEvents, kids.hasAttribute('inert'), kids.getAttribute('aria-hidden')];
    }, ids.folder);
    expect(seen).toEqual(['none', true, 'true']);
  });

  test('opened again after it has closed, its rows are revealed once, not set down under the rows that come to meet them', async ({ page }) => {
    const ids = await seeded(page, 3);
    const folder = page.getByTestId(`row-${ids.folder}`);
    await folder.click();
    await expect(page.getByTestId(`folder-children-${ids.folder}`)).toHaveCount(0);
    await settledRows(page);
    const seen = await page.evaluate(async ([f, kid]) => {
      document.querySelector<HTMLElement>(`[data-testid="row-${f}"]`)!.click();
      await Promise.resolve();
      return [document.querySelector(`[data-testid="folder-children-${f}"]`)!.getAnimations().length, document.querySelector(`[data-testid="row-${kid}"]`)!.getAnimations().length];
    }, [ids.folder, ids.kids[0]]);
    expect(seen).toEqual([1, 0]);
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

test.describe('switching Space', () => {
  const twoSpaces = async (page: Page) => {
    const { ids: _ids, ...state } = sidebarState({ extraSpace: true });
    state.spaces[1].theme = { colors: ['#252536', '#7075f8'], mode: 'dark', intensity: 1, grain: false } as never;
    await openApp(page, { state });
    await settledRows(page);
  };
  const fading = (page: Page) => page.evaluate(() => document.querySelector('.app')!.getAnimations().some((a) => a instanceof CSSTransition && /^(background-color|--bd-)/.test(a.transitionProperty)));

  test('from the keyboard the window colour changes at once', async ({ page }) => {
    await twoSpaces(page);
    await page.keyboard.press('Control+2');
    await expect(page.getByTestId('space-name')).toHaveText('Work');
    expect(await fading(page)).toBe(false);
    await expect.poll(() => page.evaluate(() => document.querySelector('.app')!.hasAttribute('data-instant'))).toBe(false);
  });

  test('from the pointer the colour still settles', async ({ page }) => {
    await twoSpaces(page);
    await page.getByTestId('space-bar').locator('[data-space-dot]').nth(1).click();
    await expect(page.getByTestId('space-name')).toHaveText('Work');
    expect(await fading(page)).toBe(true);
  });
});

test.describe('the list', () => {
  test('a tab scrolled into view lands clear of the fade at the list\'s foot', async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 });
    const { ids, ...state } = sidebarState({ today: 25 });
    state.activeBySpace = { [state.spaces[0].id]: ids.today[24] };
    await page.addInitScript(() => localStorage.setItem('kite-taught', JSON.stringify({ pinned: true, today: true })));
    await openApp(page, { state });
    await settledRows(page);
    const gap = await page.evaluate(() => {
      const r = document.querySelector('.row[data-active]')!.getBoundingClientRect();
      const list = document.querySelector('.sb-scroll')!.getBoundingClientRect();
      return list.bottom - r.bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(15.5);
  });
});

test.describe('site info', () => {
  const opacities = (page: Page, steps: (box: HTMLElement) => Promise<void>) =>
    page.evaluate(async (src) => {
      const box = document.querySelector<HTMLElement>('[data-testid="site-info"]')!;
      const seen: number[] = [];
      let live = true;
      const sample = () => {
        const el = document.querySelector<HTMLElement>('[data-testid="site-info"]');
        seen.push(el ? +getComputedStyle(el).opacity : -1);
        if (live) requestAnimationFrame(sample);
      };
      sample();
      await new Function('box', `return (${src})(box)`)(box);
      live = false;
      return seen;
    }, steps.toString());

  const open = async (page: Page) => {
    await openApp(page);
    await newTab(page, 'https://news.example.com');
    await page.getByTestId('url-security').click();
    await expect(page.getByTestId('site-info')).toBeVisible();
    await page.waitForTimeout(400);
  };

  test('closed midway through its exit, then reopened, it carries on from where it is', async ({ page }) => {
    await open(page);
    const seen = await opacities(page, async () => {
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const trigger = document.querySelector<HTMLElement>('[data-testid="url-security"]')!;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await wait(50);
      trigger.click();
      await wait(300);
    });
    const low = Math.min(...seen.filter((v) => v >= 0));
    expect(low).toBeGreaterThan(0.1); // never dropped out and grew again from nothing
    expect(seen.at(-1)).toBe(1);
    // After the turn, it only rises.
    const turn = seen.indexOf(low);
    expect(seen.slice(turn).every((v, i, a) => i === 0 || v >= a[i - 1] - 0.001)).toBe(true);
  });

  test('closed midway through its entrance, it leaves from where it is', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://news.example.com');
    const seen = await page.evaluate(async () => {
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const seen: number[] = [];
      let live = true;
      const sample = () => {
        const el = document.querySelector<HTMLElement>('[data-testid="site-info"]');
        if (el) seen.push(+getComputedStyle(el).opacity);
        if (live) requestAnimationFrame(sample);
      };
      document.querySelector<HTMLElement>('[data-testid="url-security"]')!.click();
      sample();
      await wait(70);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await wait(400);
      live = false;
      return seen;
    });
    const peak = Math.max(...seen);
    expect(peak).toBeLessThan(0.95); // no jump up to full before it fades
    expect(seen.slice(seen.indexOf(peak)).every((v, i, a) => i === 0 || v <= a[i - 1] + 0.001)).toBe(true);
  });

  test('with reduced motion it fades out with no movement', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await page.keyboard.press('Escape');
    const leaving = await page.getByTestId('site-info').evaluate((el) => ({ drawn: el.hasAttribute('data-leaving'), transform: getComputedStyle(el).transform }));
    expect(leaving).toEqual({ drawn: true, transform: 'none' });
    await expect(page.getByTestId('site-info')).toHaveCount(0);
  });
});

test.describe('the Pinned section folding', () => {
  test('folds away like a folder, and opens again with one reveal', async ({ page }) => {
    await seeded(page, 3);
    await page.getByTestId('space-header').hover();
    const seen = await page.evaluate(async () => {
      const list = document.querySelector('[data-testid="pinned-list"]')!;
      const top = list.getBoundingClientRect().top;
      document.querySelector<HTMLElement>('[data-testid="pinned-toggle"]')!.click();
      await Promise.resolve();
      return [list.getAttribute('data-leaving'), getComputedStyle(list).position, list.getAnimations().length, Math.abs(list.getBoundingClientRect().top - top) < 1];
    });
    expect(seen).toEqual(['true', 'absolute', 1, true]); // out of the flow, but still where it was
    await settledRows(page);
    await expect(page.getByTestId('pinned-list').locator('[data-testid^="row-"]')).toHaveCount(0);
    const reopened = await page.evaluate(async () => {
      document.querySelector<HTMLElement>('[data-testid="pinned-toggle"]')!.click();
      await Promise.resolve();
      const list = document.querySelector('[data-testid="pinned-list"]')!;
      return [list.getAnimations().length, list.querySelector('[data-testid^="row-"]')!.getAnimations().length];
    });
    expect(reopened).toEqual([1, 0]);
  });
});
