import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, todayRows, visibleFrame, settled, MOD } from './fixtures';

const STORE = 'https://chromewebstore.google.com/detail/dark-pages/abcdefghijklmnopabcdefghijklmnop';

test.describe('page overlays leave without moving under Reduce Motion', () => {
  test('the Favorite popover only fades as it leaves', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openApp(page);
    await page.getByTestId('btn-new-tab').click();
    await page.getByTestId('start-add-shortcut').click();
    const pop = page.getByTestId('shortcut-editor');
    await expect(pop).toBeVisible();
    await page.waitForTimeout(300);
    // Read it in the same task as the click: the fade is over in 120ms.
    const seen = await pop.evaluate(async (e) => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(r));
      return { leaving: e.hasAttribute('data-leaving'), transform: getComputedStyle(e).transform };
    });
    expect(seen).toEqual({ leaving: true, transform: 'none' });
    await expect(pop).toHaveCount(0);
  });
});

test.describe('the store bar', () => {
  test('hides by fading out, then goes', async ({ page }) => {
    await openApp(page);
    await newTab(page, STORE);
    const bar = page.getByTestId('store-bar');
    await expect(bar).toBeVisible();
    await page.waitForTimeout(300);
    const leaving = await bar.evaluate(async (e) => {
      document.querySelector<HTMLElement>('[data-testid=store-bar-close]')!.click();
      await new Promise((r) => requestAnimationFrame(r));
      return e.hasAttribute('data-leaving');
    });
    expect(leaving).toBe(true);
    await expect(bar).toHaveCount(0);
  });
});

interface Seen {
  visible: string[];
  entering: string[];
  leaving: string[];
}

/** Writes down what the page slots say each time they change: the movements are too short to catch between two calls. */
async function watchSlots(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __seen: Seen[] };
    w.__seen = [];
    const card = document.querySelector('.stage > .card')!;
    const name = (el: Element) => el.getAttribute('data-testid')!.slice('slot-'.length);
    const list = (sel: string, say: (el: HTMLElement) => string) => [...card.querySelectorAll<HTMLElement>(sel)].map(say);
    new MutationObserver(() => {
      w.__seen.push({
        visible: list('.surface-slot[data-visible]', name),
        entering: list('.surface-slot[data-enter]', (el) => `${el.dataset.enter} ${getComputedStyle(el).animationName}`),
        leaving: list('.surface-slot[data-leaving]', (el) => {
          const cs = getComputedStyle(el);
          return `${name(el)} ${el.dataset.leaving} ${cs.visibility} ${cs.pointerEvents} inert=${el.hasAttribute('inert')}`;
        }),
      });
    }).observe(card, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-enter', 'data-leaving', 'data-visible'] });
  });
}
const seen = (page: Page) => page.evaluate(() => (window as unknown as { __seen: Seen[] }).__seen.splice(0));
const shownId = (page: Page) => page.locator('.surface-slot[data-visible]').getAttribute('data-testid').then((t) => t!.slice('slot-'.length));
const atRest = async (page: Page) => {
  await expect(page.locator('.surface-slot[data-leaving], .surface-slot[data-enter]')).toHaveCount(0);
  await expect(page.locator('.surface-slot[data-visible]')).toHaveCount(1);
};

/** Changes the app's passing state the way a page's events would, through the store module the dev server serves. */
async function setUi(page: Page, patch: Record<string, unknown>) {
  await page.evaluate(async (patch) => {
    const url = performance.getEntriesByType('resource').map((r) => r.name).find((n) => /\/store\.ts(\?|$)/.test(n))!;
    (await import(/* @vite-ignore */ url)).setUi(patch);
  }, patch);
}

async function twoTabs(page: Page) {
  await openApp(page);
  await newTab(page, 'a.com');
  await newTab(page, 'b.com');
  await atRest(page);
}

test.describe('switching tabs', () => {
  test('cross-fades: the page left is drawn underneath, takes nothing, and is gone after', async ({ page }) => {
    await twoTabs(page);
    const was = await shownId(page);
    await watchSlots(page);
    await todayRows(page).nth(1).click();
    const first = (await seen(page))[0];
    expect(first.visible).toHaveLength(1);
    expect(first.visible[0]).not.toBe(was);
    expect(first.entering).toEqual(['fade slot-in']);
    expect(first.leaving).toEqual([`${was} under visible none inert=true`]);
    await atRest(page);
    await expect(page.getByTestId(`slot-${was}`)).toBeHidden();
  });

  test('the keyboard is in the new page at once', async ({ page }) => {
    await twoTabs(page);
    await visibleFrame(page).locator('body').click();
    await page.keyboard.press(`${MOD}+2`);
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.surface-slot[data-visible]') !== null && document.activeElement?.tagName)).toBe('IFRAME');
  });

  test('three switches in a tenth of a second leave one page, and nothing stuck', async ({ page }) => {
    await twoTabs(page);
    await newTab(page, 'c.com');
    await watchSlots(page);
    await page.evaluate(async () => {
      for (const n of [1, 2, 0]) {
        document.querySelectorAll<HTMLElement>('[data-testid="today-list"] [data-testid^="row-"]')[n].click();
        await new Promise((r) => setTimeout(r, 30));
      }
    });
    const states = await seen(page);
    // Never more than the one page before underneath.
    expect(Math.max(...states.map((s) => s.leaving.length))).toBe(1);
    await atRest(page);
    await expect(page.getByTestId('url-pill')).toHaveText('c.com');
  });

  test('a closed tab that was making sound goes at once', async ({ page }) => {
    await twoTabs(page);
    const id = await shownId(page);
    await setUi(page, { playing: { [id]: true } });
    await watchSlots(page);
    await page.keyboard.press(`${MOD}+w`);
    await expect(page.getByTestId(`slot-${id}`)).toHaveCount(0);
    expect((await seen(page)).flatMap((x) => x.leaving)).toEqual([]);
  });

  test('an archived tab that was making sound goes at once too', async ({ page }) => {
    await twoTabs(page);
    const id = await shownId(page);
    await setUi(page, { playing: { [id]: true } });
    await watchSlots(page);
    // Stands in for the macOS row menu, where "Archive Tab" lives.
    await page.evaluate(() => Object.assign((window as unknown as { __kiteTest: { nativeMenu: object } }).__kiteTest.nativeMenu, { enabled: true, pick: 'Archive Tab' }));
    await page.locator('[data-testid="today-list"] .row[data-active]').click({ button: 'right' });
    await expect(page.getByTestId(`slot-${id}`)).toHaveCount(0);
    expect((await seen(page)).flatMap((x) => x.leaving)).toEqual([]);
  });

  test('the start page takes part, and so does a tab being closed', async ({ page }) => {
    await twoTabs(page);
    await watchSlots(page);
    await page.getByTestId('btn-new-tab').click();
    expect((await seen(page))[0].entering).toEqual(['fade slot-in']);
    await atRest(page);
    await seen(page);
    const start = await shownId(page);
    await page.keyboard.press(`${MOD}+w`);
    // The closed tab's page lies under the next one while that comes in, then it is gone for good.
    expect((await seen(page))[0].leaving).toEqual([`${start} under visible none inert=true`]);
    await atRest(page);
    await expect(page.getByTestId(`slot-${start}`)).toHaveCount(0);
  });
});

test.describe('Split View', () => {
  test('a new pane slides in from its side; a closed one slides out as the other takes the room', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await watchSlots(page);
    await page.keyboard.press(`${MOD}+Shift+Equal`);
    await page.getByTestId('cb-input').fill('b.com');
    await page.getByTestId('cb-input').press('Enter');
    await expect(page.locator('.surface-slot[data-visible]')).toHaveCount(2);
    expect((await seen(page)).find((s) => s.entering.length)!.entering).toEqual(['right pane-in']);
    await expect(page.locator('[data-enter]')).toHaveCount(0);
    const gone = (await page.locator('.surface-slot[data-visible]').last().getAttribute('data-testid'))!.slice('slot-'.length);
    await page.getByTestId('pane-handle-1').hover();
    await page.getByTestId('pane-close-1').click();
    const out = (await seen(page)).find((s) => s.leaving.length)!;
    expect(out.leaving).toEqual([`${gone} right visible none inert=true`]);
    expect(out.visible).toHaveLength(1);
    await atRest(page);
  });
});

test.describe('the find bar', () => {
  test('drops in typing at once, leaves upward taking nothing, and turns round if asked for again', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.keyboard.press(`${MOD}+f`);
    const bar = page.getByTestId('find-bar');
    await expect(page.getByTestId('find-input')).toBeFocused();
    await settled(page, 'find-bar');
    const read = () => bar.evaluate((el) => ({ leaving: el.hasAttribute('data-leaving'), inert: el.hasAttribute('inert'), to: getComputedStyle(el).transitionProperty }));
    expect(await read()).toMatchObject({ leaving: false, to: 'opacity, transform' });
    const gone = await page.evaluate(async () => {
      document.querySelector<HTMLElement>('[aria-label="Close find"]')!.click();
      await new Promise((r) => requestAnimationFrame(r));
      const el = document.querySelector('[data-testid=find-bar]')!;
      return [el.hasAttribute('data-leaving'), el.hasAttribute('inert'), getComputedStyle(el).pointerEvents];
    });
    expect(gone).toEqual([true, true, 'none']);
    await page.keyboard.press(`${MOD}+f`);
    await expect(page.getByTestId('find-input')).toBeFocused();
    expect(await read()).toMatchObject({ leaving: false, inert: false });
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
  });
});

test.describe('a page that did not load', () => {
  test('its drifting field rests when nobody is there, and carries on when they are', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await setUi(page, { loadError: { [await shownId(page)]: { code: -105, desc: 'ERR_NAME_NOT_RESOLVED', url: 'https://a.com/' } } });
    const field = page.getByTestId('load-error').locator('.contour-field');
    await expect(field).toHaveCSS('animation-play-state', 'running');
    // Installed only now (setUi needs the real clock): the next key starts the wait on this one.
    await page.clock.install();
    await page.keyboard.press('Shift');
    await page.clock.fastForward(21_000);
    await expect(field).toHaveCSS('animation-play-state', 'paused');
    await page.keyboard.press('Shift');
    await expect(field).toHaveCSS('animation-play-state', 'running');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(field).toHaveCSS('animation-play-state', 'paused');
  });

  test('its words come up one after another, and fade when the page is tried again', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    const id = await shownId(page);
    await setUi(page, { loadError: { [id]: { code: -105, desc: 'ERR_NAME_NOT_RESOLVED', url: 'https://a.com/' } } });
    const error = page.getByTestId('load-error');
    await expect(error).toBeVisible();
    const parts = await error.evaluate((el) => [...el.children].map((c) => `${getComputedStyle(c).animationName} ${parseFloat(getComputedStyle(c).animationDelay) * 1000}`));
    expect(parts).toEqual(['contour-drift 0', 'rise-in 32', 'rise-in 64', 'rise-in 96', 'rise-in 128']);
    // Trying again clears the failure (a real page says so as it starts loading).
    const leaving = await page.evaluate(async () => {
      const url = performance.getEntriesByType('resource').map((r) => r.name).find((n) => /\/store\.ts(\?|$)/.test(n))!;
      (await import(/* @vite-ignore */ url)).setUi({ loadError: {} });
      await new Promise((r) => requestAnimationFrame(r));
      const el = document.querySelector('[data-testid=load-error]');
      return [el?.hasAttribute('data-leaving'), el?.hasAttribute('inert')];
    });
    expect(leaving).toEqual([true, true]);
    await expect(error).toHaveCount(0);
  });
});

test.describe('what else moves over the page', () => {
  /** The properties running a CSS transition or animation on the element right after `act`, in the same frame. */
  const movingOn = (page: Page, selector: string) =>
    page.locator(selector).evaluate((el) => el.getAnimations().map((a) => (a instanceof CSSTransition ? a.transitionProperty : (a as CSSAnimation).animationName ?? 'script')).sort());

  test('the drop hint comes up, then glides between the parts of the page', async ({ page }) => {
    await twoTabs(page);
    await page.waitForTimeout(400); // the sidebar's rows are at rest
    const row = (await todayRows(page).nth(1).boundingBox())!;
    const card = (await page.getByTestId('page-card').boundingBox())!;
    await page.mouse.move(row.x + 40, row.y + row.height / 2);
    await page.mouse.down();
    await page.mouse.move(card.x + card.width * 0.2, card.y + card.height / 2, { steps: 10 });
    await settled(page, 'drop-hint');
    const glided = page.evaluate(
      () =>
        new Promise<string>((done) => {
          const look = () => {
            const a = document.querySelector('.drop-hint')?.getAnimations().find((x) => !(x instanceof CSSAnimation));
            if (a) return done(String((a.effect as KeyframeEffect).getKeyframes()[0].transform));
            requestAnimationFrame(look);
          };
          look();
        }),
    );
    await page.mouse.move(card.x + card.width * 0.8, card.y + card.height / 2, { steps: 2 });
    expect(await glided).toMatch(/^translate\(-\d/);
    await page.mouse.up();
  });

  test('a note rises in, its title already taking the keys', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Shift+o`);
    await expect(page.getByTestId('note-title')).toBeFocused();
    await page.keyboard.type('Now');
    await expect(page.getByTestId('note-title')).toHaveValue('Now');
    expect(await page.locator('.note-paper').evaluate((el) => getComputedStyle(el).animationName)).toBe('rise-in');
    expect(await page.locator('.note').evaluate((el) => getComputedStyle(el).animationName)).toBe('fade-in');
  });

  test('site info grows from its button', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://a.com');
    await page.getByTestId('url-security').click();
    const info = page.getByTestId('site-info');
    expect(await movingOn(page, '.site-info')).toEqual(['opacity', 'transform']);
    await settled(page, 'site-info');
    const [origin, button] = await Promise.all([info.evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).transformOrigin)), page.getByTestId('url-security').boundingBox()]);
    expect(Math.abs(origin - (button!.x + button!.width / 2))).toBeLessThan(2);
  });

  test('the update note leaves the way it came', async ({ page }) => {
    await openApp(page);
    await setUi(page, { update: { kind: 'ready', update: { version: '9.9.9' } } });
    await expect(page.getByTestId('update-banner')).toBeVisible();
    const leaving = await page.evaluate(async () => {
      document.querySelector<HTMLElement>('[data-testid=update-banner-dismiss]')!.click();
      await new Promise((r) => requestAnimationFrame(r));
      const el = document.querySelector('[data-testid=update-banner]');
      return [el?.hasAttribute('data-leaving'), el?.hasAttribute('inert')];
    });
    expect(leaving).toEqual([true, true]);
    await expect(page.getByTestId('update-banner')).toHaveCount(0);
  });
});

test.describe('Reduce Motion', () => {
  test('nothing travels: tabs, panes and the find bar change without moving', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await twoTabs(page);
    await page.evaluate(() => {
      const w = window as unknown as { __longest: number };
      w.__longest = 0;
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('[data-enter], [data-leaving]:not(.find-bar)')) w.__longest = Math.max(w.__longest, parseFloat(getComputedStyle(el).animationDuration) * 1000);
      }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-enter', 'data-leaving'] });
    });
    await todayRows(page).nth(1).click();
    await atRest(page);
    await page.keyboard.press(`${MOD}+Shift+Equal`);
    await page.getByTestId('cb-input').fill('c.com');
    await page.getByTestId('cb-input').press('Enter');
    await expect(page.locator('.surface-slot[data-visible]')).toHaveCount(2);
    expect(await page.evaluate(() => (window as unknown as { __longest: number }).__longest)).toBeLessThan(1);
    await page.keyboard.press(`${MOD}+f`);
    const bar = page.getByTestId('find-bar');
    await expect(page.getByTestId('find-input')).toBeFocused();
    expect(await bar.evaluate((el) => getComputedStyle(el).transitionProperty.includes('transform'))).toBe(false);
    const transform = await page.evaluate(async () => {
      document.querySelector<HTMLElement>('[aria-label="Close find"]')!.click();
      await new Promise((r) => requestAnimationFrame(r));
      return getComputedStyle(document.querySelector('[data-testid=find-bar]')!).transform;
    });
    expect(transform).toBe('none');
  });
});
