import type { Locator, Page } from '@playwright/test';
import { test, expect, openApp, newTab, todayRows, savedState, openCustomize, closeCustomize } from './fixtures';

/** The entrance is over. (The fixtures' `settled` would wait for the background's loops, which never end.) */
const atRest = async (page: Page) => {
  await expect(page.locator('.start[data-live]')).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect!.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
};
const todoInput = (page: Page) => page.locator('input[data-testid^="wg-todo-input-"]');

test.describe('New Tab opens a new-tab page', () => {
  test('clicking New Tab adds a tab showing the start page, ready to type', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.getByTestId('btn-new-tab').click();
    await expect(page.getByTestId('start-page')).toBeVisible();
    await expect(page.getByTestId('command-bar')).toHaveCount(0);
    await expect(page.getByTestId('start-input')).toBeFocused();
    // The empty tab has no row of its own: "New Tab" in the sidebar is the selected row while it is on screen.
    await expect(todayRows(page)).toHaveCount(1);
    await expect(page.getByTestId('btn-new-tab')).toHaveAttribute('data-active', 'true');
    // The address bar reads as empty, and clicking it goes to the big box.
    await expect(page.getByTestId('url-pill')).toHaveText('Search or enter address');
    await page.getByTestId('start-input').blur();
    await page.getByTestId('url-pill').click();
    await expect(page.getByTestId('start-input')).toBeFocused();
    // Clicking New Tab again on an empty new tab doesn't make another.
    await page.getByTestId('btn-new-tab').click();
    await expect(todayRows(page)).toHaveCount(1);
    const tabs = Object.values((await savedState(page)).items as Record<string, { kind: string; url: string }>).filter((i) => i.kind === 'tab');
    expect(tabs.filter((t) => t.url.startsWith('kite:'))).toHaveLength(1);
  });

  test('a new home page arrives in turn, takes typing from its first frame, and is at rest within its budget', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://github.com');
    // Freeze the entrance on the frame the page appears, to look at it and to type into it.
    await page.evaluate(() => new MutationObserver((_, watch) => {
      const start = document.querySelector('[data-testid="start-page"][data-entrance]');
      if (!start) return;
      watch.disconnect();
      start.getAnimations({ subtree: true }).forEach((a) => a.pause());
    }).observe(document.body, { subtree: true, childList: true }));
    await page.getByTestId('btn-new-tab').click();
    const start = page.getByTestId('start-page');
    await expect(start).toHaveAttribute('data-entrance', 'true');
    const arriving = await start.evaluate((el) => el.getAnimations({ subtree: true }).filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.effect!.getComputedTiming().iterations !== Infinity).map((a) => ({ name: a.animationName, end: Number(a.effect!.getComputedTiming().endTime) })));
    for (const name of ['rise-in', 'start-field', 'pop-in', 'fade-in']) expect(arriving.map((a) => a.name)).toContain(name);
    expect(Math.max(...arriving.map((a) => a.end))).toBeLessThanOrEqual(500);
    // The words rise one after another, and the heading still reads as one line.
    await expect(start.locator('.start-word')).toHaveCount(2);
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(/^Good (night|morning|afternoon|evening)$/);
    // Not one frame has played, and the field already takes the keys.
    await expect(page.getByTestId('start-input')).toBeFocused();
    await page.keyboard.type('kite');
    await expect(page.getByTestId('start-input')).toHaveValue(/^kite/);
    await page.getByTestId('start-input').fill('');
    await start.evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => a.play()));
    await atRest(page);
    expect(await start.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.effect!.getComputedTiming().iterations !== Infinity).length)).toBe(0);
    await expect(start.locator('.start-word')).toHaveCount(0);
    for (const part of ['.start-greet', '.start-box', '.start-tile', '.widget', '.start-foot']) {
      await expect(start.locator(part).first()).toHaveCSS('opacity', '1');
      await expect(start.locator(part).first()).toHaveCSS('transform', 'none');
    }
    // Focused and ready, with only the caret to show it (no ring at rest).
    const field = page.locator('.start-search');
    await expect(page.getByTestId('start-input')).toBeFocused();
    await expect(field).toHaveCSS('outline-style', 'none');
    await expect(page.getByTestId('start-input')).toHaveCSS('caret-color', await page.getByTestId('app').evaluate((el) => { const p = document.createElement('i'); p.style.color = 'var(--accent)'; el.append(p); const c = getComputedStyle(p).color; p.remove(); return c; }));
    // Reached with the keyboard, it has the real focus ring.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByTestId('start-input')).toBeFocused();
    await expect(field).toHaveCSS('outline-style', 'solid');
    await expect(field).toHaveCSS('outline-width', '2px');
    // No brand tile in the field any more, and the engine is a quiet pop-up button.
    await expect(field.locator('.kite-logo')).toHaveCount(0);
    await expect(page.getByTestId('home-engine')).toHaveClass(/select/);
  });

  test('what you type opens in that same tab; nothing about the new tab goes in history', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-new-tab').click();
    await page.getByTestId('start-input').fill('b.com');
    await page.getByTestId('start-input').press('Enter');
    await expect(page.getByTestId('start-page')).toHaveCount(0);
    await expect(todayRows(page)).toHaveCount(1);
    await expect(page.getByTestId('url-pill')).toHaveText('b.com');
    const s = await savedState(page);
    expect(s.history.some((h: { url: string }) => h.url.startsWith('kite:'))).toBe(false);
  });

  test('suggestions from history and most-visited tiles', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://github.com');
    await newTab(page, 'https://example.com');
    await page.getByTestId('btn-new-tab').click();
    // Frequently visited is on from the start; switched off in Customize, it goes.
    await expect(page.getByTestId('start-site')).toHaveCount(2);
    await openCustomize(page);
    await page.getByTestId('cz-frequent').click();
    await closeCustomize(page);
    await expect(page.getByTestId('start-site')).toHaveCount(0);
    await openCustomize(page);
    await page.getByTestId('cz-frequent').click();
    await closeCustomize(page);
    await expect(page.getByTestId('start-site')).toHaveCount(2);
    await page.getByTestId('start-input').fill('git');
    await expect(page.getByTestId('start-suggest').getByRole('option')).toHaveCount(1);
    await page.getByTestId('start-input').press('ArrowDown');
    await page.getByTestId('start-input').press('Enter');
    await expect(page.getByTestId('url-pill')).toHaveText('github.com');
    // A tile opens its site too.
    await page.getByTestId('btn-new-tab').click();
    // Tiles show a friendly name, not the bare address.
    await expect(page.getByTestId('start-site').filter({ hasText: 'GitHub' })).toBeVisible();
    await page.getByTestId('start-site').filter({ hasText: 'Example' }).click();
    await expect(page.getByTestId('url-pill')).toHaveText('example.com');
  });

  test('favorites get their own row and are not repeated below', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://github.com');
    await todayRows(page).first().click({ button: 'right' });
    await page.getByTestId('menu-favorite').click();
    await newTab(page, 'https://example.com');
    await page.getByTestId('btn-new-tab').click();
    await expect(page.getByTestId('start-favorite')).toHaveCount(1);
    await expect(page.getByTestId('start-favorite')).toContainText('GitHub');
    await expect(page.getByTestId('start-site').filter({ hasText: 'GitHub' })).toHaveCount(0);
    await page.getByTestId('start-favorite').click();
    await expect(page.getByTestId('url-pill')).toHaveText('github.com');
  });

  test('with nothing open, the start page box opens a new tab', async ({ page }) => {
    await openApp(page);
    await expect(page.getByTestId('empty-state')).toBeVisible();
    await page.getByTestId('start-input').fill('c.com');
    await page.getByTestId('start-input').press('Enter');
    await expect(todayRows(page)).toHaveCount(1);
    await expect(page.getByTestId('url-pill')).toHaveText('c.com');
  });

  test('the entrance does not play again on coming back to the tab, or when a widget changes', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-new-tab').click();
    const start = page.getByTestId('start-page');
    await atRest(page);
    await todoInput(page).fill('Fly the kite');
    await todoInput(page).press('Enter');
    await expect(start).not.toHaveAttribute('data-entrance', 'true');
    // Leave for another tab and come back through the sidebar: the page is drawn afresh, and simply there.
    await newTab(page, 'a.com');
    await expect(start).toHaveCount(0);
    await page.getByTestId('btn-new-tab').click();
    await expect(start).toBeVisible();
    await expect(start).not.toHaveAttribute('data-entrance', 'true');
    expect(await start.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation && a.effect!.getComputedTiming().iterations !== Infinity).length)).toBe(0);
  });

  test('the keyboard shortcut still opens the command bar', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('Meta+t');
    await expect(page.getByTestId('cb-input')).toBeVisible();
  });
});

/** The app as it starts, with something changed in what it saved. */
async function withState(page: Page, change: (state: any) => void) {
  await openApp(page);
  await newTab(page, 'https://github.com');
  const state = await savedState(page);
  change(state);
  await page.evaluate((s) => localStorage.setItem('kite-state', JSON.stringify(s)), state);
  await page.reload();
  await page.getByTestId('btn-new-tab').click();
  await atRest(page);
}

/**
 * The contrast of an element's text against what is painted behind the middle of it. With
 * `lit`, each light is first taken to the point of its loop nearest the text, all at once:
 * their loops differ in length, so sooner or later they are there together.
 */
async function contrastOn(page: Page, el: Locator, lit: boolean): Promise<number> {
  const ink = await el.evaluate((node: HTMLElement, lit) => {
    const r = node.getBoundingClientRect();
    for (const glow of document.querySelectorAll<HTMLElement>('.ambient-glow')) {
      glow.style.visibility = lit ? '' : 'hidden';
      const loop = glow.getAnimations()[0];
      loop.pause();
      const { duration, delay } = loop.effect!.getComputedTiming();
      let best = { at: 0, away: Infinity };
      for (let k = 0; k <= 40; k++) {
        const at = (Number(duration) * k) / 40 - Number(delay);
        loop.currentTime = at;
        const g = glow.getBoundingClientRect();
        const away = Math.hypot((r.x + r.width / 2 - g.x - g.width / 2) / g.width, (r.y + r.height / 2 - g.y - g.height / 2) / g.height);
        if (away < best.away) best = { at, away };
      }
      loop.currentTime = best.at;
    }
    const color = getComputedStyle(node).color;
    node.style.color = 'transparent';
    return color;
  }, lit);
  const shot = (await el.screenshot()).toString('base64');
  await el.evaluate((node: HTMLElement) => void (node.style.color = ''));
  return page.evaluate(async ([png, color]) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const c = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    c.drawImage(image, 0, 0);
    const at = 4 * (Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2));
    const behind = c.getImageData(0, 0, image.width, image.height).data;
    c.fillStyle = color;
    c.fillRect(0, 0, image.width, image.height);
    const over = c.getImageData(0, 0, image.width, image.height).data;
    const lum = (d: Uint8ClampedArray) => [0.2126, 0.7152, 0.0722].reduce((sum, k, n) => sum + k * (d[at + n] / 255 <= 0.03928 ? d[at + n] / 255 / 12.92 : ((d[at + n] / 255 + 0.055) / 1.055) ** 2.4), 0);
    const [a, b] = [lum(over), lum(behind)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  }, [shot, ink]);
}

test.describe('the living background', () => {
  test('three lights drift on their own loops and lean toward the pointer; frames stop being asked for once it rests', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-new-tab').click();
    await atRest(page);
    const glows = page.locator('.ambient-glow[data-ambient]');
    await expect(glows).toHaveCount(3);
    const loops = await glows.evaluateAll((els) => els.map((el) => Number(el.getAnimations()[0].effect!.getComputedTiming().duration) / 1000));
    expect(new Set(loops).size).toBe(3);
    for (const s of loops) expect(s).toBeGreaterThanOrEqual(30);
    expect(Math.max(...loops)).toBeLessThanOrEqual(70);
    // Soft gradients only: nothing is blurred.
    expect(await glows.evaluateAll((els) => els.map((el) => `${getComputedStyle(el).filter} ${getComputedStyle(el).backdropFilter}`))).toEqual(Array(3).fill('none none'));
    const lean = () => page.locator('.ambient-lean').first().evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41);
    const box = (await page.getByTestId('start-page').boundingBox())!;
    await page.mouse.move(box.x + box.width - 5, box.y + box.height / 2, { steps: 5 });
    await expect.poll(lean).toBeGreaterThan(6);
    expect(await lean()).toBeLessThanOrEqual(12);
    // At rest the page asks for no more frames.
    await page.waitForTimeout(2500);
    const asked = await page.evaluate(() => new Promise<number>((done) => {
      const real = window.requestAnimationFrame;
      let n = 0;
      window.requestAnimationFrame = (f) => (n++, real(f));
      setTimeout(() => ((window.requestAnimationFrame = real), done(n)), 500);
    }));
    expect(asked).toBe(0);
  });

  test('a tab that is not on screen draws none of it', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-new-tab').click();
    await expect(page.getByTestId('ambient')).toHaveCount(1);
    await newTab(page, 'a.com');
    await expect(page.locator('.surface-slot:not([data-visible]) [data-ambient]')).toHaveCount(0);
    await expect(page.getByTestId('ambient')).toHaveCount(0);
  });

  for (const [what, change] of [
    ['ambient motion switched off', (s: any) => (s.settings.ambientMotion = false)],
    ['Reduce Motion', (s: any) => (s.settings.reduceMotion = true)],
  ] as const) {
    test(`with ${what} it is not drawn: the still light and lines stay`, async ({ page }) => {
      await withState(page, change);
      await expect(page.getByTestId('ambient')).toHaveCount(0);
      await expect(page.locator('[data-ambient]')).toHaveCount(0);
      await expect(page.locator('.start-glow')).toHaveCount(1);
      await expect(page.locator('.start > .contour-field')).toHaveCount(1);
    });
  }

  test('a Space with a picture shows none of it', async ({ page }) => {
    await openApp(page);
    await openCustomize(page);
    await page.getByTestId('theme-tab-picture').click();
    await page.getByTestId('backdrop-aurora').click();
    await closeCustomize(page);
    await expect(page.getByTestId('start-bg')).toHaveCount(1);
    await expect(page.getByTestId('ambient')).toHaveCount(0);
  });

  for (const [what, theme] of [
    ['the Kite look at night', null],
    ['a light orange Space', { colors: ['#e8a15a', '#d2552b'], mode: 'light', intensity: 0.8, grain: 0 }],
    ['a dark green gradient', { colors: ['#1f6f5b', '#4fd1a5'], mode: 'dark', intensity: 1, grain: 0, gradient: { colors: ['#1f6f5b', '#24485f'], angle: 135 } }],
  ] as const) {
    test(`words keep their contrast with the lights at their brightest behind them: ${what}`, async ({ page }) => {
      await withState(page, (s) => {
        if (theme) s.spaces[0].theme = theme;
        s.home.showHints = true;
      });
      const words = page.locator('.start-greet, .start-date, .start-sec .section-label, .start-tile-name, .start-hint, .start-foot span, .widget-title, .start-card-meta');
      const count = await words.count();
      expect(count).toBeGreaterThan(8);
      for (let i = 0; i < count; i++) {
        const el = words.nth(i);
        await el.scrollIntoViewIfNeeded();
        const without = await contrastOn(page, el, false);
        const worst = await contrastOn(page, el, true);
        // AA. Where the page is under it before any light is drawn (the shortcut hints on a bright
        // gradient), the lights may take no more than a tenth of what there is.
        expect(worst, `${await el.evaluate((n) => n.className)} “${await el.textContent()}”: ${without} without the lights`).toBeGreaterThanOrEqual(without >= 4.5 ? 4.5 : without * 0.9);
      }
    });
  }
});

test.describe('home page movements', () => {
  test('only the digits that changed roll when the time changes', async ({ page }) => {
    await page.clock.install({ time: new Date(2026, 5, 1, 10, 8, 55) });
    await openApp(page);
    const time = page.getByTestId('wg-clock-time');
    await expect(time).toHaveText(/^10:08/);
    await expect(time.locator('[data-old]')).toHaveCount(0);
    await page.clock.fastForward(12_000);
    // The text is only ever the new time; the old digit is drawn beside it on its way out.
    await expect(time).toHaveText(/^10:09/);
    await expect(time.locator('.roll-in[data-old]')).toHaveCount(1);
    await expect(time.locator('.roll-in[data-old]')).toHaveAttribute('data-old', '8');
    await expect(time.locator('.roll-in[data-old]')).toHaveCSS('animation-name', 'roll-in');
    await expect(time).toHaveAccessibleName(/^10:09/);
  });

  test('ticking a to-do draws the tick and strikes it through; a new one arrives and a removed one fades', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-new-tab').click();
    await atRest(page);
    await todoInput(page).fill('Fly the kite');
    await todoInput(page).press('Enter');
    const item = page.getByTestId('wg-todo-item');
    const tick = item.locator('.wg-todo-check path');
    const line = () => item.locator('.wg-todo-word').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el, '::after').transform).a);
    await expect(tick).toHaveCSS('stroke-dashoffset', '1px');
    expect(await line()).toBe(0);
    await page.getByRole('checkbox', { name: 'Mark done' }).click();
    expect(await item.evaluate((el) => el.getAnimations({ subtree: true }).map((a) => (a as CSSTransition).transitionProperty))).toEqual(expect.arrayContaining(['stroke-dashoffset', 'transform']));
    await expect(tick).toHaveCSS('stroke-dashoffset', '0px');
    await expect.poll(line).toBe(1);
    await item.hover();
    await page.getByRole('button', { name: /Remove “Fly the kite”/ }).click();
    // Gone at once as far as the list goes; a copy that nothing can reach fades where it was.
    await expect(item).toHaveCount(0);
    await expect(page.locator('.wg-todo-list [data-ghost][inert][aria-hidden="true"]')).toHaveCount(1);
    await expect(page.locator('[data-ghost]')).toHaveCount(0);
  });
});
