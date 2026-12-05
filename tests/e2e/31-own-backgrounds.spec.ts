// Your own gradient and your own picture as a Space's background, on top of the plain
// Kite look Kite starts with.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dragDot } from './colourField';
import { test, expect, openApp, savedState, openLook, closeCustomize } from './fixtures';

const cssVar = (page: import('@playwright/test').Page, name: string) => page.getByTestId('app').evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name);

test.describe('own backgrounds', () => {
  test('Kite starts on Arc\'s dark gradient (Calm Air gives plain colours following the system); a gradient preset can be picked, and its colours, count and angle changed and saved', async ({ page }) => {
    await openApp(page);
    // Arc's dark gradient for the window frame, in light or dark system alike.
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'dark');
    expect(await cssVar(page, '--backdrop')).toMatch(/^linear-gradient\(135deg/);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'dark');
    expect(await cssVar(page, '--backdrop')).toMatch(/^linear-gradient\(135deg/);
    expect(await cssVar(page, '--accent')).toBe('#8d91f9');
    await expect(page.getByTestId('empty-state')).toHaveAttribute('data-backdrop', 'gradient');
    await openLook(page);
    await expect(page.getByTestId('preset-kite')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('preset-quiet').click(); // plain colours again: one flat tint, light or dark from the system
    await page.getByTestId('space-mode-system').click(); // Calm Air keeps the mode, so follow the system
    expect(await cssVar(page, '--backdrop')).toBe('#e9f0ee');
    await expect(page.getByTestId('empty-state')).not.toHaveAttribute('data-backdrop', 'gradient');
    await page.getByTestId('preset-tide').click(); // a ready-made look with three dots
    await expect(page.getByTestId('empty-state')).toHaveAttribute('data-backdrop', 'gradient');
    await expect(page.locator('[data-testid^="colour-dot-"]')).toHaveCount(3);
    await expect(page.getByTestId('colour-add')).toBeDisabled(); // three at most
    await dragDot(page, 0, 0.9, 0.2);
    await page.getByTestId('colour-remove').click(); // removes the chosen dot
    await expect(page.locator('[data-testid^="colour-dot-"]')).toHaveCount(2);
    await page.getByTestId('colour-add').click();
    await expect(page.locator('[data-testid^="colour-dot-"]')).toHaveCount(3);
    expect(await cssVar(page, '--backdrop')).toMatch(/^linear-gradient\(160deg/);
    const s = await savedState(page);
    expect(s.spaces[0].theme.gradient.colors).toHaveLength(3);
    expect(s.spaces[0].theme.colors[0]).toBe(s.spaces[0].theme.gradient.colors[0]);
    // One dot is a plain colour again: the gradient is turned off.
    await page.getByTestId('colour-remove').click();
    await page.getByTestId('colour-remove').click();
    await expect(page.getByTestId('colour-remove')).toBeDisabled(); // one at least
    expect((await savedState(page)).spaces[0].theme.gradient).toBeUndefined();
  });

  test('upload a picture: it paints the window and the home page, brings its own colours and tone, and stays after a reload', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    const file = readFileSync(resolve(process.cwd(), 'src/renderer/assets/backgrounds/dawn.jpg'));
    await page.getByTestId('theme-tab-picture').click(); // the Picture tab holds Kite's pictures and the slot for your own
    await page.getByTestId('backdrop-upload-input').setInputFiles({ name: 'my-dawn.jpg', mimeType: 'image/jpeg', buffer: file });
    await expect(page.getByTestId('backdrop-photo')).toHaveAttribute('aria-checked', 'true');
    // The first level shows what the Space has: Picture is the chosen background.
    await expect(page.getByTestId('backdrop-photo')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('app')).toHaveAttribute('data-backdrop', 'photo');
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'light'); // a light picture
    const s = await savedState(page);
    expect(s.spaces[0].theme.photo).toMatchObject({ id: expect.stringMatching(/^img-/), tone: 'light' });
    expect(s.spaces[0].theme.gradient).toBeUndefined();
    await closeCustomize(page);
    await expect(page.getByTestId('empty-state')).toHaveAttribute('data-backdrop', 'photo');
    await expect(page.getByTestId('start-bg')).toHaveCSS('background-image', /^url\("blob:/);
    await page.reload();
    await expect(page.getByTestId('empty-state')).toHaveAttribute('data-backdrop', 'photo');
    await expect(page.getByTestId('app')).toHaveAttribute('data-backdrop', 'photo');
  });

  test('a file that is not a picture is refused with a message', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await page.getByTestId('theme-tab-picture').click();
    await page.getByTestId('backdrop-upload-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByTestId('toast').filter({ hasText: 'That file isn’t a picture.' })).toBeVisible();
    expect((await savedState(page))?.spaces[0].theme.photo).toBeUndefined();
  });
});
