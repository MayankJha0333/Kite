import type { Page } from '@playwright/test';
import { dragDot } from './colourField';
import { test, expect, openApp, newTab, openLook, savedState, settingsTab, MOD } from './fixtures';

async function openSettings(page: Page, section?: string) {
  await page.keyboard.press(`${MOD}+Comma`);
  await expect(page.getByTestId('settings')).toBeVisible();
  if (section) await page.getByTestId(`settings-${settingsTab(section)}`).click();
}

/** Samples what the window shows, every frame, from now until `stop()`: the sheets' own opacity, the dim, and the Settings page. */
async function watch(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __w: { sheets: number[]; dim: number; page: number | null }[]; __run: boolean };
    w.__w = [];
    w.__run = true;
    const ids = new WeakMap<Element, number>();
    let n = 0;
    const id = (e: Element) => ids.get(e) ?? (ids.set(e, ++n), n);
    const alpha = (c: string) => Number(c.match(/[\d.]+(?=\)$)/)?.[0] ?? 1);
    const tick = () => {
      const sheets: number[] = [];
      for (const e of document.querySelectorAll('.sheet-scrim:not([data-dock]) .sheet')) sheets[id(e)] = Number(getComputedStyle(e).opacity);
      let clear = 1;
      for (const e of document.querySelectorAll('.sheet-scrim:not([data-dock])')) {
        const cs = getComputedStyle(e);
        clear *= 1 - alpha(cs.backgroundColor) * Number(cs.opacity);
      }
      const pg = document.querySelector('.kite-page:not(.lazy-wait)');
      w.__w.push({ sheets: Array.from(sheets, (v) => v ?? 0), dim: 1 - clear, page: pg ? Number(getComputedStyle(pg).opacity) : null });
      if (w.__run) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return async () => {
    await page.waitForTimeout(450);
    return page.evaluate(() => {
      const w = window as unknown as { __w: { sheets: number[]; dim: number; page: number | null }[]; __run: boolean };
      w.__run = false;
      const full = Math.max(...w.__w.map((f) => f.dim), 0.0001);
      let sheet = 0;
      let dim = 0;
      let pageStep = 0;
      for (let i = 1; i < w.__w.length; i++) {
        const [a, b] = [w.__w[i - 1], w.__w[i]];
        dim = Math.max(dim, Math.abs(b.dim - a.dim) / full);
        // A page that is not there counts as 0, so a cut while it is still visible is a step.
        pageStep = Math.max(pageStep, Math.abs((b.page ?? 0) - (a.page ?? 0)));
        for (let k = 0; k < Math.max(a.sheets.length, b.sheets.length); k++) sheet = Math.max(sheet, Math.abs((b.sheets[k] ?? 0) - (a.sheets[k] ?? 0)));
      }
      return { sheet, dim, pageStep };
    });
  };
}

test.describe('panels, round 2: one way out for every sheet', () => {
  test('Edit Space: Done, Return in the name and the close button all fade out; the dim never snaps', async ({ page }) => {
    await openApp(page);
    for (const how of ['done', 'return', 'x'] as const) {
      await page.getByTestId('btn-new-space').click();
      await expect(page.getByTestId('space-editor')).toBeVisible();
      // Touched, so closing keeps the Space (an untouched new Space is removed as it closes: see the report).
      if (how === 'x') await page.getByTestId('space-name-input').fill('Kept');
      await page.waitForTimeout(350);
      const stop = await watch(page);
      if (how === 'done') await page.getByTestId('space-done').click();
      else if (how === 'return') await page.getByTestId('space-name-input').press('Enter');
      else await page.getByTestId('sheet-close').click();
      await expect(page.getByTestId('space-editor')).toHaveCount(0);
      const r = await stop();
      expect(r.sheet, how).toBeLessThan(0.5);
      expect(r.dim, how).toBeLessThan(0.5);
    }
  });

  test('a sheet opened from Settings fades its dim in and out over Settings, which never leaves', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'links');
    await page.waitForTimeout(350);
    const stop = await watch(page);
    await page.getByTestId('settings-open-routing').click();
    await expect(page.getByTestId('routing-panel')).toBeVisible();
    await page.waitForTimeout(350);
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('routing-panel')).toHaveCount(0);
    const r = await stop();
    expect(r.sheet).toBeLessThan(0.5);
    expect(r.dim).toBeLessThan(0.5);
    // Settings was drawn throughout: it never went from visible to gone or back.
    expect(r.pageStep).toBeLessThan(0.05);
    await expect(page.getByTestId('settings')).toBeVisible();
  });

  test('Boosts opened from Settings stay over Settings through the editor, and every way back ends on Settings', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'extensions');
    await page.getByTestId('settings-open-boosts').click();
    await expect(page.getByTestId('boosts-list')).toBeVisible();
    // A Boost to open: make one from the list's own field.
    await page.getByTestId('boost-new-domain').fill('example.com');
    await page.getByTestId('boost-new').click();
    await expect(page.getByTestId('boost-editor')).toBeVisible();
    await expect(page.getByTestId('settings')).toBeVisible();
    // The editor's "All Boosts", then Esc on the list: back on Settings, on the Extensions tab.
    await page.getByRole('button', { name: 'All Boosts' }).click();
    await expect(page.getByTestId('boosts-list')).toBeVisible();
    await expect(page.getByTestId('settings')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('boosts-list')).toHaveCount(0);
    await expect(page.getByTestId('settings')).toBeVisible();
    await expect(page.getByTestId('settings-advanced')).toHaveAttribute('aria-selected', 'true');
    // And Done on an editor reached the same way.
    await page.getByTestId('settings-open-boosts').click();
    await page.getByTestId('boost-edit').first().click();
    await expect(page.getByTestId('boost-editor')).toBeVisible();
    await page.getByTestId('boost-done').click();
    await expect(page.getByTestId('boost-editor')).toHaveCount(0);
    await expect(page.getByTestId('settings')).toBeVisible();
  });

  test('one sheet handing over to the next: both are drawn for a moment, the dim never moves', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'news.example.com');
    await page.keyboard.press(`${MOD}+Alt+b`);
    await expect(page.getByTestId('boost-editor')).toBeVisible();
    await page.waitForTimeout(350);
    const stop = await watch(page);
    await page.getByRole('button', { name: 'All Boosts' }).click();
    await expect(page.getByTestId('boosts-list')).toBeVisible();
    // The editor is still fading while the list arrives.
    await expect(page.getByTestId('boost-editor')).toHaveCount(0);
    const r = await stop();
    expect(r.sheet).toBeLessThan(0.5);
    expect(r.dim).toBeLessThan(0.05);
    // Closing the list right afterwards fades the dim like any other close.
    const stop2 = await watch(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('boosts-list')).toHaveCount(0);
    const r2 = await stop2();
    expect(r2.dim).toBeLessThan(0.5);
  });

  test('the Archive\'s "Change" fades the sheet out while Settings arrives', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-archive').click();
    await expect(page.getByTestId('archive-page')).toBeVisible();
    await page.waitForTimeout(350);
    const stop = await watch(page);
    await page.getByTestId('archive-settings').click();
    await expect(page.getByTestId('settings')).toBeVisible();
    await expect(page.getByTestId('archive-page')).toHaveCount(0);
    const r = await stop();
    expect(r.sheet).toBeLessThan(0.5);
    expect(r.dim).toBeLessThan(0.5);
  });
});

test.describe('Settings page: a transition like a sheet', () => {
  /** The Settings page's opacity, every frame, from the moment `mark()` is called. */
  const pageSeries = async (page: Page) => {
    await page.evaluate(() => {
      const w = window as unknown as { __p: number[]; __go: boolean };
      w.__p = [];
      w.__go = true;
      const tick = () => {
        const el = document.querySelector('.kite-page:not(.lazy-wait)');
        w.__p.push(el ? Number(getComputedStyle(el).opacity) : 0);
        if (w.__go) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    return {
      mark: () => page.evaluate(() => (window as unknown as { __p: number[] }).__p.length),
      end: () => page.evaluate(() => ((window as unknown as { __go: boolean }).__go = false, (window as unknown as { __p: number[] }).__p)),
    };
  };

  test('closed in the middle of its entrance, it turns round from where it is: no jump up first', async ({ page }) => {
    await openApp(page);
    await page.waitForTimeout(1800);
    const rec = await pageSeries(page);
    await page.keyboard.press(`${MOD}+Comma`);
    await page.waitForTimeout(70);
    const at = await rec.mark();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings')).toHaveCount(0);
    const series = (await rec.end()).slice(Math.max(0, at - 1));
    // From the Esc on, it only goes down (a frame or two of the old direction is allowed).
    for (let i = 2; i < series.length; i++) expect(series[i], `frame ${i}: ${series.map((v) => v.toFixed(2))}`).toBeLessThanOrEqual(series[1] + 0.02);
    expect(Math.max(...series.slice(2))).toBeLessThan(0.99);
  });

  test('reopened in the middle of its exit, it turns round from where it is: no blink out first', async ({ page }) => {
    await openApp(page);
    await openSettings(page);
    await page.waitForTimeout(350);
    const rec = await pageSeries(page);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(50);
    const at = await rec.mark();
    await page.keyboard.press(`${MOD}+Comma`);
    await expect(page.getByTestId('settings')).toBeVisible();
    await page.waitForTimeout(300);
    const series = (await rec.end()).slice(Math.max(0, at - 1));
    const low = Math.min(...series);
    // It never goes lower than where it was when reopened (give one frame for the turn).
    for (let i = 2; i < series.length; i++) expect(series[i], `frame ${i}: ${series.map((v) => v.toFixed(2))}`).toBeGreaterThanOrEqual(Math.min(series[1], series[0]) - 0.02);
    expect(low).toBeGreaterThan(0);
    await expect(page.getByTestId('settings')).toBeVisible();
  });
});

test.describe('Motion feels: one list in Settings and in Customize', () => {
  test('both offer Calm, Snappy and Bouncy and show the same one ticked', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'motion');
    await expect(page.getByTestId('set-feel').getByRole('radio')).toHaveText(['Calm', 'Snappy', 'Bouncy']);
    await page.getByTestId('set-feel-snappy').click();
    await page.getByTestId('sheet-close').click();
    await openLook(page);
    await expect(page.getByTestId('cz-feel').getByRole('radio')).toHaveText(['Calm', 'Snappy', 'Bouncy']);
    await expect(page.getByTestId('cz-feel-snappy')).toHaveAttribute('aria-checked', 'true');
  });

  test('a feel an older version saved (Smooth) loads as Calm, and the next save writes Calm', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    const state = await savedState(page);
    state.settings.motionFeel = 'smooth';
    await page.evaluate((s) => localStorage.setItem('kite-state', JSON.stringify(s)), state);
    await page.reload();
    await expect(page.getByTestId('sidebar')).toBeVisible();
    await openSettings(page, 'motion');
    await expect(page.getByTestId('set-feel-style')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await newTab(page, 'b.com');
    await expect.poll(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem('kite-state')!))).settings.motionFeel).toBe('style');
  });
});

test.describe('small things', () => {
  test('colour handles that land on each other step aside and stay inside the field', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'spaces');
    await expect(page.getByTestId('colour-field')).toBeVisible();
    await page.getByTestId('colour-dot-1').scrollIntoViewIfNeeded();
    // Put the second handle on the first, low in the field.
    const first = (await page.getByTestId('colour-dot-0').boundingBox())!;
    const field0 = (await page.getByTestId('colour-field').boundingBox())!;
    await dragDot(page, 1, (first.x + first.width / 2 - field0.x) / field0.width, 0.97);
    await dragDot(page, 0, 0.5, 0.97);
    await dragDot(page, 1, 0.5, 0.97);
    const field = (await page.getByTestId('colour-field').boundingBox())!;
    const dots = await page.locator('[data-testid^="colour-dot-"]').evaluateAll((els) => els.filter((e) => (e as HTMLElement).dataset.covered).map((e) => e.getBoundingClientRect().toJSON()));
    expect(dots.length).toBeGreaterThan(0);
    for (const d of dots) {
      expect(d.top).toBeGreaterThanOrEqual(field.y - 1);
      expect(d.bottom).toBeLessThanOrEqual(field.y + field.height + 1);
      expect(d.left).toBeGreaterThanOrEqual(field.x - 1);
      expect(d.right).toBeLessThanOrEqual(field.x + field.width + 1);
    }
  });

  test('clearing data keeps the keyboard where it was, and the confirm button stays focusable while it works', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'privacy');
    const clear = page.getByTestId('clear-data');
    await clear.scrollIntoViewIfNeeded();
    await clear.focus();
    await page.keyboard.press('Enter');
    const confirm = page.getByTestId('clear-data-confirm');
    await confirm.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('toast').last()).toContainText('Browsing data cleared');
    await expect(page.getByTestId('clear-data')).toBeFocused();
  });
});
