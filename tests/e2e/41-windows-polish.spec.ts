import { test, expect, openApp, newTab, MOD } from './fixtures';

test.describe('toasts', () => {
  test('the stack settles when a toast goes: the one left slides to its place, it does not hop', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.evaluate(() => window.__kiteTest!.shortcut('copyUrl'));
    await page.keyboard.press(`${MOD}+w`);
    const toasts = page.getByTestId('toast');
    await expect(toasts).toHaveCount(2);
    // The arrival's own slide has finished before we look.
    await page.waitForFunction(() => !document.getAnimations().some((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => 'translate' in k)));
    // Watch every frame for a translate animation on the toast that stays.
    await page.evaluate(() => {
      const w = window as unknown as { __slid: boolean };
      w.__slid = false;
      const tick = () => {
        const el = document.querySelector('[data-testid="toast"]:not([data-leaving])');
        if (el?.getAnimations().some((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => 'translate' in k))) w.__slid = true;
        requestAnimationFrame(tick);
      };
      tick();
    });
    await toasts.last().getByLabel('Dismiss').click();
    await expect(toasts).toHaveCount(1);
    expect(await page.evaluate(() => (window as unknown as { __slid: boolean }).__slid)).toBe(true);
  });
});

test.describe('little window toast', () => {
  test('is centred on the window, not pushed over by a sidebar that is not there', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/story'));
    await expect(page.getByTestId('little-url')).toContainText('read.example');
    await page.evaluate(() => window.__kiteTest!.shortcut('copyUrl'));
    const toast = page.getByTestId('toast');
    await expect(toast).toBeVisible();
    await expect.poll(async () => {
      const b = (await toast.boundingBox())!;
      return Math.round(b.x + b.width / 2);
    }).toBe(450);
  });
});

test.describe('interface sounds', () => {
  test('the audio context is built while idle, before the first sound needs it', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __ctxMade: number; AudioContext: typeof AudioContext };
      w.__ctxMade = 0;
      const Real = w.AudioContext;
      w.AudioContext = class extends Real {
        constructor() {
          super();
          w.__ctxMade++;
        }
      };
    });
    await openApp(page);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __ctxMade: number }).__ctxMade), { timeout: 6000 }).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { __kiteSounds: string[] }).__kiteSounds)).toEqual([]);
  });
});

test.describe("Kite's own Reduce Motion reaches the other windows", () => {
  test('the floating video stops its animations and fades only', async ({ page }) => {
    await page.setViewportSize({ width: 470, height: 260 });
    await page.goto('/?platform=darwin&mode=pip');
    await expect(page.getByTestId('pip-frame')).toBeAttached();
    const send = (v: object) => page.evaluate((s) => window.__kiteTest!.pipFrameState({ mode: 'full', t: 10, d: 100, paused: false, title: 'A video', host: 'youtube.com', ...s }), v);
    await send({});
    await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-motion', 'full');
    await send({ reduceMotion: true, motionSpeed: 2 });
    await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-motion', 'reduced');
    await expect(page.getByTestId('pip-frame')).toHaveCSS('--speed', '0.5');
    await expect(page.locator('.pipd-center')).toHaveCSS('transition-property', /^opacity, background-color, color$/);
  });

  test('the little window carries the switch on its root', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('kite-state', JSON.stringify({ version: 1, settings: { reduceMotion: true } })));
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/story'));
    await expect(page.getByTestId('little')).toHaveAttribute('data-motion', 'reduced');
  });
});

test.describe('press feedback in the small windows', () => {
  test('the little window close button answers hover and press; the mini player buttons answer the press', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little');
    const close = page.getByLabel('Close');
    await expect(close).toBeVisible();
    const rest = await close.evaluate((el) => getComputedStyle(el).backgroundColor);
    await close.hover();
    await expect.poll(() => close.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(rest);
    const hover = await close.evaluate((el) => getComputedStyle(el).backgroundColor);
    await page.mouse.down();
    await expect.poll(() => close.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(hover);
    await page.mouse.up();

    await page.setViewportSize({ width: 470, height: 90 });
    await page.goto('/?platform=darwin&mode=pip');
    await page.evaluate(() => window.__kiteTest!.pipFrameState({ mode: 'mini', t: 10, d: 100, paused: false, title: 'A video', host: 'youtube.com' }));
    const play = page.getByTestId('pip-play');
    await play.hover();
    await page.mouse.down();
    await expect(play).toHaveCSS('transform', 'matrix(0.94, 0, 0, 0.94, 0, 0)');
    await page.mouse.up();
  });
});

test.describe('little window menu and search', () => {
  test('the blank window search is a combobox that names the highlighted row', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little');
    const input = page.getByTestId('little-input');
    await input.fill('exam');
    await expect(input).toHaveAttribute('role', 'combobox');
    await expect(input).toHaveAttribute('aria-controls', 'little-results');
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    const active = await input.getAttribute('aria-activedescendant');
    expect(active).toMatch(/^little-opt-\d+$/);
    await expect(page.locator(`#${active}`)).toHaveAttribute('aria-selected', 'true');
  });

  test('the menu highlights with its fill, leaves with a fade, and says Close Window / Esc', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/story'));
    await page.getByTestId('little-open-menu').click();
    const first = page.getByRole('menuitem').first();
    await expect(first).toBeFocused();
    await expect(first).toHaveCSS('outline-style', 'none');
    await expect(first).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.getByRole('menuitem').last()).toHaveText('Close WindowEsc');
    await page.keyboard.press('Escape');
    await expect(page.locator('.little-menu')).toHaveAttribute('data-leaving', 'true');
    await expect(page.locator('.little-menu')).toHaveCount(0);
  });
});

test.describe('floating video details', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 470, height: 260 });
    await page.goto('/?platform=darwin&mode=pip');
    await page.evaluate(() => window.__kiteTest!.pipFrameState({ mode: 'full', t: 252, d: 660, paused: false, title: 'A video', host: 'youtube.com' }));
  });

  test('the seek track thickens by scaling, never by animating its height', async ({ page }) => {
    await page.mouse.move(200, 120);
    const track = page.locator('.pipd-track').first();
    await expect(track).toHaveCSS('transition-property', 'transform');
    const rest = (await track.evaluate((el) => ({ h: el.clientHeight, t: getComputedStyle(el).transform })));
    await page.getByTestId('pip-seek').hover();
    await expect(track).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
    expect(await track.evaluate((el) => el.clientHeight)).toBe(rest.h);
    expect(rest.t).not.toBe('matrix(1, 0, 0, 1, 0, 0)');
  });

  test('type stays on the scale: 12px labels, 600 skip numerals, and the controls leave quicker than they arrive', async ({ page }) => {
    await expect(page.getByTestId('pip-host')).toHaveCSS('font-size', '12px');
    await expect(page.locator('.pipd-skip-n').first()).toHaveCSS('font-weight', '600');
    await expect(page.locator('.pipd-top')).toHaveCSS('transition-duration', /^0\.14s/);
  });
});
