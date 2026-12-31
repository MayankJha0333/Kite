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
    // Read right after the click: React has committed and the glide has been set up, nothing has played yet.
    const seen = await page.evaluate(async ([folder, kid]) => {
      document.querySelector<HTMLElement>(`[data-testid="row-${folder}"]`)!.click();
      await Promise.resolve();
      return [document.querySelector(`[data-testid="folder-children-${folder}"]`)!.getAnimations().length, document.querySelector(`[data-testid="row-${kid}"]`)!.getAnimations().length];
    }, [ids.folder, ids.kids[0]]);
    expect(seen).toEqual([1, 0]);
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

test.describe('sidebar states', () => {
  test('a Favorite tile answers the pointer', async ({ page }) => {
    const ids = await seeded(page, { favorites: 2 });
    const tile = page.getByTestId(`fav-${ids.favorites[1]}`);
    const rest = await tile.evaluate((el) => getComputedStyle(el).backgroundImage);
    await tile.hover();
    await expect.poll(() => tile.evaluate((el) => getComputedStyle(el).backgroundImage)).not.toBe(rest);
  });

  test('the Favorites hint card holds its text at the narrowest sidebar', async ({ page }) => {
    const { ids, ...state } = sidebarState({ today: 2 });
    void ids;
    (state.settings as Record<string, unknown>).sidebarWidth = 200;
    await openApp(page, { state });
    const card = page.getByTestId('favorites-hint');
    await expect(card).toBeVisible();
    const inside = await page.evaluate(() => {
      const c = document.querySelector('[data-testid="favorites-hint"]')!.getBoundingClientRect();
      const b = document.querySelector('.fav-hint-body')!.getBoundingClientRect();
      return b.bottom <= c.bottom;
    });
    expect(inside).toBe(true);
  });

  test('the address path stays readable in the default look', async ({ page }) => {
    const { ids, ...state } = sidebarState();
    void ids;
    state.spaces[0].theme = { colors: ['#252536', '#7075f8'], mode: 'dark', intensity: 1, grain: false, arc: true, gradient: { colors: ['#252536', '#2d2537'], angle: 135 } } as never;
    await openApp(page, { state });
    await expect(page.locator('.app')).toHaveAttribute('data-look', 'kite');
    // The path wears the address grey the pill is set in (about 5:1), not the dimmer tertiary ink (4.2:1 on this field).
    const same = await page.evaluate(() => getComputedStyle(document.querySelector('.url-path')!).color === getComputedStyle(document.querySelector('.url-pill')!).color);
    expect(same).toBe(true);
  });

  test('a group drag shows one count and the row icon', async ({ page }) => {
    const ids = await seeded(page, { today: 4 });
    for (const id of ids.today.slice(0, 3)) await page.getByTestId(`row-${id}`).click({ modifiers: ['Meta'] });
    const a = (await page.getByTestId(`row-${ids.today[1]}`).boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, a.y + 60, { steps: 5 });
    const ghost = page.getByTestId('drag-ghost');
    await expect(ghost).toHaveAttribute('data-count', '3');
    await expect(ghost).not.toContainText('+2');
    await expect(ghost.locator('.site-icon')).toHaveCount(1);
    await page.mouse.up();
  });
});

test('a hiding sidebar slides under the page, not over it', async ({ page }) => {
  await seeded(page);
  await page.keyboard.press(`${MOD}+s`);
  await expect(page.locator('.app')).toHaveAttribute('data-collapsed', /.*/);
  const z = await page.evaluate(() => [getComputedStyle(document.querySelector('.sidebar')!).zIndex, getComputedStyle(document.querySelector('.stage')!).zIndex]);
  expect(Number(z[0])).toBeLessThan(Number(z[1]));
});

test.describe('changing Space', () => {
  test('Favorites ride with the list; a key switch slides sooner than a click does', async ({ page }) => {
    await seeded(page, { favorites: 2, extraSpace: true });
    await expect(page.locator('.space-pane .favorites-zone')).toHaveCount(1);
    await page.keyboard.press('Control+2');
    await expect(page.getByTestId('space-name')).toHaveText('Work');
    // The declared animation, which is still there to read once the short slide has played.
    const slide = () => page.locator('.space-pane').evaluate((el) => `${getComputedStyle(el).animationName} ${getComputedStyle(el).animationDuration}`);
    await expect(page.locator('.space-pane')).toHaveAttribute('data-dir', 'next');
    expect(await slide()).toBe('slide-next 0.15s');
    await page.getByTestId('space-space_0000000000').click();
    await expect(page.getByTestId('space-name')).toHaveText('Home');
    await expect(page.locator('.space-pane')).toHaveAttribute('data-dir', 'prev');
    expect(await slide()).toBe('slide-prev 0.28s');
  });
});

test.describe('site info', () => {
  test('focus lands on the popover, and closing plays an exit', async ({ page }) => {
    await seeded(page);
    await page.getByTestId('url-security').click();
    const box = page.getByTestId('site-info');
    await expect(box).toBeVisible();
    await expect(box).toBeFocused();
    // Read in the frames right after the key, while the exit is still playing.
    const exit = await box.evaluate(async (el) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return [el.getAttribute('data-leaving'), el.getAnimations().some((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity')];
    });
    expect(exit).toEqual(['true', true]);
    await expect(box).toHaveCount(0);
  });
});

test('a picked open tab keeps the open tab fill', async ({ page }) => {
  const ids = await seeded(page, { today: 3 });
  await page.getByTestId(`row-${ids.today[1]}`).click({ modifiers: ['Meta'] });
  const open = page.locator('.row[data-active][data-picked]');
  await expect(open).toHaveCount(1);
  const keeps = await page.evaluate(() => {
    const probe = document.createElement('i');
    probe.style.cssText = 'box-shadow: var(--shadow-chosen); position: absolute';
    document.querySelector('.sidebar')!.append(probe);
    const chosen = getComputedStyle(probe).boxShadow;
    probe.remove();
    return chosen === 'none' || getComputedStyle(document.querySelector('.row[data-active][data-picked]')!).boxShadow.includes(chosen);
  });
  expect(keeps).toBe(true);
});

test.describe('sidebar neighbours answer alike', () => {
  test('New Tab and the address field light up under the pointer', async ({ page }) => {
    const ids = await seeded(page);
    void ids;
    await page.getByTestId('today-list').locator('[data-testid^="row-"]').first().click();
    const newTab = page.getByTestId('btn-new-tab');
    const restBg = await newTab.evaluate((el) => getComputedStyle(el).backgroundColor);
    await newTab.hover();
    await expect.poll(() => newTab.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(restBg);
    const pill = page.getByTestId('url-pill');
    const restImg = await pill.evaluate((el) => getComputedStyle(el).backgroundImage);
    await pill.hover({ position: { x: 60, y: 18 } });
    await expect.poll(() => pill.evaluate((el) => getComputedStyle(el).backgroundImage)).not.toBe(restImg);
  });

  test('"Drop tabs here" starts where a dropped tab\'s title will', async ({ page }) => {
    const ids = await seeded(page, { emptyFolder: true });
    const head = (await page.getByTestId(`row-${ids.folder}`).boundingBox())!;
    const textLeft = await page.getByTestId(`folder-empty-${ids.folder}`).evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return r.getBoundingClientRect().left;
    });
    // 16 (one folder step) + 10 (row padding) + 16 (icon) + 11.5 (gap)
    expect(textLeft - head.x).toBeCloseTo(53.5, 0);
  });
});

test.describe('new Space', () => {
  test('a stray + then Esc leaves no Space behind; Done keeps it', async ({ page }) => {
    await seeded(page);
    await page.getByTestId('btn-new-space').click();
    await expect(page.getByTestId('space-editor')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('space-editor')).toHaveCount(0);
    await expect(page.locator('[data-space-dot]')).toHaveCount(1);
    await expect(page.getByTestId('space-name')).toHaveText('Home');
    await page.getByTestId('btn-new-space').click();
    await page.getByTestId('space-done').click();
    await expect(page.locator('[data-space-dot]')).toHaveCount(2);
  });

  test('the default icon is drawn the same in the header, the switcher and the editor', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-new-space').click();
    await expect(page.getByTestId('space-editor').locator('.space-preview-icon svg')).toHaveCount(1);
    await page.getByTestId('space-done').click();
    await expect(page.locator('.space-header .space-icon svg')).toHaveCount(1);
    await expect(page.locator('[data-space-dot][data-active] svg')).toHaveCount(1);
  });
});

test('the Space switcher is one Tab stop and the arrow keys move between Spaces', async ({ page }) => {
  await seeded(page, { extraSpace: true });
  await expect(page.locator('[data-space-dot][tabindex="0"]')).toHaveCount(1);
  await page.locator('[data-space-dot][data-active]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('space-name')).toHaveText('Work');
  await expect(page.locator('[data-space-dot][data-active]')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('space-name')).toHaveText('Home');
  await expect(page.locator('[data-space-dot][data-active]')).toBeFocused();
});

test.describe('sidebar timing', () => {
  test('a row\'s hover fill fades in quickly and out more slowly', async ({ page }) => {
    const ids = await seeded(page, { today: 3 });
    const row = page.getByTestId(`row-${ids.today[2]}`);
    await row.hover();
    const fade = () => row.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration.split(',')[0]));
    expect(await fade()).toBeCloseTo(0.08, 3);
    await page.mouse.move(600, 400);
    await expect.poll(fade).toBeCloseTo(0.15, 3);
  });

  test('a Favorite tile lifts under the pointer and sinks under a press', async ({ page }) => {
    const ids = await seeded(page, { favorites: 2 });
    const tile = page.getByTestId(`fav-${ids.favorites[1]}`);
    const b = (await tile.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await expect.poll(() => tile.evaluate((el) => getComputedStyle(el).transform)).toBe('matrix(1.03, 0, 0, 1.03, 0, -1)');
    await page.mouse.down();
    await expect.poll(() => tile.evaluate((el) => getComputedStyle(el).transform)).toMatch(/matrix\(0\.95/);
    await page.mouse.up();
  });

  test('the sidebar\'s slide follows Settings → Motion speed', async ({ page }) => {
    await seeded(page);
    const dur = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.sidebar')!).transitionDuration.split(',')[0]));
    const normal = await dur();
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-general').click();
    await page.getByTestId('set-speed').fill('2');
    expect(await dur()).toBeCloseTo(normal / 2, 2);
  });
});
