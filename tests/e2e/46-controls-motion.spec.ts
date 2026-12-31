// The movements of the shared controls, sheets, Settings and the Library: that each one runs,
// is over within its budget and leaves things at rest, and that Reduce Motion stops travel.

import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, openCustomize, savedState, settled, MOD } from './fixtures';

/** The animations on an element and everything in it, as "what" plus how long each takes (ms). */
const animations = (page: Page, selector: string) =>
  page.evaluate((s) => [...document.querySelectorAll(s)].flatMap((root) => root.getAnimations({ subtree: true })).map((a) => {
    const t = a.effect!.getComputedTiming();
    const what = a instanceof CSSTransition ? a.transitionProperty : a instanceof CSSAnimation ? a.animationName : 'waapi';
    return { what, ms: Number(t.duration), end: Number(t.endTime) };
  }), selector);
const names = async (page: Page, selector: string) => (await animations(page, selector)).map((a) => a.what);

/** Everything under `selector` has come to rest. */
const rest = (page: Page, selector: string) => expect.poll(() => animations(page, selector)).toEqual([]);

const settingsOpen = async (page: Page) => {
  await page.keyboard.press(`${MOD}+Comma`);
  await expect(page.getByTestId('settings')).toBeVisible();
};

/** How far a highlight is from the thing it highlights, in px. */
const offBy = (page: Page, glider: string, chosen: string) =>
  page.evaluate(([g, c]) => {
    const a = document.querySelector(g)!.getBoundingClientRect();
    const b = document.querySelector(c)!.getBoundingClientRect();
    return Math.round(Math.abs(a.x - b.x) + Math.abs(a.width - b.width));
  }, [glider, chosen]);

test.describe('motion: controls', () => {
  test('a switch carries its knob across on a spring', async ({ page }) => {
    await openApp(page);
    await settingsOpen(page);
    await page.getByTestId('set-suggestions').click();
    expect(await names(page, '[data-testid="set-suggestions"]')).toEqual(expect.arrayContaining(['transform', 'background-color']));
    await rest(page, '[data-testid="set-suggestions"]');
  });

  test('a ticked box draws its check; one that was already ticked does not', async ({ page }) => {
    await openApp(page);
    await settingsOpen(page);
    await page.getByTestId('settings-privacy').click();
    await rest(page, '[data-testid="clear-cache"]');
    await page.getByTestId('clear-cache').click();
    await page.getByTestId('clear-cache').click();
    expect(await page.getByTestId('clear-cache').evaluate((el) => getComputedStyle(el, '::after').transitionProperty)).toBe('clip-path');
    await rest(page, '[data-testid="clear-cache"]');
    expect(await page.getByTestId('clear-cache').evaluate((el) => getComputedStyle(el, '::after').clipPath)).toBe('inset(0px)');
  });

  test('the pill of a track sized to its labels slides, and lands on the chosen one', async ({ page }) => {
    await openApp(page);
    await settingsOpen(page);
    await page.getByTestId('settings-appearance').click();
    await settled(page, 'settings');
    await page.getByTestId('set-density-roomy').click();
    expect(await names(page, '[data-testid="set-density"] > .glider')).toContain('transform');
    await rest(page, '[data-testid="set-density"]');
    expect(await offBy(page, '[data-testid="set-density"] > .glider', '[data-testid="set-density-roomy"]')).toBeLessThanOrEqual(2);
  });
});

test.describe('motion: Settings and the Library', () => {
  test('the cards rise as Settings opens; a tab then slides in from its side', async ({ page }) => {
    await openApp(page);
    await settingsOpen(page);
    expect(await names(page, '.settings-body')).toContain('rise-in');
    await settled(page, 'settings');
    await page.getByTestId('settings-privacy').click();
    const later = await animations(page, '.settings-body');
    expect(later.map((a) => a.what)).toContain('tab-next');
    expect(later.map((a) => a.what)).not.toContain('rise-in');
    expect(later.find((a) => a.what === 'tab-next')!.ms).toBe(150);
    await page.getByTestId('settings-general').click();
    expect(await names(page, '.settings-body')).toContain('tab-prev');
    await rest(page, '.settings-tabs');
    expect(await offBy(page, '.settings-tabs > .glider', '[data-testid="settings-general"]')).toBeLessThanOrEqual(2);
  });

  test('one highlight slides along the Library tabs, and the page comes in from that side', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+y`);
    await settled(page, 'library');
    await page.getByTestId('library-extensions').click();
    expect(await names(page, '.lib-bar .glider')).toContain('transform');
    expect(await names(page, '.lib-pane')).toContain('tab-next');
    await page.getByTestId('library-history').click();
    expect(await names(page, '.lib-pane')).toContain('tab-prev');
    await rest(page, '.lib-bar .glider');
    expect(await offBy(page, '.lib-bar .glider', '[data-testid="library-history"]')).toBeLessThanOrEqual(2);
  });

  test('a removed row is gone at once and fades where it was while the rest close up', async ({ page }) => {
    await openApp(page);
    for (const u of ['alpha.com', 'beta.com', 'gamma.com']) await newTab(page, u);
    await page.keyboard.press(`${MOD}+y`);
    await page.getByTestId('library-history').click();
    await settled(page, 'library');
    const rows = page.getByTestId('history-row');
    await rows.first().hover();
    await rows.first().getByTestId('history-delete').click();
    // Gone as far as anyone can tell, though its picture is still fading.
    await expect(rows).toHaveCount(2);
    const ghost = page.locator('.lib-body [data-ghost]');
    await expect(ghost).toHaveCount(1);
    expect(await ghost.evaluate((el) => (el as HTMLElement).inert)).toBe(true);
    expect((await names(page, '.lib-body')).filter((n) => n === 'waapi').length).toBeGreaterThanOrEqual(2);
    await expect(ghost).toHaveCount(0);
    await rest(page, '.lib-body');
  });

  test('searching is another list: nothing in it moves', async ({ page }) => {
    await openApp(page);
    for (const u of ['alpha.com', 'beta.com']) await newTab(page, u);
    await page.keyboard.press(`${MOD}+y`);
    await page.getByTestId('library-history').click();
    await settled(page, 'library');
    await page.getByTestId('history-search').fill('beta');
    await expect(page.getByTestId('history-row')).toHaveCount(1);
    await expect(page.locator('[data-ghost]')).toHaveCount(0);
    expect(await names(page, '.lib-body .list-row')).not.toContain('waapi');
  });

  test('a row removed from search results still fades where it was', async ({ page }) => {
    await openApp(page);
    for (const u of ['alpha.com', 'beta.com']) await newTab(page, u);
    await page.keyboard.press(`${MOD}+y`);
    await page.getByTestId('library-history').click();
    await settled(page, 'library');
    await page.getByTestId('history-search').fill('.com');
    // The new list is measured once the typing stops.
    await page.waitForTimeout(400);
    const rows = page.getByTestId('history-row');
    await rows.first().hover();
    await rows.first().getByTestId('history-delete').click();
    await expect(page.locator('.lib-body [data-ghost]')).toHaveCount(1);
  });
});

test.describe('motion: sheets', () => {
  test('a sheet lifts into place and takes typing from the first frame', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+t`);
    await page.getByTestId('cb-input').fill('link routing');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('routing-panel')).toBeVisible();
    expect(await names(page, '.sheet')).toContain('transform');
    await page.getByTestId('route-test').fill('a.com');
    await expect(page.getByTestId('route-result')).toBeVisible();
    await rest(page, '.sheet');
    await page.getByTestId('route-add').click();
    expect(await names(page, '[data-testid="route-list"]')).toContain('waapi');
  });

  test('a docked sheet slides from the edge it is docked to', async ({ page }) => {
    await openApp(page);
    /** Its sideways offset part of the way in. */
    const offset = () => page.getByTestId('customize').evaluate((el) => {
      const a = el.getAnimations().find((x) => x instanceof CSSTransition && x.transitionProperty === 'transform')!;
      a.pause();
      a.currentTime = 20;
      const x = new DOMMatrix(getComputedStyle(el).transform).m41;
      a.play();
      return x;
    });
    await openCustomize(page);
    expect(await offset()).toBeGreaterThan(40);
    await settled(page, 'customize');
    await page.getByTestId('cz-side-right').click();
    await page.getByTestId('customize').getByTestId('sheet-close').click();
    await expect(page.getByTestId('customize')).toHaveCount(0);
    await openCustomize(page);
    expect(await offset()).toBeLessThan(-40);
  });

  test('under Reduce Motion nothing travels', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openApp(page);
    for (const u of ['alpha.com', 'beta.com']) await newTab(page, u);
    await page.keyboard.press(`${MOD}+y`);
    await page.getByTestId('library-history').click();
    await page.getByTestId('history-row').first().hover();
    await page.getByTestId('history-row').first().getByTestId('history-delete').click();
    await expect(page.locator('[data-ghost]')).toHaveCount(0);
    expect(await names(page, '.lib-page')).not.toContain('transform');
    expect(await names(page, '.lib-page')).not.toContain('waapi');
    await page.keyboard.press('Escape');
    await page.getByTestId('btn-settings').click(); // a tab is open, so the sidebar's way in
    await expect(page.getByTestId('customize')).toBeVisible();
    expect(await names(page, '.sheet')).not.toContain('transform');
  });
});

test.describe('Settings: living background and tab previews', () => {
  test('both switches are saved; Reduce Motion holds the background still', async ({ page }) => {
    await openApp(page);
    await settingsOpen(page);
    const ambient = page.getByTestId('set-ambient');
    await expect(ambient).toHaveAttribute('aria-checked', 'true');
    await ambient.click();
    await page.getByTestId('set-tab-previews').click();
    expect((await savedState(page)).settings).toMatchObject({ ambientMotion: false, tabPreviews: false });
    await ambient.click();
    await page.getByTestId('set-motion').click();
    await expect(ambient).toBeDisabled();
    await expect(ambient).toHaveAttribute('aria-checked', 'false');
    // The choice is kept for when motion is back.
    expect((await savedState(page)).settings.ambientMotion).toBe(true);
  });

  test('searching Settings finds both', async ({ page }) => {
    await openApp(page);
    await settingsOpen(page);
    for (const [word, id] of [['living background', 'set-ambient'], ['tab previews', 'set-tab-previews']]) {
      await page.getByTestId('settings-search').fill(word);
      await expect(page.getByTestId(id)).toBeVisible();
    }
  });
});
