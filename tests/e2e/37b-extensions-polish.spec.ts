import type { Page } from '@playwright/test';
import { test, expect, openApp, MOD, settled } from './fixtures';
import { movedOn, watchMoves } from './overlayMoves';

const hooks = <T,>(page: Page, fn: string, arg?: unknown) => page.evaluate(([f, a]) => new Function('t', 'arg', `return ${f}`)((window as any).__kiteTest, a), [fn, arg] as const) as Promise<T>;

const base = { source: 'store', version: '2.1.0', description: 'Dark mode everywhere', manifestVersion: 3, access: ['Save its own settings'], sites: ['All websites'], hasPopup: true, hasOptions: true };
const installed = (id: string, name: string, over: Record<string, unknown> = {}) => ({ ...base, id, name, enabled: true, installedAt: Date.now(), ...over });

const openExtensions = async (page: Page) => {
  await page.keyboard.press(`${MOD}+t`);
  await page.getByTestId('cb-input').fill('Extensions');
  await page.getByTestId('cb-result-action').first().click();
  await expect(page.getByTestId('extensions')).toBeVisible();
};

const seed = (page: Page, list: unknown[]) => hooks(page, 't.setExtensions(arg)', list);

test.describe('Extensions page: errors', () => {
  const REASON = 'Manifest file is missing or unreadable: /Users/someone/Library/Application Support/Kite/Extensions/abc/manifest.json';

  test('a start error is one calm line on the card, and its reason is in Details', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page, [installed('x-1', 'Broken One', { error: REASON })]);
    const card = page.getByTestId('ext-x-1');
    await expect(card.getByTestId('ext-problem')).toHaveText('Couldn’t start. Details has the reason.');
    await expect(card).not.toContainText('/Users/someone');
    await card.getByTestId('ext-details').click();
    await expect(page.getByTestId('ext-details-error')).toContainText(REASON);
  });
});

test.describe('Extensions page: a bad link', () => {
  test('its error sits under the field, not at the top, and typing clears it', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', 'That isn’t a Chrome Web Store link.');
    await openExtensions(page);
    await seed(page, [installed('x-1', 'Dark Pages')]);
    await page.getByTestId('ext-store-input').fill('nonsense');
    await page.getByTestId('ext-store-add').click();
    const err = page.getByTestId('ext-store-error');
    await expect(err).toContainText('isn’t a Chrome Web Store link');
    await expect(page.getByTestId('ext-error')).toHaveCount(0);
    await expect(page.getByTestId('ext-store-input')).toHaveAttribute('aria-invalid', 'true');
    const [field, text] = await Promise.all([page.getByTestId('ext-store-input').boundingBox(), err.boundingBox()]);
    expect(text!.y).toBeGreaterThan(field!.y);
    await page.getByTestId('ext-store-input').fill('nonsense2');
    await expect(err).toHaveCount(0);
  });

  test('a failed file pick keeps its error at the top, with Try again', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', 'That folder has no manifest.');
    await openExtensions(page);
    await seed(page, [installed('x-1', 'Dark Pages')]);
    await page.getByTestId('ext-add-folder').click();
    await expect(page.getByTestId('ext-error')).toContainText('no manifest');
    await expect(page.getByTestId('ext-store-error')).toHaveCount(0);
  });
});

const actionState = (extensionId: string, over: Record<string, unknown> = {}) => ({ extensionId, tabId: 1, title: '', badgeText: '', badgeColor: '#5f6368', hasAction: true, popup: false, sidePanel: null, ...over });

test.describe('the puzzle menu', () => {
  test('the arrow keys move through it, Home and End jump, and Tab leaves it closed', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages'), installed('x-2', 'Tidy Tabs')]);
    await page.getByTestId('btn-extensions').click();
    const menu = page.getByTestId('ext-menu');
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') + '|' + document.activeElement?.closest('[data-testid^="ext-menu-x"]')?.getAttribute('data-testid'));
    await expect(menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-open')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    expect(await focused()).toBe('ext-menu-pin|ext-menu-x-1');
    await page.keyboard.press('ArrowDown');
    expect(await focused()).toBe('ext-menu-open|ext-menu-x-2');
    await page.keyboard.press('End');
    await expect(menu.getByTestId('ext-menu-manage')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-open')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(menu.getByTestId('ext-menu-manage')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(menu.getByTestId('ext-menu-x-1').getByTestId('ext-menu-open')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(menu).toHaveCount(0);
  });
});

test.describe('extension badges', () => {
  test('the badge text is black on a light colour and white on a dark one', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Tidy Tabs')]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin').click();
    await page.keyboard.press('Escape');
    await hooks(page, 't.setExtensionActions(arg)', [actionState('x-1', { badgeText: 'ON', badgeColor: '#fbbc04' })]);
    await expect(page.getByTestId('ext-badge-x-1')).toHaveCSS('color', 'rgb(0, 0, 0)');
    await hooks(page, 't.setExtensionActions(arg)', [actionState('x-1', { badgeText: 'ON', badgeColor: '#1a237e' })]);
    await expect(page.getByTestId('ext-badge-x-1')).toHaveCSS('color', 'rgb(255, 255, 255)');
  });
});

test.describe('extension cards', () => {
  test('the source and update time sit under the name on one line', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page, [installed('x-1', 'Dark Pages', { updatedAt: Date.now() - 86_400_000 })]);
    const meta = page.getByTestId('ext-x-1').locator('.ext-card-meta');
    await expect(meta).toContainText('Updated');
    const [m, name] = await Promise.all([meta.boundingBox(), page.getByTestId('ext-x-1').getByTestId('ext-name').boundingBox()]);
    expect(m!.height).toBeLessThan(20);
    expect(m!.y).toBeGreaterThan(name!.y);
    await expect(page.getByTestId('ext-x-1').locator('.ext-card-foot .ext-card-meta')).toHaveCount(0);
  });
});

test.describe('extension cards keep the accent for its jobs', () => {
  test('the letter tile, the update strip and a pending card carry no accent colour', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page, [installed('x-1', 'Page Notes', { pendingUpdate: { version: '3.0.0', access: ['Read your browsing history'], sites: [] } })]);
    const accent = await page.evaluate(() => {
      const probe = document.createElement('i');
      probe.style.color = 'var(--accent)';
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    const card = page.getByTestId('ext-x-1');
    const css = (sel: string, prop: string) => card.locator(sel).first().evaluate((e, p) => (getComputedStyle(e) as any)[p] as string, prop);
    expect(await css('.ext-icon', 'color')).not.toBe(accent);
    expect(await css('.ext-update-title', 'color')).not.toBe(accent);
    expect(await css('.ext-update', 'backgroundColor')).not.toContain(accent.replace('rgb(', '').replace(')', ''));
    expect(await card.evaluate((e) => getComputedStyle(e).boxShadow)).not.toContain(accent);
  });
});

test.describe('extension side panel', () => {
  test('in a narrow window the page keeps more than half of the stage', async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 });
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Notes Panel')]);
    await hooks(page, 't.setExtensionActions(arg)', [actionState('x-1', { sidePanel: 'chrome-extension://aaa/panel.html' })]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-side-panel').click();
    const panel = (await page.getByTestId('ext-side-panel').boundingBox())!;
    const card = (await page.getByTestId('page-card').boundingBox())!;
    expect(panel.width).toBeLessThan(card.width);
    expect(card.width).toBeGreaterThan(250);
  });

  test('Escape from its header closes it, with an exit first', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Notes Panel')]);
    await hooks(page, 't.setExtensionActions(arg)', [actionState('x-1', { sidePanel: 'chrome-extension://aaa/panel.html' })]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-side-panel').click();
    const panel = page.getByTestId('ext-side-panel');
    await expect(page.getByTestId('ext-side-panel-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveAttribute('data-leaving', 'true');
    await expect(panel).toHaveCount(0);
  });
});

test.describe('keyboard focus keeps its place', () => {
  test('Remove: Keep takes focus when asked, and the trash button gets it back', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page, [installed('x-1', 'Dark Pages')]);
    await page.getByTestId('ext-x-1').getByTestId('ext-remove').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('ext-x-1').getByRole('button', { name: 'Keep' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('ext-x-1').getByTestId('ext-remove')).toBeFocused();
  });

  test('Details focuses Back, and Back returns to that card’s Details button', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page, [installed('x-1', 'Dark Pages'), installed('x-2', 'Tidy Tabs')]);
    await page.getByTestId('ext-x-2').getByTestId('ext-details').click();
    await expect(page.getByTestId('ext-details-back')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('ext-x-2').getByTestId('ext-details')).toBeFocused();
  });

  test('Manage extensions: closing the page returns to the puzzle', async ({ page }) => {
    await openApp(page);
    await seed(page, [installed('x-1', 'Dark Pages')]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-manage').click();
    await expect(page.getByTestId('extensions')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('extensions')).toHaveCount(0);
    await expect(page.getByTestId('btn-extensions')).toBeFocused();
  });

  test('the side panel: closing it returns to the puzzle', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Notes Panel')]);
    await hooks(page, 't.setExtensionActions(arg)', [actionState('x-1', { sidePanel: 'chrome-extension://aaa/panel.html' })]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-side-panel').click();
    await expect(page.getByTestId('ext-side-panel-close')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('ext-side-panel')).toHaveCount(0);
    await expect(page.getByTestId('btn-extensions')).toBeFocused();
  });

  test('the review from the store bar: cancelling and installing leave focus in the bar', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.extensionPreview = arg', { ...base, token: 'tok1', name: 'Dark Pages', access: [] });
    await page.keyboard.press(`${MOD}+t`);
    await page.getByTestId('cb-input').fill('https://chromewebstore.google.com/detail/dark-pages/abcdefghijklmnopabcdefghijklmnop');
    await page.getByTestId('cb-input').press('Enter');
    await page.getByTestId('store-bar-add').click();
    await page.getByTestId('ext-cancel').click();
    await expect(page.getByTestId('store-bar-add')).toBeFocused();
    await page.getByTestId('store-bar-add').click();
    await page.getByTestId('ext-install').click();
    await expect(page.getByTestId('store-bar-open')).toBeFocused();
  });
});

test.describe('Extensions page: Escape steps back one level', () => {
  test('Escape leaves Details, cancels a Remove question, and empties a typed link, each without closing the sheet', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page, [installed('x-1', 'Dark Pages')]);
    const card = page.getByTestId('ext-x-1');
    await card.getByTestId('ext-details').click();
    await expect(page.getByTestId('ext-details-view')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ext-details-view')).toHaveCount(0);
    await expect(page.getByTestId('extensions')).toBeVisible();

    await card.getByTestId('ext-remove').click();
    await expect(card.getByTestId('ext-remove-confirm')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card.getByTestId('ext-remove-confirm')).toHaveCount(0);
    await expect(page.getByTestId('extensions')).toBeVisible();

    const input = page.getByTestId('ext-store-input');
    await input.fill('half typed');
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('');
    await expect(page.getByTestId('extensions')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('extensions')).toHaveCount(0);
  });
});

test.describe('Extensions page: first visit', () => {
  test('the empty page offers the store once, with one primary button, and no update check', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page, []);
    await expect(page.getByTestId('ext-empty')).toBeVisible();
    await expect(page.getByTestId('ext-browse-store')).toHaveCount(0);
    await expect(page.getByTestId('ext-check-updates')).toHaveCount(0);
    await expect(page.getByTestId('ext-open-store')).toBeVisible();
    await expect(page.getByTestId('ext-store-add')).not.toHaveClass(/primary/);
    await seed(page, [installed('x-1', 'Dark Pages')]);
    await expect(page.getByTestId('ext-browse-store')).toBeVisible();
    await expect(page.getByTestId('ext-store-add')).toHaveClass(/primary/);
  });
});

test.describe('the puzzle menu follows the menu rules', () => {
  test('it pops out of the puzzle button, rows are 24px with a hover, and it pops away before it goes', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Dark Pages')]);
    await watchMoves(page);
    await page.getByTestId('btn-extensions').click();
    const menu = page.getByTestId('ext-menu');
    await expect(menu).toBeVisible();
    expect(await movedOn(page, 'ext-menu')).toEqual(['opacity', 'transform']);
    // The keys are its from the first frame.
    await expect(menu.getByTestId('ext-menu-open')).toBeFocused();
    await settled(page, 'ext-menu');
    const h = (sel: string) => menu.locator(sel).first().evaluate((el) => el.getBoundingClientRect().height);
    expect(await h('.ext-menu-main')).toBe(24);
    expect(await h('[data-testid=ext-menu-manage]')).toBe(24);
    const manage = menu.getByTestId('ext-menu-manage');
    const rest = await manage.evaluate((el) => getComputedStyle(el).backgroundColor);
    await manage.hover();
    await expect.poll(() => manage.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(rest);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('data-leaving', 'true');
    // Leaving, it holds nothing: the button takes a click again and brings it straight back.
    await page.getByTestId('btn-extensions').click();
    await expect(menu).not.toHaveAttribute('data-leaving');
    await expect(menu.getByTestId('ext-menu-open')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  });
});

test.describe('a turned-off extension', () => {
  test('its description stays readable: the ink-3 colour, not a faded one', async ({ page }) => {
    await openApp(page);
    await openExtensions(page);
    await seed(page, [installed('x-1', 'Dark Pages', { enabled: false })]);
    const desc = page.getByTestId('ext-x-1').locator('.ext-card-desc');
    expect(await desc.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    const [own, ink3] = await desc.evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--ink-3)';
      el.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(el).color, c];
    });
    expect(own).toBe(ink3);
  });
});
