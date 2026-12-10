import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, savedState, MOD } from './fixtures';

const hooks = <T>(page: Page, fn: string, arg?: unknown) => page.evaluate(([f, a]) => new Function('t', 'arg', `return ${f}`)((window as any).__kiteTest, a), [fn, arg] as const) as Promise<T>;

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const STORE = `https://chromewebstore.google.com/detail/dark-pages/${ID}`;
const base = { source: 'store', version: '2.1.0', description: 'Dark mode everywhere', manifestVersion: 3, access: ['Save its own settings'], sites: ['All websites'], limits: [], hasPopup: true, hasOptions: true };
const preview = { ...base, token: 'tok1', name: 'Dark Pages', access: ['Read and change everything on every website you visit', 'Save its own settings'], limits: ['Uses right-click menu items, which Kite can’t provide'] };
const installed = (id: string, name: string, over: Record<string, unknown> = {}) => ({ ...base, id, name, enabled: true, installedAt: Date.now(), ...over });

const openExtensions = async (page: Page) => {
  await page.keyboard.press(`${MOD}+t`);
  await page.getByTestId('cb-input').fill('Extensions');
  await page.getByTestId('cb-result-action').first().click();
  await expect(page.getByTestId('extensions')).toBeVisible();
};

test.describe('Add to Kite bar', () => {
  test('shows on a store detail page, and not on a lookalike or another store page', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://chromewebstore.google.com.evil.com/detail/dark-pages/' + ID);
    await expect(page.getByTestId('store-bar')).toHaveCount(0);
    await newTab(page, 'http://chromewebstore.google.com/detail/dark-pages/' + ID);
    await expect(page.getByTestId('store-bar')).toHaveCount(0);
    await newTab(page, 'https://chromewebstore.google.com/category/extensions');
    await expect(page.getByTestId('store-bar')).toHaveCount(0);
    await newTab(page, STORE);
    await expect(page.getByTestId('store-bar')).toContainText('Add this extension to Kite');
    await newTab(page, `https://chrome.google.com/webstore/detail/dark-pages/${ID}`);
    await expect(page.getByTestId('store-bar-add')).toBeVisible();
  });

  test('the bar floats over the corner of the page: the page does not move when it appears or goes', async ({ page }) => {
    await openApp(page);
    await newTab(page, STORE);
    const slot = page.locator('.surface-slot[data-visible]');
    const top = async () => (await slot.boundingBox())!.y;
    const before = await top();
    await expect(page.getByTestId('store-bar')).toBeVisible();
    expect(await top()).toBe(before);
    const bar = (await page.getByTestId('store-bar').boundingBox())!;
    const pg = (await slot.boundingBox())!;
    expect(bar.y).toBeGreaterThanOrEqual(pg.y);
    expect(bar.x + bar.width).toBeLessThanOrEqual(pg.x + pg.width);
    expect(bar.width).toBeLessThan(430);
    await page.getByTestId('store-bar-close').click();
    expect(await top()).toBe(before);
  });

  test('Add shows the same review, confirm installs, and the bar then says it is added', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', preview);
    await newTab(page, STORE);
    await page.getByTestId('store-bar-add').click();
    await expect(page.getByTestId('ext-review')).toContainText('Add “Dark Pages”?');
    await expect(page.getByTestId('ext-access')).toContainText('every website');
    await expect(page.getByTestId('ext-limits')).toContainText('right-click');
    await page.getByTestId('ext-cancel').click();
    await expect(page.getByTestId('ext-review')).toHaveCount(0);
    await page.getByTestId('store-bar-add').click();
    await page.getByTestId('ext-install').click();
    await expect(page.getByTestId('toast').last()).toContainText('“Dark Pages” installed');
    await expect(page.getByTestId('store-bar-added')).toBeVisible();
    await page.getByTestId('store-bar-open').click();
    await expect(page.getByTestId('ext-x-1')).toBeVisible();
  });

  test('a store error shows inline', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', 'The Chrome Web Store didn’t answer.');
    await newTab(page, STORE);
    await page.getByTestId('store-bar-add').click();
    await expect(page.getByTestId('store-bar').getByTestId('ext-error')).toContainText('didn’t answer');
  });
});

test.describe('Extensions page', () => {
  const seed = (page: Page) => hooks(page, 't.setExtensions(arg)', [
    installed('x-1', 'Dark Pages', { storeId: ID, updatedAt: Date.now() - 2 * 86_400_000 }),
    installed('x-2', 'Tidy Tabs', { source: 'folder', hasPopup: false, hasOptions: false, sites: ['example.com'], access: ['Read and change pages on 1 site'], description: '' }),
    installed('x-3', 'Page Notes', { source: 'store', pendingUpdate: { version: '3.0.0', access: ['Read your browsing history'], sites: ['notes.example.org'] } }),
  ]);

  test('cards show name, version, source, updated time; Details explains access', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page);
    await expect(page.getByTestId('ext-grid').locator('article')).toHaveCount(3);
    await expect(page.getByTestId('ext-x-1')).toContainText('Dark Pages 2.1.0');
    await expect(page.getByTestId('ext-x-1').getByTestId('ext-source')).toHaveText('Web Store');
    await expect(page.getByTestId('ext-x-2').getByTestId('ext-source')).toHaveText('Unpacked');
    await expect(page.getByTestId('ext-x-1').getByTestId('ext-updated')).toHaveText('Updated 2 days ago');
    await expect(page.getByTestId('ext-x-2').getByTestId('ext-options')).toHaveCount(0);
    await page.getByTestId('ext-x-1').getByTestId('ext-details').click();
    await expect(page.getByTestId('ext-details-view')).toContainText('Dark Pages');
    await expect(page.getByTestId('ext-access')).toContainText('Save its own settings');
    await expect(page.getByTestId('ext-store-page')).toBeVisible();
    await page.getByTestId('ext-details-back').click();
    await expect(page.getByTestId('ext-grid')).toBeVisible();
    await page.getByTestId('ext-x-2').getByTestId('ext-details').click();
    await expect(page.getByTestId('ext-store-page')).toHaveCount(0);
    await expect(page.getByTestId('ext-sites')).toContainText('example.com');
  });

  test('an update that asks for more waits for a yes: dismiss keeps it, allow applies it', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page);
    const card = page.getByTestId('ext-x-3');
    await expect(card.getByTestId('ext-update')).toContainText('Needs your OK');
    await expect(card.getByTestId('ext-update-asks')).toContainText('Read your browsing history');
    await expect(card.getByTestId('ext-update-asks')).toContainText('notes.example.org');
    await card.getByTestId('ext-update-dismiss').click();
    await expect(card.getByTestId('ext-update')).toHaveCount(0);
    await expect(card).toContainText('2.1.0');
    await hooks(page, 't.setExtensions(arg)', [installed('x-3', 'Page Notes', { pendingUpdate: { version: '3.0.0', access: ['Read your browsing history'], sites: [] } })]);
    await card.getByTestId('ext-update-allow').click();
    await expect(page.getByTestId('toast').last()).toContainText('updated to 3.0.0');
    await expect(card.getByTestId('ext-update')).toHaveCount(0);
    await expect(card.getByTestId('ext-name')).toContainText('3.0.0');
    await expect(card.getByTestId('ext-updated')).toContainText('just now');
  });

  test('check for updates tells what happened', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page);
    await page.getByTestId('ext-check-updates').click();
    await expect(page.getByTestId('toast').last()).toContainText('All up to date');
    await hooks(page, 't.extensionUpdate = arg', { updated: 2, waiting: 1, failed: 0 });
    await page.getByTestId('ext-check-updates').click();
    await expect(page.getByTestId('toast').last()).toContainText('Updated 2 · 1 waiting for your OK');
  });

  test('the empty page points to the Web Store', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await expect(page.getByTestId('ext-empty')).toContainText('Add to Kite');
    await page.getByTestId('ext-open-store').click();
    await expect(page.getByTestId('extensions')).toHaveCount(0);
    await expect(page.locator('.row[data-active]')).toContainText(/chromewebstore/i);
  });
});

test.describe('Extensions button', () => {
  test('hidden with nothing installed; the menu lists what is on, pins, and manages', async ({ page }) => {
    await openApp(page);
    await expect(page.getByTestId('btn-extensions')).toHaveCount(0);
    await hooks(page, 't.setExtensions(arg)', [
      installed('x-1', 'Dark Pages'),
      installed('x-2', 'Tidy Tabs', { hasPopup: false, hasOptions: true }),
      installed('x-3', 'Off One', { enabled: false }),
    ]);
    await page.getByTestId('btn-extensions').click();
    const menu = page.getByTestId('ext-menu');
    await expect(menu.locator('.ext-menu-name')).toHaveText(['Dark Pages', 'Tidy Tabs']);
    await menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-open').click();
    await expect(menu).toHaveCount(0);
    await page.getByTestId('btn-extensions').click();
    await menu.getByTestId('ext-menu-x-2').getByTestId('ext-menu-open').click();
    expect(await hooks<string[]>(page, 't.calls')).toEqual(expect.arrayContaining(['extPopup:x-1', 'extOpen:x-2:options']));
    expect(await hooks<string[]>(page, 't.calls')).not.toContain('extOpen:x-1:popup');

    await page.getByTestId('btn-extensions').click();
    await menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin').click();
    await expect(menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    expect((await savedState(page)).settings.pinnedExtensions).toEqual(['x-1']);
    await page.getByTestId('ext-pinned-x-1').click();
    expect((await hooks<string[]>(page, 't.calls')).filter((c) => c === 'extPopup:x-1')).toHaveLength(2);
    // The second bubble opened under the pinned icon itself.
    const icon = (await page.getByTestId('ext-pinned-x-1').boundingBox())!;
    const anchors = await hooks<{ x: number; y: number; w: number; h: number }[]>(page, 't.popupAnchors');
    expect(anchors[1].x).toBeCloseTo(icon.x, 0);
    expect(anchors[1].y).toBeCloseTo(icon.y, 0);
    expect(anchors[1].w).toBeCloseTo(icon.width, 0);
    expect(anchors[1].h).toBeCloseTo(icon.height, 0);

    await page.getByTestId('btn-extensions').click();
    await menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin').click();
    await expect(page.getByTestId('ext-pinned-x-1')).toHaveCount(0);
    await menu.getByTestId('ext-menu-manage').click();
    await expect(page.getByTestId('extensions')).toBeVisible();
  });

  test('the puzzle and pinned icons sit in the top toolbar before Back; the menu opens downward inside the window', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages')]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin').click();
    await page.keyboard.press('Escape');
    const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
    const [toggle, pinned, puzzle, back] = [await box('btn-toggle-sidebar'), await box('ext-pinned-x-1'), await box('btn-extensions'), await box('btn-back')];
    expect(await page.locator('.sb-footer [data-testid="btn-extensions"]').count()).toBe(0);
    expect(toggle.x).toBeLessThan(pinned.x);
    expect(pinned.x).toBeLessThan(puzzle.x);
    expect(puzzle.x + puzzle.width).toBeLessThanOrEqual(back.x);
    await page.getByTestId('btn-extensions').click();
    const menu = (await page.getByTestId('ext-menu').boundingBox())!;
    expect(menu.y).toBeGreaterThanOrEqual(puzzle.y + puzzle.height);
    expect(menu.y + menu.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  });

  test('the site popover lists the extensions that are on, and clicking one opens its popup', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://a.example/');
    await expect(page.getByTestId('site-info-extensions')).toHaveCount(0);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages'), installed('x-2', 'Off One', { enabled: false })]);
    await page.getByTestId('url-security').click();
    const section = page.getByTestId('site-info-extensions');
    await expect(section.getByRole('button')).toHaveCount(1);
    await section.getByTestId('site-ext-x-1').click();
    expect(await hooks<string[]>(page, 't.calls')).toContain('extPopup:x-1');
    await expect(page.getByTestId('site-info')).toHaveCount(0);
  });

  test('a pin for an extension that was removed is forgotten', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages'), installed('x-2', 'Tidy Tabs')]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-2').getByTestId('ext-menu-pin').click();
    await page.keyboard.press('Escape');
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages')]);
    await expect(page.getByTestId('ext-pinned-x-2')).toHaveCount(0);
    expect((await savedState(page)).settings.pinnedExtensions).toEqual([]);
  });
});

const works = { level: 'works', reason: 'Everything it needs is available in Kite' };
const partial = { level: 'partial', reason: 'Works, but without right-click menu items' };
const wont = { level: 'wont-work', reason: 'Blocks nothing in Kite — Kite’s Shields already block ads' };

test.describe('Verdict', () => {
  test('a card shows a chip only when the extension is not fully working, with the reason on hover and in Details', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await hooks(page, 't.setExtensions(arg)', [
      installed('x-1', 'Fine One', { verdict: works }),
      installed('x-2', 'Half One', { verdict: partial }),
      installed('x-3', 'Blocker', { verdict: wont }),
    ]);
    const chip = (id: string) => page.getByTestId(`ext-${id}`).getByTestId('ext-verdict');
    await expect(chip('x-1')).toHaveCount(0);
    await expect(chip('x-2')).toHaveText('Partly works');
    await expect(chip('x-3')).toHaveText('Won’t work in Kite');
    await expect(chip('x-3')).toHaveAttribute('title', /Shields already block ads/);
    // Not only on hover: the reason is the chip's accessible name too.
    await expect(chip('x-3')).toHaveAttribute('aria-label', /Won’t work in Kite: .*Shields already block ads/);
    await page.getByTestId('ext-x-3').getByTestId('ext-details').click();
    await expect(page.getByTestId('ext-verdict-callout')).toContainText('Shields already block ads');
  });

  test('the review leads with the verdict; for one that won’t work the button is a quiet “Add anyway”', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', { ...preview, verdict: wont });
    await newTab(page, STORE);
    await page.getByTestId('store-bar-add').click();
    await expect(page.getByTestId('ext-verdict-callout')).toContainText('Won’t work in Kite');
    await expect(page.getByTestId('ext-verdict-callout')).toContainText('Blocks nothing in Kite');
    await expect(page.getByTestId('ext-install')).toHaveText('Add anyway');
    await expect(page.getByTestId('ext-install')).not.toHaveClass(/primary/);
    await expect(page.getByTestId('ext-cancel')).toHaveClass(/primary/);
    await page.getByTestId('ext-install').click();
    await expect(page.getByTestId('toast').last()).toContainText('“Dark Pages” installed');
  });

  test('for one that won’t work, Cancel is the default: rightmost, focused, and what Enter presses', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', { ...preview, verdict: wont });
    await newTab(page, STORE);
    await page.getByTestId('store-bar-add').click();
    await expect(page.getByTestId('ext-cancel')).toBeFocused();
    const [add, cancel] = await Promise.all([page.getByTestId('ext-install').boundingBox(), page.getByTestId('ext-cancel').boundingBox()]);
    expect(cancel!.x).toBeGreaterThan(add!.x);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('ext-review')).toHaveCount(0);
    await expect(page.getByTestId('toast').filter({ hasText: 'installed' })).toHaveCount(0);
  });

  test('one that works keeps the primary “Add extension”', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', { ...preview, verdict: works });
    await newTab(page, STORE);
    await page.getByTestId('store-bar-add').click();
    await expect(page.getByTestId('ext-install')).toHaveText('Add extension');
    await expect(page.getByTestId('ext-install')).toHaveClass(/primary/);
    // A working extension says nothing about the verdict.
    await expect(page.getByTestId('ext-verdict-callout')).toHaveCount(0);
  });

  test('the dialog says what it reaches in one line, keeps the list under Details; Esc cancels, Enter adds', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', { ...preview, verdict: partial });
    await newTab(page, STORE);
    await page.getByTestId('store-bar-add').click();
    await expect(page.getByTestId('ext-summary')).toHaveText('Read and change pages on all websites');
    await expect(page.getByTestId('ext-verdict-callout')).toContainText('Partly works');
    await expect(page.getByTestId('ext-dialog-details')).not.toHaveAttribute('open', '');
    await expect(page.getByTestId('ext-install')).toBeFocused();
    await page.getByTestId('ext-dialog-details').locator('summary').click();
    await expect(page.getByTestId('ext-access')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ext-review')).toHaveCount(0);
    await page.getByTestId('store-bar-add').click();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('toast').last()).toContainText('“Dark Pages” installed');
    await expect(page.getByTestId('store-bar-added')).toBeVisible();
  });

  test('a new card is highlighted for a moment', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages')]);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages'), installed('x-2', 'Tidy Tabs')]);
    await expect(page.getByTestId('ext-x-2')).toHaveAttribute('data-fresh', 'true');
    await expect(page.getByTestId('ext-x-1')).not.toHaveAttribute('data-fresh', 'true');
  });

  test('a failed lookup offers Try again, which asks again', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', 'The Chrome Web Store didn’t answer.');
    await newTab(page, STORE);
    await page.getByTestId('store-bar-add').click();
    await expect(page.getByTestId('ext-error')).toContainText('didn’t answer');
    await hooks(page, 't.extensionPreview = arg', preview);
    await page.getByTestId('ext-retry').click();
    await expect(page.getByTestId('ext-review')).toBeVisible();
  });
});

test.describe('Extension pages open as tabs', () => {
  const urls = { popup: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html', options: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/options.html' };
  const seedRunning = async (page: Page) => {
    await hooks(page, 't.extensionPages = arg', { 'x-1': urls });
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages')]);
  };

  const anchorsOf = (page: Page) => hooks<{ x: number; y: number; w: number; h: number }[]>(page, 't.popupAnchors');
  const near = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; width: number; height: number }) => {
    expect(a.x).toBeCloseTo(b.x, 0);
    expect(a.y).toBeCloseTo(b.y, 0);
    expect(a.w).toBeCloseTo(b.width, 0);
    expect(a.h).toBeCloseTo(b.height, 0);
  };

  test('the menu opens the popup as a bubble under the puzzle button and opens no tab; the menu closes first', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://a.example/');
    await seedRunning(page);
    const titles = () => page.getByTestId('today-list').locator('[data-testid^="row-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-title')));
    const before = await titles();
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-open').click();
    await expect(page.getByTestId('ext-menu')).toHaveCount(0);
    expect(await hooks<string[]>(page, 't.calls')).toContain('extPopup:x-1');
    near((await anchorsOf(page))[0], (await page.getByTestId('btn-extensions').boundingBox())!);
    expect(await titles()).toEqual(before);
    expect(await hooks<string[]>(page, 't.calls')).not.toContain('extOpen:x-1:popup');
  });

  test('Open on the card and on the Details page open the bubble under that button', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seedRunning(page);
    const open = page.getByTestId('ext-x-1').getByTestId('ext-open');
    await expect(open).toHaveText('Open');
    await open.click();
    near((await anchorsOf(page))[0], (await open.boundingBox())!);
    await page.getByTestId('ext-x-1').getByTestId('ext-details').click();
    const details = page.getByTestId('ext-details-open');
    await expect(details).toHaveText('Open');
    await details.click();
    near((await anchorsOf(page))[1], (await details.boundingBox())!);
    expect((await hooks<string[]>(page, 't.calls')).filter((c) => c === 'extPopup:x-1')).toHaveLength(2);
    await expect(page.locator('.row[data-title="Dark Pages"]')).toHaveCount(0);
  });

  test('Options from the card opens the options page as its own tab', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seedRunning(page);
    await page.getByTestId('ext-x-1').getByTestId('ext-options').click();
    await expect(page.getByTestId('extensions')).toHaveCount(0);
    await expect(page.locator('.row[data-active]')).toHaveAttribute('data-title', 'Dark Pages');
    expect(JSON.stringify(await savedState(page))).toContain('chrome-extension://abcdefghijklmnopabcdefghijklmnop/options.html');
  });

  test('the options page keeps the full width; the address reads as the extension', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://a.example/');
    await seedRunning(page);
    // Its options page is a normal tab: the whole card.
    await openOptions(page);
    await expect(page.getByTestId('url-pill')).toContainText('Dark Pages');
    await expect(page.getByTestId('url-pill')).not.toContainText('abcdefghijklmnop');
    const slot = (await page.locator('.surface-slot[data-visible]').boundingBox())!;
    const full = (await page.locator('.surface-slot[data-visible] .surface').boundingBox())!;
    expect(Math.round(full.width)).toBe(Math.round(slot.width));
  });
  const openOptions = async (page: Page) => {
    await openExtensions(page);
    await page.getByTestId('ext-x-1').getByTestId('ext-options').click();
    await expect(page.locator('.row[data-active]')).toHaveAttribute('data-title', 'Dark Pages');
  };
  // A popup tab as an older version saved it: next to the options tab, optionally the selected one.
  const restartWithOldPopup = async (page: Page, selected: boolean) => {
    const st = await savedState(page);
    const o = Object.values<any>(st.items).find((it) => String(it.url).includes('options.html'));
    st.items['old-popup'] = { ...o, id: 'old-popup', title: 'Dark Pages', url: urls.popup, extension: { ...o.extension, popup: true } };
    for (const sp of st.spaces) if (sp.today.includes(o.id)) sp.today.splice(sp.today.indexOf(o.id) + 1, 0, 'old-popup');
    if (selected) st.activeBySpace[st.activeSpaceId] = 'old-popup';
    await page.addInitScript((v) => localStorage.setItem('kite-state', JSON.stringify(v)), st);
    await page.reload();
    await expect(page.getByTestId('sidebar')).toBeVisible();
  };
  const slotPage = (page: Page) => page.locator('.surface-slot[data-visible] .surface');

  test('turned off: the tab says so with Turn on, which brings its page back; the address still names the extension', async ({ page }) => {
    await openApp(page);
    await seedRunning(page);
    await openOptions(page);
    await expect(slotPage(page)).toBeVisible();
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages', { enabled: false })]);
    await expect(page.getByTestId('ext-notice-title')).toHaveText('Dark Pages is turned off');
    await expect(slotPage(page)).toHaveCount(0);
    await expect(page.getByTestId('url-pill')).toContainText('Dark Pages');
    await expect(page.getByTestId('url-pill')).not.toContainText('abcdefghijklmnop');
    await page.getByTestId('ext-notice-on').click();
    await expect(page.getByTestId('ext-notice')).toHaveCount(0);
    await expect(slotPage(page)).toBeVisible();
    // It is the same tab, still on its options page.
    expect(JSON.stringify(await savedState(page))).toContain('chrome-extension://abcdefghijklmnopabcdefghijklmnop/options.html');
  });

  test('failed to start: the tab offers Manage extensions as well as Close tab', async ({ page }) => {
    await openApp(page);
    await seedRunning(page);
    await openOptions(page);
    await hooks(page, 't.extensionPages = arg', {});
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages', { error: 'Manifest is broken' })]);
    await expect(page.getByTestId('ext-notice')).toHaveAttribute('data-state', 'failed');
    await page.getByTestId('ext-notice-manage').click();
    await expect(page.getByTestId('extensions')).toBeVisible();
  });

  test('turned off: Close tab closes it', async ({ page }) => {
    await openApp(page);
    await seedRunning(page);
    await openOptions(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages', { enabled: false })]);
    await page.getByTestId('ext-notice-close').click();
    await expect(page.getByTestId('ext-notice')).toHaveCount(0);
    await expect(page.locator('.row[data-title="Dark Pages"]')).toHaveCount(0);
  });

  test('removed: the tab says so, offers Close tab and the Web Store when its listing is known', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPages = arg', { 'x-1': urls });
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages', { storeId: ID })]);
    await openExtensions(page);
    await page.getByTestId('ext-x-1').getByTestId('ext-options').click();
    await hooks(page, 't.setExtensions(arg)', []);
    await expect(page.getByTestId('ext-notice-title')).toHaveText('Dark Pages was removed');
    await expect(page.getByTestId('ext-notice-on')).toHaveCount(0);
    await expect(page.getByTestId('ext-notice-store')).toHaveText('Find it in the Chrome Web Store');
    await expect(page.getByTestId('url-pill')).toContainText('Dark Pages');
    await page.getByTestId('ext-notice-close').click();
    await expect(page.getByTestId('ext-notice')).toHaveCount(0);
  });

  test('removed without a Web Store listing: no store link', async ({ page }) => {
    await openApp(page);
    await seedRunning(page);
    await openOptions(page);
    await hooks(page, 't.setExtensions(arg)', []);
    await expect(page.getByTestId('ext-notice-title')).toHaveText('Dark Pages was removed');
    await expect(page.getByTestId('ext-notice-store')).toHaveCount(0);
  });

  test('after a restart a popup tab is gone and an options tab stays; nothing else changes, and no undo is offered', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://a.example/');
    await seedRunning(page);
    await openOptions(page);
    await newTab(page, 'https://b.example/');
    const before = await page.locator('.row[data-active]').getAttribute('data-title');
    await restartWithOldPopup(page, false);
    const titles = () => page.getByTestId('today-list').locator('[data-testid^="row-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-title')));
    await seedRunning(page);
    await expect.poll(async () => (await titles()).filter((t) => t === 'Dark Pages').length).toBe(1);
    await expect(page.locator('.row[data-active]')).toHaveAttribute('data-title', before!);
    await expect(page.getByTestId('toast')).toHaveCount(0);
    const saved = JSON.stringify(await savedState(page));
    expect(saved).toContain('options.html');
    expect(saved).not.toContain('popup.html');
  });

  test('after a restart the popup tab that was selected is closed and its neighbour is selected', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://a.example/');
    await seedRunning(page);
    await openOptions(page);
    await restartWithOldPopup(page, true);
    await seedRunning(page);
    await expect(page.locator('.row[data-active]')).toBeVisible();
    await expect.poll(async () => page.locator('.row[data-title="Dark Pages"]').count()).toBe(1);
    await expect(page.getByTestId('toast')).toHaveCount(0);
    expect(JSON.stringify(await savedState(page))).not.toContain('popup.html');
  });
});
