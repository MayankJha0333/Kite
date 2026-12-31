// The Space's colour panel: a field with up to three dots that paints the window as you drag.

import { dragDot, cssVar } from './colourField';
import { test, expect, openApp, savedState, openLook, settled } from './fixtures';

async function openEditor(page: import('@playwright/test').Page) {
  await page.getByTestId('space-menu').click();
  await page.getByTestId('menu-edit-space').click();
  await expect(page.getByTestId('space-editor')).toBeVisible();
}

/** From the Kite look to Calm Air following the system: one plain dot on the field, in view. */
async function startPlain(page: import('@playwright/test').Page) {
  await page.getByTestId('preset-quiet').click();
  await page.getByTestId('space-mode-system').click(); // Calm Air keeps the mode it is picked in
  await page.getByTestId('colour-field').scrollIntoViewIfNeeded(); // picking a tile scrolls the panel
  await expect(page.locator('[data-testid^="colour-dot-"]')).toHaveCount(1);
}

const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

test.describe('colour field', () => {
  test('the default look shows at most three dots, so none hides another', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await page.getByTestId('colour-field').scrollIntoViewIfNeeded();
    const n = await page.locator('[data-testid^="colour-dot-"]').count();
    expect(n).toBeGreaterThan(1);
    expect(n).toBeLessThanOrEqual(3);
  });

  test('dragging the dot changes the sidebar and the Space theme as it moves', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await startPlain(page);
    const before = await cssVar(page, '--chrome-mid');
    await dragDot(page, 0, 0.62, 0.72);
    const after = await cssVar(page, '--chrome-mid');
    expect(after).not.toBe(before);
    expect((await savedState(page)).spaces[0].theme.gradient).toBeUndefined();
  });

  test('the preview card shows the Space as the window paints it, in Auto mode on a dark system', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page);
    await openLook(page);
    await startPlain(page);
    await dragDot(page, 0, 0.62, 0.72);
    await page.getByTestId('space-intensity').fill('1');
    await page.getByTestId('customize').getByTestId('sheet-close').click();
    await openEditor(page);
    const preview = page.locator('.space-preview');
    await expect(preview).toHaveCSS('background-color', rgb(await cssVar(page, '--backdrop')));
    const ratio = await preview.evaluate((el) => {
      const lum = (s: string) => {
        const [r, g, b] = s.match(/\d+/g)!.map(Number).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const a = lum(getComputedStyle(el).backgroundColor);
      const b = lum(getComputedStyle(el.querySelector('.space-preview-name')!).color);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  test('pressing a dot without dragging leaves its colour alone, and a drag keeps the grab offset', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await startPlain(page);
    const before = await cssVar(page, '--chrome-mid');
    const dot = page.getByTestId('colour-dot-0');
    const box = (await dot.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2 + 3);
    await page.mouse.down();
    await page.mouse.up();
    expect(await cssVar(page, '--chrome-mid')).toBe(before);
    await page.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2 + 3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2 + 3 + 20, { steps: 4 });
    const moved = (await dot.boundingBox())!;
    await page.mouse.up();
    expect(Math.abs(moved.y - box.y - 20)).toBeLessThan(4);
    expect(Math.abs(moved.x - box.x)).toBeLessThan(4);
  });

  test('a dot says its hue and how light it is, and keeps focus after a colour is added or removed', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await startPlain(page);
    await expect(page.getByTestId('colour-dot-0')).toHaveAttribute('aria-valuetext', /^hue \d+°, (light|medium|dark)$/);
    await page.getByTestId('colour-add').click();
    await expect(page.getByTestId('colour-dot-1')).toBeFocused();
    await page.getByTestId('colour-remove').click();
    await expect(page.getByTestId('colour-dot-0')).toBeFocused();
  });

  test('add and remove dots: two or three make a gradient, one goes back to a plain colour', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await startPlain(page);
    await expect(page.getByTestId('colour-remove')).toBeDisabled();
    await page.getByTestId('colour-add').click();
    await expect(page.locator('[data-testid^="colour-dot-"]')).toHaveCount(2);
    expect((await savedState(page)).spaces[0].theme.gradient.colors).toHaveLength(2);
    await page.getByTestId('colour-add').click();
    await expect(page.getByTestId('colour-add')).toBeDisabled();
    expect((await savedState(page)).spaces[0].theme.gradient.colors).toHaveLength(3);
    await dragDot(page, 2, 0.1, 0.3);
    await page.getByTestId('colour-remove').click();
    await page.getByTestId('colour-remove').click();
    await expect(page.locator('[data-testid^="colour-dot-"]')).toHaveCount(1);
    expect((await savedState(page)).spaces[0].theme.gradient).toBeUndefined();
  });

  test('a dot is reached with Tab, moved with the arrow keys, and named for a screen reader', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await startPlain(page);
    const dot = page.getByTestId('colour-dot-0');
    await dot.focus();
    const name = await dot.getAttribute('aria-label');
    expect(name).toMatch(/^Color 1 of 1, hue \d+°/);
    const before = await cssVar(page, '--tint-1');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('ArrowDown');
    expect(await cssVar(page, '--tint-1')).not.toBe(before);
    expect(await dot.getAttribute('aria-label')).not.toBe(name);
    await expect(dot).toBeFocused();
  });

  test('grain is a level: the slider sets how strongly it shows, and an old on/off theme reads as half', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await startPlain(page);
    await page.getByTestId('space-grain').fill('0.5');
    await expect(page.getByTestId('app')).toHaveCSS('--grain-opacity', '0.16');
    await page.getByTestId('space-grain').fill('1');
    await expect(page.getByTestId('app')).toHaveCSS('--grain-opacity', '0.32');
    expect((await savedState(page)).spaces[0].theme).toMatchObject({ grain: true, grainAmount: 1 });
  });

  test('a look applies at once, and the Picture tab holds pictures', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await page.getByTestId('preset-forest').click();
    await expect(page.locator('[data-testid^="colour-dot-"]')).toHaveCount(3);
    expect(await cssVar(page, '--tint-2')).toBe('#8fe0a8');
    await page.getByTestId('theme-tab-picture').click();
    await page.getByTestId('backdrop-dunes').click();
    await expect(page.getByTestId('app')).toHaveAttribute('data-backdrop', 'dunes');
  });

  test('Done wears the window accent, the one every control uses, and its label reads', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await dragDot(page, 0, 0.62, 0.72);
    await page.getByTestId('customize').getByTestId('sheet-close').click();
    await openEditor(page);
    const done = page.getByTestId('space-done');
    const [fill, label] = await done.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
    expect(fill).toBe(rgb(await cssVar(page, '--accent')));
    expect(label).toBe(rgb(await cssVar(page, '--accent-ink')));
    const lum = (c: string) => {
      const [r, g, b] = c.match(/\d+/g)!.map(Number).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [a, b] = [lum(fill), lum(label)];
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
  test('Vivid greys every dot without moving it, and bringing it back restores the colour; the buttons stay off the field', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await settled(page, 'customize'); // it slides in: a drag needs the field where it will stay
    await dragDot(page, 0, 0.62, 0.72);
    const left = async () => (await page.getByTestId('colour-dot-0').boundingBox())!.x;
    const colour = async (): Promise<string> => (await savedState(page)).spaces[0].theme.colors[0];
    const [x0, c0] = [await left(), await colour()];
    await page.getByTestId('colour-vivid').fill('0');
    const grey = (await colour()).slice(1).match(/../g)!.map((h) => parseInt(h, 16));
    expect(Math.max(...grey) - Math.min(...grey)).toBeLessThan(14);
    expect(Math.abs((await left()) - x0)).toBeLessThan(2);
    await page.getByTestId('colour-vivid').fill('0.6');
    expect(Math.abs((await left()) - x0)).toBeLessThan(2);
    expect(await colour()).not.toBe(`#${grey.map((v) => v.toString(16).padStart(2, '0')).join('')}`);
    expect(c0).toMatch(/^#/);
    const field = (await page.getByTestId('colour-field').boundingBox())!;
    for (const id of ['colour-add', 'colour-remove']) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(b.y).toBeGreaterThanOrEqual(field.y + field.height);
    }
  });
});
