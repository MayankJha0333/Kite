import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, savedState, MOD, openCustomize, closeCustomize, addWidgetInPanel, openLook, clearWidgets } from './fixtures';

async function addWidget(page: Page, kind: string) {
  await openCustomize(page);
  await addWidgetInPanel(page, kind);
  await closeCustomize(page);
}

const widgets = (page: Page) => page.locator('[data-testid^="widget-"]:not([data-testid^="widget-menu"]):not([data-testid^="widget-size"])');

test.describe('home page', () => {
  test('sites show their real icon in suggestions and tiles; frequently visited is on from the start', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'github.com');
    await newTab(page, 'github.com/kite');
    await page.getByTestId('btn-new-tab').click();
    // On from the start: the sites just visited are there.
    await expect(page.getByTestId('start-sites')).toBeVisible();
    // A typed suggestion shows the icon the site reported, not a letter.
    await page.getByTestId('start-input').fill('git');
    const sug = page.getByTestId('start-suggest').getByRole('option').first();
    await expect(sug.locator('img.site-icon')).toHaveCount(1);
    await expect(sug.locator('.site-icon.letter')).toHaveCount(0);
    await page.getByTestId('start-input').fill('');
    // Its tile carries the same icon.
    await expect(page.getByTestId('start-site').first().locator('img.site-icon')).toHaveCount(1);
    expect((await savedState(page)).history.find((h: { url: string }) => h.url.includes('github.com'))?.favicon).toMatch(/^data:image\/svg/);
    // A shortcut typed by hand (never opened): the site is asked for its icon once, and the tile shows it.
    await page.getByTestId('start-add-shortcut').click();
    await page.getByTestId('shortcut-url').fill('a-site-kite-ships-no-icon-for.example');
    await page.getByTestId('shortcut-name').fill('SO');
    await page.getByTestId('shortcut-save').click();
    await expect(page.getByTestId('start-favorite').locator('img.site-icon')).toHaveCount(1);
  });

  test('widgets are added from Customize, keep their place, and are saved', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await expect(page.getByTestId('empty-state')).toBeVisible();
    await addWidget(page, 'clock');
    await expect(widgets(page)).toHaveCount(1);
    await expect(page.getByTestId('wg-clock-time')).toContainText(/\d/);
    await addWidget(page, 'note');
    await expect(widgets(page)).toHaveCount(2);
    const a = (await widgets(page).nth(0).boundingBox())!;
    const b = (await widgets(page).nth(1).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width); // side by side, never overlapping
    // Type into the note; it is saved.
    const note = page.locator('textarea[data-testid^="wg-note-"]');
    await note.fill('Buy kite string');
    const s = await savedState(page);
    expect(s.home.widgets).toHaveLength(2);
    expect(s.home.widgets[1].data.text).toBe('Buy kite string');
    // Survives a reload.
    await page.reload();
    await expect(page.locator('textarea[data-testid^="wg-note-"]')).toHaveValue('Buy kite string');
  });

  test('a widget can be dragged to a new place, resized and removed', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await addWidget(page, 'clock');
    const w = widgets(page).first();
    const before = (await w.boundingBox())!;
    const head = w.locator('.widget-head');
    const h = (await head.boundingBox())!;
    await page.mouse.move(h.x + 40, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + 40 + 160, h.y + h.height / 2 + 120, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await w.boundingBox())!.x).toBeGreaterThan(before.x + 100);
    const s1 = await savedState(page);
    expect(s1.home.widgets[0].x).toBeGreaterThan(0);
    expect(s1.home.widgets[0].y).toBeGreaterThan(0);
    // Resize from its menu.
    await w.locator('[data-testid^="widget-menu-"]').click();
    await page.getByText('Size', { exact: true }).hover();
    await page.getByTestId('widget-size-wide').click();
    await expect.poll(async () => (await w.boundingBox())!.width).toBeGreaterThan(before.width + 100);
    // A wider clock shows a bigger time.
    const big = await page.getByTestId('wg-clock-time').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    expect(big).toBeGreaterThan(36);
    // Remove.
    await w.locator('[data-testid^="widget-menu-"]').click();
    await page.getByTestId('widget-remove').click();
    await expect(widgets(page)).toHaveCount(0);
  });

  test('widgets sit on the page’s column grid, never overlap, and the page scrolls instead of cutting them off', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 640 });
    await openApp(page);
    await clearWidgets(page);
    for (const k of ['clock', 'weather', 'todo', 'calendar', 'note', 'timer']) await addWidget(page, k);
    await expect(widgets(page)).toHaveCount(6);
    await page.waitForTimeout(300);
    const column = (await page.locator('.start-search').boundingBox())!;
    const boxes = await widgets(page).evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => ({ l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) })));
    // Every widget starts on one of three columns of the same column the search field is in…
    const lefts = [0, 220, 440].map((x) => Math.round(column.x) + x);
    for (const b of boxes) expect(lefts).toContain(b.l);
    expect(Math.max(...boxes.map((b) => b.r))).toBeLessThanOrEqual(Math.round(column.x + column.width));
    // …and no two share any space.
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxes[i].l < boxes[j].r && boxes[j].l < boxes[i].r && boxes[i].t < boxes[j].b && boxes[j].t < boxes[i].b, `widgets ${i} and ${j} overlap`).toBe(false);
    // More than fits: the page scrolls to the last one rather than clipping it.
    const scroller = page.locator('.start-scroll');
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await widgets(page).last().scrollIntoViewIfNeeded();
    await expect(widgets(page).last()).toBeInViewport({ ratio: 1 });
    // Dropping one onto another makes the other move over, still without overlap.
    await scroller.evaluate((el) => el.scrollTo(0, 0));
    const first = (await widgets(page).nth(0).boundingBox())!;
    const second = (await widgets(page).nth(1).boundingBox())!;
    await page.mouse.move(first.x + 40, first.y + 12);
    await page.mouse.down();
    await page.mouse.move(second.x + 60, second.y + 14, { steps: 8 });
    await page.mouse.up();
    const s = await savedState(page);
    const cells = s.home.widgets.map((w: { x: number; y: number }) => `${w.x},${w.y}`);
    expect(new Set(cells).size).toBe(cells.length);
    expect(s.home.widgets.every((w: { x: number; y: number }) => w.x % 220 === 0 && w.y % 160 === 0)).toBe(true);
  });

  test('a right-click on the page opens the Customize panel; the clock’s options live in its own menu', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await page.getByTestId('empty-state').click({ button: 'right', position: { x: 40, y: 300 } });
    await expect(page.getByTestId('customize')).toBeVisible();
    await addWidgetInPanel(page, 'clock');
    await closeCustomize(page);
    await expect(page.getByTestId('wg-clock-time')).not.toContainText(/:\d\d:\d\d/);
    await widgets(page).first().locator('[data-testid^="widget-menu-"]').click();
    await page.getByTestId('widget-clock-seconds').click();
    await expect(page.getByTestId('wg-clock-time')).toContainText(/:\d\d:\d\d/);
    expect((await savedState(page)).home.widgets[0].data.seconds).toBe(true);
  });

  test('the weather widget asks for a place, then shows the forecast with switchable units', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await addWidget(page, 'weather');
    await page.locator('input[data-testid^="wg-weather-place-"]').fill('lisbon');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('wg-weather-placename')).toHaveText('Lisbon');
    await expect(page.getByTestId('wg-weather-temp')).toHaveText('12°');
    await page.getByTestId('wg-weather-temp').click();
    await expect(page.getByTestId('wg-weather-temp')).toHaveText('54°');
    // Fahrenheit goes with miles per hour.
    await expect(page.locator('.wg-weather-wind')).toContainText('mph');
    await expect(page.locator('.wg-weather-day')).toHaveCount(4);
  });

  test('to-do, calendar and timer widgets work', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await addWidget(page, 'todo');
    await page.locator('input[data-testid^="wg-todo-input-"]').fill('Fly the kite');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('wg-todo-item')).toHaveCount(1);
    // A long to-do is cut short with an ellipsis, so its full text is the tooltip.
    await expect(page.locator('.wg-todo-text').first()).toHaveAttribute('title', 'Fly the kite');
    await page.getByRole('checkbox', { name: 'Mark done' }).click();
    await expect(page.getByTestId('wg-todo-item').first()).toHaveAttribute('data-done', 'true');
    await addWidget(page, 'calendar');
    await expect(page.locator('.wg-cal-day[data-today]')).toHaveCount(1);
    await addWidget(page, 'timer');
    await expect(page.getByTestId('wg-timer')).toContainText('25:00');
    await page.getByTestId('wg-timer-start').click();
    await expect(page.getByTestId('wg-timer')).toHaveAttribute('data-running', 'true');
  });

  test('removing a widget from its own menu offers Undo, and so do the to-do list\'s removals', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await addWidget(page, 'note');
    await page.locator('textarea[data-testid^="wg-note-"]').fill('Remember the milk');
    await page.locator('[data-testid^="widget-menu-"]').first().click();
    await page.getByTestId('widget-remove').click();
    await expect(page.locator('textarea[data-testid^="wg-note-"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('textarea[data-testid^="wg-note-"]')).toHaveValue('Remember the milk');
    await addWidget(page, 'todo');
    await page.locator('input[data-testid^="wg-todo-input-"]').fill('Pay rent');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /Remove “Pay rent”/ }).click();
    await expect(page.getByTestId('wg-todo-item')).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByTestId('wg-todo-item')).toHaveCount(1);
  });

  test('the focus timer keeps counting while another page is open', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await addWidget(page, 'timer');
    await page.getByTestId('wg-timer-start').click();
    await expect(page.getByTestId('wg-timer')).toHaveAttribute('data-running', 'true');
    await page.waitForTimeout(1200);
    await newTab(page, 'example.com');
    await page.getByTestId('btn-new-tab').click();
    await expect(page.getByTestId('wg-timer')).toHaveAttribute('data-running', 'true');
    await expect(page.getByTestId('wg-timer').locator('.wg-figure')).not.toHaveText('25:00');
  });

  test('clicking away from the popover closes it and leaves focus where you clicked', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('start-add-shortcut').click();
    await expect(page.getByTestId('shortcut-editor')).toBeVisible();
    await page.getByTestId('start-input').click();
    await expect(page.getByTestId('shortcut-editor')).toHaveCount(0);
    await page.waitForTimeout(100);
    await expect(page.getByTestId('start-input')).toBeFocused();
  });

  test('the Favorite popover fades out on Cancel and on a click away, and goes at once on Esc', async ({ page }) => {
    await openApp(page);
    const pop = page.getByTestId('shortcut-editor');
    await page.getByTestId('start-add-shortcut').click();
    await expect(pop).toBeVisible();
    await pop.getByRole('button', { name: 'Cancel' }).click();
    await expect(pop).toHaveAttribute('data-leaving', 'true');
    await expect(pop).toHaveCount(0);
    await page.getByTestId('start-add-shortcut').click();
    await expect(pop).toBeVisible();
    await expect(pop).not.toHaveAttribute('data-leaving', 'true');
    await page.getByTestId('start-input').click();
    await expect(pop).toHaveAttribute('data-leaving', 'true');
    await expect(pop).toHaveCount(0);
    await page.getByTestId('start-add-shortcut').click();
    await expect(pop).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await page.getByTestId('shortcut-editor').count()).toBe(0);
  });

  test('a tile sinks under a press, and its fill answers a hover in the same frame', async ({ page }) => {
    await openApp(page);
    const tile = page.getByTestId('start-add-shortcut');
    const plate = tile.locator('.start-tile-plate');
    const box = (await tile.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(tile).toHaveCSS('transition-duration', '0s');
    await page.mouse.down();
    await expect(plate).toHaveCSS('transform', /^matrix\(0\.95, 0, 0, 0\.95/);
    await page.mouse.up();
    await page.getByTestId('shortcut-editor').getByRole('button', { name: 'Cancel' }).click();
  });

  test('a site is added and edited in a popover anchored to its tile; Enter saves, Esc closes and focus returns', async ({ page }) => {
    await openApp(page);
    await expect(page.getByTestId('start-empty-hint')).toBeVisible();
    await page.getByTestId('start-add-shortcut').click();
    const pop = page.getByTestId('shortcut-editor');
    await expect(pop).toBeVisible();
    const add = (await page.getByTestId('start-add-shortcut').boundingBox())!;
    const box = (await pop.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(add.y + add.height);
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect(page.getByTestId('start-add-shortcut')).toBeFocused();
    await page.getByTestId('start-add-shortcut').click();
    await page.getByTestId('shortcut-url').fill('example.com');
    await page.getByTestId('shortcut-name').fill('Example');
    await page.keyboard.press('Enter');
    await expect(pop).toHaveCount(0);
    await expect(page.getByTestId('start-favorite')).toContainText('Example');
    await expect(page.getByTestId('start-favorite')).toBeFocused();
    await expect(page.getByTestId('start-empty-hint')).toHaveCount(0);
    await expect(page.locator('[data-testid^="fav-"]')).toHaveCount(1);
    await page.getByTestId('start-favorite').click({ button: 'right' });
    await page.getByTestId('shortcut-edit').click();
    await expect(page.getByTestId('shortcut-url')).toHaveValue(/example\.com/);
    await page.getByTestId('shortcut-name').fill('Ex');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('start-favorite')).toContainText('Ex');
    await page.getByTestId('start-favorite').click({ button: 'right' });
    await page.getByTestId('shortcut-edit').click();
    await page.getByTestId('shortcut-remove-btn').click();
    await expect(page.getByTestId('start-favorite')).toHaveCount(0);
  });

  test('naming a new site leaves the other Favorites alone, and a name you chose is shown as typed', async ({ page }) => {
    await openApp(page);
    const add = async (url: string, name: string) => {
      await page.getByTestId('start-add-shortcut').click();
      await page.getByTestId('shortcut-url').fill(url);
      await page.getByTestId('shortcut-name').fill(name);
      await page.getByTestId('shortcut-save').click();
      await expect(page.getByTestId('shortcut-editor')).toHaveCount(0);
    };
    await add('bbc.co.uk', '');
    await add('example.com', 'My Example');
    const tiles = page.getByTestId('start-favorite');
    await expect(tiles).toHaveCount(2);
    // Each stays where it was added, next to the Add tile, and keeps its own name.
    await expect(tiles.nth(0)).toContainText('Bbc');
    await expect(tiles.nth(1)).toContainText('My Example');
    // A long name with a dot in it is the person's, so it is shown whole.
    await add('github.com', 'Work code v1.2 for the whole team');
    await expect(tiles.nth(2).locator('.start-tile-name')).toHaveText('Work code v1.2 for the whole team');
  });

  test('text that is not a web address is refused with a message under the field, not saved as a search', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('start-add-shortcut').click();
    await page.getByTestId('shortcut-url').fill('not a url at all');
    await page.getByTestId('shortcut-save').click();
    await expect(page.getByTestId('shortcut-editor')).toBeVisible();
    await expect(page.getByTestId('shortcut-error')).toHaveText('Type a web address, like example.com');
    await expect(page.getByTestId('shortcut-url')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('start-favorite')).toHaveCount(0);
    // Typing again clears it, and an address in any script is accepted.
    await page.getByTestId('shortcut-url').fill('日本語.jp');
    await expect(page.getByTestId('shortcut-error')).toHaveCount(0);
    await page.getByTestId('shortcut-save').click();
    await expect(page.getByTestId('start-favorite')).toHaveCount(1);
  });

  test('dragging a sidebar tab onto the favorites grid adds it to Favorites', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.getByTestId('btn-new-tab').click();
    await expect(page.getByTestId('start-favorite')).toHaveCount(0);
    const row = page.locator('[data-testid^="row-"]').filter({ hasText: /a\.com|A/ }).first();
    const from = (await row.boundingBox())!;
    const to = (await page.getByTestId('start-add-shortcut').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 3 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await expect(page.getByTestId('start-favorites')).toHaveAttribute('data-over', 'true');
    await page.mouse.up();
    await expect(page.getByTestId('start-favorite')).toHaveCount(1);
    await expect(page.locator('[data-testid^="fav-"]')).toHaveCount(1);
  });

  test('with no Favorites, a tab dropped on the “drag a tab here” line is added too', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.getByTestId('btn-new-tab').click();
    const line = page.getByTestId('start-empty-hint');
    await expect(line).toBeVisible();
    // The new tab's page is still rising: measure where to drop once it is at rest.
    await expect(page.locator('.surface-slot[data-enter]')).toHaveCount(0);
    const row = page.locator('[data-testid^="row-"]').filter({ hasText: /a\.com|A/ }).first();
    const from = (await row.boundingBox())!;
    const to = (await line.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 3 });
    await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 8 });
    await expect(page.getByTestId('start-favorites')).toHaveAttribute('data-over', 'true');
    await page.mouse.up();
    await expect(page.getByTestId('start-favorite')).toHaveCount(1);
    await expect(line).toHaveCount(0);
  });

  test('every Favorite is on the home page, not just the first sixteen', async ({ page }) => {
    await openApp(page);
    for (let i = 0; i < 17; i++) {
      await page.getByTestId('start-add-shortcut').click();
      await page.getByTestId('shortcut-url').fill(`site${i}.example.com`);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('start-favorite')).toHaveCount(i + 1);
    }
  });

  test('a widget\'s options button is a visible, 24px target', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await addWidget(page, 'clock');
    const more = page.locator('[data-testid^="widget-menu-"]');
    const box = (await more.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
    await page.mouse.move(5, 5);
    expect(Number(await more.evaluate((e) => getComputedStyle(e).opacity))).toBeGreaterThan(0.3);
  });

  test('shortcuts can be added, edited and removed from the page; the search engine switches in place', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('start-add-shortcut').click();
    await page.getByTestId('shortcut-url').fill('example.com');
    await page.getByTestId('shortcut-name').fill('Example');
    await page.getByTestId('shortcut-save').click();
    await expect(page.getByTestId('start-favorite')).toHaveCount(1);
    await expect(page.getByTestId('start-favorite')).toContainText('Example');
    await expect(page.locator('[data-testid^="fav-"]')).toHaveCount(1); // and in the sidebar's Favorites
    await page.getByTestId('start-favorite').click({ button: 'right' });
    await page.getByTestId('shortcut-edit').click();
    await page.getByTestId('shortcut-name').fill('Ex');
    await page.getByTestId('shortcut-save').click();
    await expect(page.getByTestId('start-favorite')).toContainText('Ex');
    // From the keyboard: Tab to the tile, Shift+F10 opens the same menu.
    await page.getByTestId('start-favorite').focus();
    await expect(page.getByTestId('start-favorite')).toHaveAttribute('aria-haspopup', 'menu');
    await page.keyboard.press('Shift+F10');
    await expect(page.getByTestId('shortcut-remove')).toBeVisible();
    await page.getByTestId('shortcut-remove').click();
    await expect(page.getByTestId('start-favorite')).toHaveCount(0);
    // Engine chip.
    await expect(page.getByTestId('home-engine')).toContainText('Google');
    await page.getByTestId('home-engine').click();
    await page.getByTestId('home-engine-Kagi').click();
    await expect(page.getByTestId('home-engine')).toContainText('Kagi');
    await page.getByTestId('start-input').fill('kites');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('url-pill')).toContainText('kagi.com');
  });

  test('a picture from the Customize panel becomes the Space theme: home page, window frame and new tabs all show it', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await openCustomize(page);
    await page.getByTestId('theme-tab-picture').click();
    await page.getByTestId('backdrop-aurora').click();
    await closeCustomize(page);
    await expect(page.getByTestId('empty-state')).toHaveAttribute('data-backdrop', 'aurora');
    await expect(page.getByTestId('empty-state')).toHaveAttribute('data-tone', 'dark');
    // Aurora is too busy for a halo alone: its words sit on a plate (a translucent fill, no blur).
    await expect(page.getByTestId('empty-state')).toHaveAttribute('data-plate', 'true');
    await expect(page.locator('.start-sec .section-label').first()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.getByTestId('start-bg')).toHaveCSS('background-image', /aurora.*\.jpg/);
    await expect(page.getByTestId('app')).toHaveAttribute('data-backdrop', 'aurora');
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'dark');
    const s = await savedState(page);
    expect(s.spaces[0].theme).toMatchObject({ backdrop: 'aurora', mode: 'dark', colors: ['#1e2b34', '#6ee7b7'] });
    await addWidget(page, 'clock');
    await newTab(page, 'a.com');
    await page.getByTestId('btn-new-tab').click();
    await expect(page.getByTestId('start-page')).toHaveAttribute('data-backdrop', 'aurora');
    await expect(widgets(page)).toHaveCount(1);
    expect((await savedState(page)).home.showFrequent).toBe(true);
    // Back to plain colours.
    await openCustomize(page);
    await page.getByTestId('backdrop-none').click();
    await closeCustomize(page);
    await expect(page.getByTestId('start-page')).not.toHaveAttribute('data-backdrop', /.+/);
    await expect(page.getByTestId('app')).not.toHaveAttribute('data-backdrop', /.+/);
    await page.keyboard.press(`${MOD}+Comma`); // no crash with Settings over it
    await expect(page.getByTestId('settings')).toBeVisible();
  });

  test('the theme editor lists the pictures; picking a colour goes back to plain colours', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    // The Picture tab: None, the 11 built-in pictures and the upload slot.
    await page.getByTestId('theme-tab-picture').click();
    await expect(page.locator('[data-testid^="backdrop-"][data-tone]')).toHaveCount(11);
    for (const id of ['backdrop-none', 'backdrop-upload']) await expect(page.getByTestId(id)).toBeVisible();
    await page.getByTestId('backdrop-dunes').click();
    await expect(page.getByTestId('backdrop-dunes')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('app')).toHaveAttribute('data-backdrop', 'dunes');
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'light');
    await page.getByTestId('theme-tab-colour').click();
    await page.getByTestId('colour-dot-0').focus();
    await page.keyboard.press('ArrowRight');
    await page.getByTestId('theme-tab-picture').click();
    await expect(page.getByTestId('backdrop-none')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('app')).not.toHaveAttribute('data-backdrop', /.+/);
    expect((await savedState(page)).spaces[0].theme.backdrop).toBeUndefined();
  });

});

test.describe('home page suggestions', () => {
  const HOUR = 3_600_000;
  /** shared: from before history was kept per Space (no Space), else visited in the Space that is open. */
  type Seed = { url: string; title: string; hoursAgo: number; shared?: boolean };

  /** Replace the history with these pages (visited that many hours ago) and open a new tab's home page. */
  async function withHistory(page: Page, pages: Seed[]) {
    await openApp(page);
    await newTab(page, 'example.com');
    const s = await savedState(page);
    s.history = pages.map((p) => ({ url: p.url, title: p.title, visits: 1, lastVisitAt: Date.now() - p.hoursAgo * HOUR, ...(p.shared ? {} : { spaceId: s.activeSpaceId }) }));
    await page.evaluate((state) => localStorage.setItem('kite-state', JSON.stringify(state)), s);
    await page.reload();
    await page.getByTestId('btn-new-tab').click();
    await expect(page.getByTestId('start-input')).toBeFocused();
  }
  const rows = (page: Page) => page.locator('[data-testid="start-suggest"] li[data-kind="history"]');

  test('a page shows its own title, then its site and when you were there, never its query string', async ({ page }) => {
    await withHistory(page, [
      { url: 'https://www.youtube.com/watch?v=Vs2fp0239fM&list=PLa0naJOTJoDY&index=7', title: 'Designing Calm Interfaces, Lecture 7 - YouTube', hoursAgo: 2 },
      { url: 'https://www.youtube.com/watch?v=Qx81mPz0aa1&list=PLa0naJOTJoDY&index=5', title: 'Design Systems at Scale - YouTube', hoursAgo: 30 },
    ]);
    await page.getByTestId('start-input').fill('design');
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).nth(0).locator('.start-sug-title')).toHaveText('Designing Calm Interfaces, Lecture 7');
    await expect(rows(page).nth(0).locator('.start-sug-title mark')).toHaveText('Design');
    await expect(rows(page).nth(0).locator('.start-sug-meta')).toHaveText('YouTube·2 hours ago');
    await expect(rows(page).nth(1).locator('.start-sug-title')).toHaveText('Design Systems at Scale');
    await expect(rows(page).nth(1).locator('.start-sug-meta')).toHaveText('YouTube·1 day ago');
    await expect(page.getByTestId('start-suggest')).not.toContainText('?');
    await expect(page.getByTestId('start-suggest')).not.toContainText('watch');
  });

  test('a page with no title of its own is named by its site and says where it goes', async ({ page }) => {
    await withHistory(page, [
      { url: 'https://www.youtube.com/@designcourse?sub=1', title: '', hoursAgo: 5 },
      { url: 'https://github.com/kite/design?tab=readme', title: 'github.com/kite/design?tab=readme', hoursAgo: 6 },
    ]);
    await page.getByTestId('start-input').fill('design');
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).nth(0).locator('.start-sug-title')).toHaveText('YouTube');
    await expect(rows(page).nth(0).locator('.start-sug-where')).toHaveText('youtube.com/@designcourse');
    await expect(rows(page).nth(1).locator('.start-sug-title')).toHaveText('GitHub');
    await expect(rows(page).nth(1).locator('.start-sug-where')).toHaveText('github.com/kite/design');
  });

  test('text that is only in a query string finds nothing', async ({ page }) => {
    await withHistory(page, [{ url: 'https://www.youtube.com/watch?v=Vs2fp0239fM&list=PLa0naJOTJoDY', title: 'Lofi beats - YouTube', hoursAgo: 1 }]);
    await page.getByTestId('start-input').fill('Vs2fp');
    await expect(page.getByTestId('start-suggest')).toHaveCount(0);
    await page.getByTestId('start-input').fill('lofi');
    await expect(rows(page)).toHaveCount(1);
  });

  test('a match at the start of a word comes before one inside a word, even an older one', async ({ page }) => {
    await withHistory(page, [
      { url: 'https://a.example/airport', title: 'Airport guide', hoursAgo: 1 },
      { url: 'https://b.example/harbour', title: 'Port of call', hoursAgo: 20 },
    ]);
    await page.getByTestId('start-input').fill('port');
    await expect(rows(page).locator('.start-sug-title')).toHaveText(['Port of call', 'Airport guide']);
  });

  test('the keyboard picks a row and Enter opens it', async ({ page }) => {
    await withHistory(page, [
      { url: 'https://a.example/one', title: 'First notes page', hoursAgo: 1 },
      { url: 'https://b.example/two', title: 'Second notes page', hoursAgo: 2 },
    ]);
    const input = page.getByTestId('start-input');
    await input.fill('notes');
    await expect(rows(page)).toHaveCount(2);
    await input.press('ArrowDown');
    await input.press('ArrowDown');
    await expect(rows(page).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(input).toHaveAttribute('aria-activedescendant', 'start-sug-1');
    await expect(rows(page).nth(1).locator('.start-sug-enter')).toBeVisible();
    await expect(rows(page).nth(0).locator('.start-sug-enter')).toHaveCount(0);
    await input.press('Enter');
    await expect(page.getByTestId('url-pill')).toHaveText('b.example/two');
  });
  test('the suggestions close when the field loses focus and return with it', async ({ page }) => {
    await withHistory(page, [{ url: 'https://a.example/one', title: 'First notes page', hoursAgo: 1 }]);
    const input = page.getByTestId('start-input');
    await input.fill('notes');
    await expect(rows(page)).toHaveCount(1);
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('start-suggest')).toHaveCount(0);
    await expect(input).toHaveAttribute('aria-expanded', 'false');
    await input.click();
    await expect(rows(page)).toHaveCount(1);
  });

  test('with a row chosen the field gives up its completion and its Return key; the row has the only one', async ({ page }) => {
    await withHistory(page, [
      { url: 'https://github.com/kite', title: 'Kite on GitHub', hoursAgo: 1 },
      { url: 'https://gist.github.com/x', title: 'A gist', hoursAgo: 2 },
    ]);
    const input = page.getByTestId('start-input');
    await input.pressSequentially('git');
    await expect(input).toHaveValue(/^git.+/);
    await expect(page.locator('.start-search > .kbd')).toHaveCount(1);
    await input.press('ArrowDown');
    await expect(input).toHaveValue('git');
    await expect(page.locator('.start-search > .kbd')).toHaveCount(0);
    await expect(page.locator('.start-sug-enter')).toHaveCount(1);
  });
  test('a site is named once, in its own capitals: a subdomain of a known site, and the name before a title separator', async ({ page }) => {
    await withHistory(page, [
      { url: 'https://gist.github.com/someone/0123', title: 'someone’s gist', hoursAgo: 1 },
      { url: 'https://www.bbc.co.uk/news', title: 'BBC News - Home', hoursAgo: 2 },
    ]);
    // Frequently visited is on from the start.
    await expect(page.getByTestId('start-site').locator('.start-tile-name')).toHaveText(['GitHub', 'BBC News']);
  });

  test('an address is cut only when the row is full, and Frequently visited lines up with the search field', async ({ page }) => {
    await withHistory(page, [{ url: 'https://gist.github.com/someone/0123456789abcdef0123456789abcdef', title: 'A short gist', hoursAgo: 3 }]);
    await page.getByTestId('start-input').fill('gist');
    const where = rows(page).first().locator('.start-sug-where');
    await expect(where).toBeVisible();
    expect(await where.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // Add sits in the Favorites header once there is a Favorite, never alone on a row of tiles.
    await page.getByTestId('start-input').fill('');
    await expect(page.locator('.start-tile-add')).toHaveCount(1);
    await page.getByTestId('start-add-shortcut').click();
    await page.getByTestId('shortcut-url').fill('example.org');
    await page.getByTestId('shortcut-save').click();
    await expect(page.getByTestId('start-favorite')).toHaveCount(1);
    await expect(page.locator('.start-tile-add')).toHaveCount(0);
    await expect(page.locator('.start-sec-head [data-testid="start-add-shortcut"]')).toBeVisible();
    // Frequently visited is on from the start. Both measured in one frame.
    const gap = await page.evaluate(() => {
      const left = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().left;
      return left('start-site') - document.querySelector('.start-search')!.getBoundingClientRect().left;
    });
    expect(gap).toBeCloseTo(0, 0);
  });
  test('Frequently visited shows only the sites visited in this Space; older shared history is still suggested', async ({ page }) => {
    await withHistory(page, [
      { url: 'https://here.example/', title: 'Visited in this Space', hoursAgo: 1 },
      { url: 'https://before.example/', title: 'From before Spaces kept their own', hoursAgo: 2, shared: true },
    ]);
    const tiles = page.getByTestId('start-site');
    await expect(tiles).toHaveCount(1);
    await expect(tiles.first()).toHaveAttribute('title', /here\.example/);
    await page.getByTestId('start-input').fill('before');
    await expect(rows(page)).toHaveCount(1);
  });

  test('the home search does not take the keys while a sheet is open: a new Space is named by typing', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'github.com');
    await page.getByTestId('btn-new-tab').click();
    await expect(page.getByTestId('start-input')).toBeFocused();
    await page.getByTestId('btn-new-space').click();
    await expect(page.getByTestId('space-editor')).toBeVisible();
    await page.waitForTimeout(150);
    await expect(page.getByTestId('space-name-input')).toBeFocused();
    await page.keyboard.press(`${MOD}+a`);
    await page.keyboard.type('Reading');
    await expect(page.getByTestId('space-name-input')).toHaveValue('Reading');
    // The home page left behind stays drawn (inert) while its card goes.
    await expect(page.locator('.surface-slot[data-leaving]')).toHaveCount(0);
    await expect(page.getByTestId('start-input')).toHaveValue('');
  });
  test('the small to-do list fades only while more rows are below', async ({ page }) => {
    await openApp(page);
    await clearWidgets(page);
    await addWidget(page, 'todo');
    const input = page.locator('input[data-testid^="wg-todo-input-"]');
    const list = page.locator('.wg-todo-list');
    await input.fill('One');
    await input.press('Enter');
    await expect(page.getByTestId('wg-todo-item')).toHaveCount(1);
    expect(await list.evaluate((e) => e.hasAttribute('data-more'))).toBe(false);
    for (const t of Array.from({ length: 11 }, (_, i) => `Item ${i}`)) {
      await input.fill(t);
      await input.press('Enter');
    }
    await expect.poll(() => list.evaluate((e) => e.hasAttribute('data-more'))).toBe(true);
    expect(await list.evaluate((e) => getComputedStyle(e).maskImage)).toContain('linear-gradient');
  });
  test('the engine menu ends at its button and marks the engine in use as a checked radio item', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-new-tab').click();
    // Both edges are measured, so the field has to have finished arriving.
    await expect(page.locator('.start[data-live]')).toBeVisible();
    const button = page.getByTestId('home-engine');
    await button.click();
    const menu = page.getByTestId('context-menu');
    await expect(menu).toBeVisible();
    const [m, b] = await Promise.all([menu.boundingBox(), button.boundingBox()]);
    expect(m!.x + m!.width).toBeCloseTo(b!.x + b!.width, 0);
    await expect(page.getByTestId('home-engine-Google')).toHaveAttribute('role', 'menuitemradio');
    await expect(page.getByTestId('home-engine-Google')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('home-engine-Kagi')).toHaveAttribute('aria-checked', 'false');
    await expect(menu.locator('.menu-hint')).toHaveCount(0);
  });
});
