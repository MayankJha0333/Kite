import type { Page } from '@playwright/test';
import { dragDot } from './colourField';
import { test, expect, newTab, savedState, MOD, openLook } from './fixtures';

const hooks = <T>(page: Page, fn: string, arg?: unknown) => page.evaluate(([f, a]) => new Function('t', 'arg', `return ${f}`)((window as any).__kiteTest, a), [fn, arg] as const) as Promise<T>;
const sounds = (page: Page) => page.evaluate(() => [...((window as any).__kiteSounds as string[])]);
const cssVar = (page: Page, name: string) => page.getByTestId('app').evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name);

/** The desktop app's layout (macOS window buttons and all), in a plain browser. */
/** A copy on the Floating margin (10px, the default), which these layout tests measure. */
const FLOATING = { settings: { gap: 10, layoutVersion: 3 } };
/** A copy that chose Edge to edge (no margin). */
const EDGE = { settings: { gap: 0, layoutVersion: 3 } };

async function openDesktop(page: Page, opts: { state?: unknown } = {}) {
  if (opts.state) await page.addInitScript((st) => localStorage.setItem('kite-state', JSON.stringify(st)), opts.state);
  await page.goto('/?platform=darwin&chrome=electron');
  await expect(page.getByTestId('sidebar')).toBeVisible();
}
const lastButtons = (page: Page) => hooks<{ visible: boolean; x: number; y: number }>(page, 't.windowButtons[t.windowButtons.length - 1]');

test.describe('layout: no wasted space around the page', () => {
  test('hiding the sidebar gives the page the whole window, with the same margin on every side', async ({ page }) => {
    await openDesktop(page, { state: FLOATING });
    await newTab(page, 'https://youtube.com');
    await page.keyboard.press(`${MOD}+s`);
    await expect(page.getByTestId('app')).toHaveAttribute('data-collapsed', 'true');
    await expect.poll(async () => (await page.getByTestId('page-card').boundingBox())!.x).toBe(10);
    const card = (await page.getByTestId('page-card').boundingBox())!;
    const vp = page.viewportSize()!;
    // 10px all round: there used to be a 36px empty band on top.
    expect([card.x, card.y, vp.width - card.x - card.width, vp.height - card.y - card.height]).toEqual([10, 10, 10, 10]);
    // The window buttons hide with the sidebar instead of needing that band…
    expect(await lastButtons(page)).toMatchObject({ visible: false });
    // …and come back, inside the sidebar, when it slides out (move to the edge like a hand would:
    // the sidebar then covers the edge strip, so a plain hover check would see it "intercepting").
    await page.mouse.move(600, 300);
    await page.mouse.move(4, 300, { steps: 2 });
    await expect(page.getByTestId('app')).toHaveAttribute('data-sidebar-peek', 'true');
    expect(await lastButtons(page)).toEqual({ visible: true, x: 18, y: 22 });
    await page.keyboard.press(`${MOD}+s`);
    expect(await lastButtons(page)).toEqual({ visible: true, x: 13, y: 17 });
  });

  test('with Edge to edge chosen the page has no inner gap, and a hairline where it meets the pinned sidebar on either side', async ({ page }) => {
    await openDesktop(page, { state: EDGE });
    await newTab(page, 'https://a.com');
    const edge = (side: 'left' | 'right') =>
      page.getByTestId('page-card').evaluate((el, w) => {
        const after = getComputedStyle(el, '::after');
        return { width: after.width, side: w === 'left' ? after.left : after.right, content: after.content };
      }, side);
    expect(await cssVar(page, '--gap')).toBe('0px');
    const sidebar = (await page.getByTestId('sidebar').boundingBox())!;
    const card = (await page.getByTestId('page-card').boundingBox())!;
    expect([card.x, card.y, card.height]).toEqual([sidebar.x + sidebar.width, 0, page.viewportSize()!.height]);
    expect(await edge('left')).toMatchObject({ width: '1px', side: '0px' });
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-appearance').click();
    await page.getByTestId('set-side-right').click();
    await page.getByTestId('sheet-close').click();
    const right = (await page.getByTestId('page-card').boundingBox())!;
    expect([right.x, right.x + right.width]).toEqual([0, (await page.getByTestId('sidebar').boundingBox())!.x]);
    expect(await edge('right')).toMatchObject({ width: '1px', side: '0px' });
  });

  test('no strip over the site moves the window at no margin; with a margin there is one', async ({ page }) => {
    await openDesktop(page, { state: EDGE });
    await newTab(page, 'https://a.com');
    await page.keyboard.press(`${MOD}+s`);
    await expect(page.getByTestId('app')).toHaveAttribute('data-collapsed', 'true');
    const strip = () => page.locator('.stage').evaluate((el) => getComputedStyle(el, '::before').display);
    expect(await strip()).toBe('none');
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-appearance').click();
    await page.getByTestId('set-margin-float').click();
    await page.getByTestId('sheet-close').click();
    expect(await strip()).toBe('block');
  });

  test('a quick flick to the window edge brings the hidden sidebar back', async ({ page }) => {
    await openDesktop(page);
    await newTab(page, 'https://a.com');
    await page.mouse.move(600, 300);
    await page.keyboard.press(`${MOD}+s`);
    await expect(page.getByTestId('app')).not.toHaveAttribute('data-sidebar-peek', 'true');
    await page.mouse.move(0, 300, { steps: 2 });
    await expect(page.getByTestId('app')).toHaveAttribute('data-sidebar-peek', 'true');
    expect(await lastButtons(page)).toMatchObject({ visible: true });
  });

  test('moving out of the window through its side also brings the sidebar (window not at the screen edge)', async ({ page }) => {
    await openDesktop(page);
    await newTab(page, 'https://a.com');
    await page.mouse.move(600, 300);
    await page.keyboard.press(`${MOD}+s`);
    await page.mouse.move(40, 300);
    await page.mouse.move(-40, 300);
    await expect(page.getByTestId('app')).toHaveAttribute('data-sidebar-peek', 'true');
    // Back on the page, it tucks away again.
    await page.mouse.move(700, 300);
    await expect(page.getByTestId('app')).not.toHaveAttribute('data-sidebar-peek', 'true');
    // Heading for the menu bar (out through the top-left corner) does not open it.
    await page.mouse.move(30, 4);
    await page.mouse.move(-20, -30);
    await page.waitForTimeout(150);
    await expect(page.getByTestId('app')).not.toHaveAttribute('data-sidebar-peek', 'true');
  });

  test('with no margin chosen, the page touches every edge', async ({ page }) => {
    await openDesktop(page);
    await newTab(page, 'https://a.com');
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-appearance').click();
    await page.getByTestId('set-margin-edge').click();
    await page.getByTestId('sheet-close').click();
    await page.keyboard.press(`${MOD}+s`);
    await expect.poll(async () => (await page.getByTestId('page-card').boundingBox())!.x).toBe(0);
    const card = (await page.getByTestId('page-card').boundingBox())!;
    expect([card.y, card.width, card.height]).toEqual([0, page.viewportSize()!.width, page.viewportSize()!.height]);
  });

  test('sidebar on the right: the window buttons move into it and follow the window and sidebar size', async ({ page }) => {
    await openDesktop(page, { state: FLOATING });
    await newTab(page, 'https://a.com');
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-appearance').click();
    await page.getByTestId('set-side-right').click();
    await page.getByTestId('sheet-close').click();
    const card = (await page.getByTestId('page-card').boundingBox())!;
    expect([card.x, card.y]).toEqual([10, 10]); // no band on top here either
    expect(await lastButtons(page)).toEqual({ visible: true, x: 1280 - 228 + 14, y: 17 });
    // The sidebar keeps room for them.
    await expect(page.locator('.sb-top')).toHaveAttribute('data-lights', 'true');
    await page.setViewportSize({ width: 1000, height: 700 });
    await expect.poll(() => lastButtons(page)).toEqual({ visible: true, x: 1000 - 228 + 14, y: 17 });
  });

  test('full screen: no window buttons, so nothing is reserved for them anywhere', async ({ page }) => {
    await openDesktop(page);
    await expect(page.locator('.sb-top')).toHaveAttribute('data-lights', 'true');
    const before = (await page.getByTestId('btn-toggle-sidebar').boundingBox())!.x;
    await hooks(page, 't.windowState({ fullscreen: true })');
    await expect(page.getByTestId('app')).toHaveAttribute('data-fullscreen', 'true');
    await expect(page.locator('.sb-top')).not.toHaveAttribute('data-lights', 'true');
    expect((await page.getByTestId('btn-toggle-sidebar').boundingBox())!.x).toBeLessThan(before - 60);
    // macOS shows them itself at the top edge in full screen, as in every other app.
    expect(await lastButtons(page)).toMatchObject({ visible: true });
    // …even with the sidebar hidden.
    await page.keyboard.press(`${MOD}+s`);
    expect(await lastButtons(page)).toMatchObject({ visible: true });
    await page.keyboard.press(`${MOD}+s`);
    await hooks(page, 't.windowState({ fullscreen: false })');
    await expect(page.locator('.sb-top')).toHaveAttribute('data-lights', 'true');
  });

  test('small windows: the sidebar gives way to the page; keyboard focus is always visible', async ({ page }) => {
    await openDesktop(page);
    await newTab(page, 'https://a.com');
    await page.setViewportSize({ width: 720, height: 480 });
    await expect.poll(async () => (await page.getByTestId('sidebar').boundingBox())!.width).toBeLessThanOrEqual(216);
    expect((await page.getByTestId('page-card').boundingBox())!.width).toBeGreaterThan(480);
    await page.getByTestId('btn-settings').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    expect(await page.getByTestId('btn-settings').evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  });
});

test.describe('themes', () => {
  test('a new Kite starts on the Kite look (Arc’s dark gradient, dark whatever the system says), and Customize’s Look has every theme control', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openDesktop(page);
    expect(await cssVar(page, '--tint-2')).toBe('#7075f8');
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'dark');
    expect(await cssVar(page, '--backdrop')).toMatch(/^linear-gradient\(135deg/);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'dark');
    await openLook(page);
    // The Color tab: the field with the gradient's dots, the looks (Kite chosen), then Mode, Intensity and Grain.
    await expect(page.getByTestId('preset-kite')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-testid^="colour-dot-"]')).toHaveCount(3); // the gradient's four stops show as first, middle and last
    await expect(page.locator('[data-testid^="preset-"]')).toHaveCount(28);
    for (const id of ['colour-field', 'colour-add', 'colour-remove', 'space-intensity', 'space-grain', 'space-mode-light', 'space-mode-dark', 'space-mode-system']) await expect(page.getByTestId(id)).toBeVisible();
    // The Picture tab: no picture chosen.
    await page.getByTestId('theme-tab-picture').click();
    await expect(page.getByTestId('backdrop-none')).toHaveAttribute('aria-checked', 'true');
  });

  test('every colour of the field paints the window, in light and dark, and the app stays readable', async ({ page }) => {
    test.slow(); // 35 colours × light and dark: more than 30s on slow CI runners
    await openDesktop(page);
    await newTab(page, 'https://a.com');
    await openLook(page);
    await page.getByTestId('preset-quiet').click(); // a plain one-dot look to drag
    const contrast = () =>
      page.getByTestId('app').evaluate((el) => {
        const cs = getComputedStyle(el);
        const rgb = (s: string) => {
          const m = s.match(/\d+(\.\d+)?/g)!.map(Number);
          return m.length >= 3 ? m.slice(0, 3) : [0, 0, 0];
        };
        const lum = ([r, g, b]: number[]) => {
          const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const sb = getComputedStyle(document.querySelector('[data-testid=sidebar]')!);
        const ink = cs.getPropertyValue('--ink').trim();
        const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
        const a = lum(hex(ink));
        const b = lum(rgb(sb.backgroundColor === 'rgba(0, 0, 0, 0)' ? cs.getPropertyValue('--chrome-mid').trim().startsWith('#') ? `rgb(${hex(cs.getPropertyValue('--chrome-mid').trim()).join(',')})` : sb.backgroundColor : sb.backgroundColor));
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
    for (const fy of [0, 0.25, 0.5, 0.75, 1]) {
      for (const fx of [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
        await dragDot(page, 0, fx, fy);
        for (const mode of ['light', 'dark']) {
          await page.getByTestId(`space-mode-${mode}`).click();
          await expect(page.getByTestId('app')).toHaveAttribute('data-theme', mode);
          expect(await contrast(), `${fx},${fy} ${mode}`).toBeGreaterThanOrEqual(4.5);
          await expect(page.locator('.row[data-active]')).toBeVisible();
        }
      }
    }
    // Everything is saved on the Space as a plain colour.
    const s = await savedState(page);
    expect(s.spaces[0].theme.colors[1]).toMatch(/^#[0-9a-f]{6}$/);
    expect(s.spaces[0].theme).not.toHaveProperty('gradient');
  });
});

test.describe('interface sounds', () => {
  test('tabs, Spaces, panels and downloads each have a sound', async ({ page }) => {
    await openDesktop(page);
    await newTab(page, 'https://a.com');
    await newTab(page, 'https://b.com');
    expect(await sounds(page)).toEqual(['pop', 'open', 'pop', 'open']);
    await page.keyboard.press(`${MOD}+w`);
    await page.getByTestId('btn-new-space').click();
    await page.getByTestId('space-done').click();
    await page.keyboard.press('Control+1');
    await hooks(page, 't.downloadDone(arg)', { id: 'd', url: 'u', name: 'a.zip', path: '/a.zip', kind: 'file', state: 'completed', received: 1, total: 1, speed: 0, startedAt: 1, resumable: true, site: 'a.com' });
    expect((await sounds(page)).slice(4)).toEqual(['close', 'pop', 'switch', 'done']);
  });

  test('they can be turned off, the volume is saved, and "Play" lets you hear it', async ({ page }) => {
    await openDesktop(page);
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-general').click();
    await page.getByTestId('set-volume').fill('0.8');
    await page.getByTestId('set-sounds').click();
    expect((await savedState(page)).settings).toMatchObject({ sounds: false, soundVolume: 0.8 });
    await page.getByTestId('sheet-close').click();
    const before = (await sounds(page)).length;
    await newTab(page, 'https://a.com');
    await page.keyboard.press(`${MOD}+w`);
    expect((await sounds(page)).length).toBe(before); // silence
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-general').click();
    // Volume and Play are greyed out while sounds are off.
    await expect(page.locator('.set-row[data-off]').filter({ has: page.getByTestId('set-volume') })).toHaveCount(1);
    await page.getByTestId('set-sounds').click();
    await page.getByTestId('set-sound-test').click();
    expect((await sounds(page)).pop()).toBe('done');
  });
});
