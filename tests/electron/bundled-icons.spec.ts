// The icons Kite ships for the most popular sites, in the real app: a brand-new profile's
// Welcome step shows its starter Favorites with their real icons at once, read from the app's own files.

import { test, expect } from '@playwright/test';
import { launch } from './harness';

test('a fresh profile’s Welcome starter Favorites show real icons immediately', async () => {
  const { app, win } = await launch(undefined, [], { KITE_FIRST_RUN: '1' });
  try {
    await expect(win.getByTestId('welcome')).toBeVisible();
    await win.keyboard.press('Enter');
    await expect(win.getByTestId('welcome-sidebar')).toBeVisible();
    const picks = win.locator('.first-run-pick');
    await expect(picks).toHaveCount(6);
    // Every starter has its picture the moment the step is up: no letter tile, nothing fading in.
    await expect(picks.locator('img.site-icon')).toHaveCount(6);
    await expect(picks.locator('.site-icon.letter')).toHaveCount(0);
    await expect(picks.locator('[data-arriving]')).toHaveCount(0);
    const icons = picks.locator('img.site-icon');
    for (let i = 0; i < 6; i++) {
      expect(await icons.nth(i).getAttribute('src')).toMatch(/^file:\/\/.*\/assets\/.*\.png$/);
      await expect.poll(() => icons.nth(i).evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(64);
    }
  } finally {
    await app.close();
  }
});
