import { test, expect, openApp, newTab, settledRows, todayRows, MOD } from './fixtures';
import type { Page } from '@playwright/test';

const hooks = <T>(page: Page, fn: string, arg?: unknown) => page.evaluate(([f, a]) => new Function('t', 'arg', `return ${f}`)((window as any).__kiteTest, a), [fn, arg] as const) as Promise<T>;
const entry = (over: Record<string, unknown>) => ({ id: 'dl-1', url: 'https://a.com/f.zip', name: 'f.zip', path: '/tmp/f.zip', kind: 'file', state: 'progressing', received: 512 * 1024, total: 2 * 1024 * 1024, speed: 256 * 1024, startedAt: 1, resumable: true, site: 'a.com', ...over });

/** The rail is out of sight on your tabs: the pointer at the sidebar's outer edge calls it. */
const callRail = async (page: Page) => {
  await page.getByTestId('rail-edge').hover();
  await expect(page.getByTestId('rail')).toHaveCSS('opacity', '1');
};

test.describe('the rail', () => {
  test('a strip of icons swaps the sidebar between your tabs and each tool', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://alpha.com');
    await newTab(page, 'https://beta.com');
    const rail = page.getByTestId('rail');
    await expect(rail.getByRole('tab')).toHaveCount(6);
    // Extensions keep their one home, the toolbar's button: the rail does not repeat it.
    await expect(page.getByTestId('rail-extensions')).toHaveCount(0);
    await expect(page.getByTestId('rail-tabs')).toHaveAttribute('aria-selected', 'true');
    // On your tabs it is hidden, and the rows keep the sidebar's full width.
    await expect(rail).toHaveCSS('opacity', '0');
    await settledRows(page); // measured where the new row comes to rest, not while it lands
    const row = (await todayRows(page).first().boundingBox())!;
    const side = (await page.getByTestId('sidebar').boundingBox())!;
    expect(Math.round(row.x - side.x)).toBeLessThanOrEqual(8);
    // The pointer at the sidebar's outer edge calls it.
    await callRail(page);
    // It is a pill centred on that edge, clear of the address field above it.
    const pill = (await rail.boundingBox())!;
    const body = (await page.locator('.sb-body').boundingBox())!;
    expect(Math.abs(pill.y + pill.height / 2 - (body.y + body.height / 2))).toBeLessThanOrEqual(1);
    // History takes the place of the tab list, at the sidebar's full width; the toolbar stays.
    await page.getByTestId('rail-history').click();
    await expect(page.getByTestId('side-history')).toBeVisible();
    await expect(page.getByTestId('today-list')).toHaveCount(0);
    // A tool opens straight on its title: no address field above it.
    await expect(page.locator('.sidebar .url-pill')).toHaveCount(0);
    await expect(page.getByTestId('side-history-row')).toHaveCount(2);
    await expect(page.getByTestId('btn-back')).toBeVisible();
    // Every tool has a view of its own.
    for (const id of ['downloads', 'archive', 'notes', 'boosts'] as const) {
      await callRail(page);
      await page.getByTestId(`rail-${id}`).click();
      await expect(page.getByTestId(`side-${id}`)).toBeVisible();
      await expect(page.getByTestId(`rail-${id}`)).toHaveAttribute('aria-selected', 'true');
    }
    // With the pointer gone the rail goes too, and the tool keeps the sidebar's full width.
    await page.getByTestId('page-card').hover();
    await expect(rail).toHaveCSS('opacity', '0');
    const view = (await page.getByTestId('side-boosts').boundingBox())!;
    expect(Math.round(view.x - side.x)).toBeLessThanOrEqual(8);
    // Picking the open tool again goes back to your tabs; so does the view's own back button.
    await callRail(page);
    await page.getByTestId('rail-boosts').click();
    await expect(page.getByTestId('today-list')).toBeVisible();
    await expect(todayRows(page)).toHaveCount(2);
    await page.getByTestId('rail-history').click();
    await page.getByTestId('side-back').click();
    await expect(page.getByTestId('today-list')).toBeVisible();
    await page.getByTestId('page-card').hover();
    await expect(rail).toHaveCSS('opacity', '0');
    // The arrow keys walk the rail.
    await callRail(page);
    await page.getByTestId('rail-tabs').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('side-downloads')).toBeVisible();
    await expect(page.getByTestId('rail-downloads')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByTestId('today-list')).toBeVisible();
  });

  test('History in the sidebar: search, open a page (back to your tabs), and the way to the full page', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://alpha.com/one');
    await newTab(page, 'https://beta.com');
    await callRail(page);
    await page.getByTestId('rail-history').click();
    await page.getByTestId('side-history-search').fill('alpha');
    await expect(page.getByTestId('side-history-row')).toHaveCount(1);
    await page.getByTestId('side-history-row').first().locator('.list-row-main').click();
    await expect(page.getByTestId('today-list')).toBeVisible();
    await expect(todayRows(page)).toHaveCount(3);
    await callRail(page);
    await page.getByTestId('rail-history').click();
    await page.getByTestId('side-history-open').click();
    await expect(page.getByTestId('history-page')).toBeVisible();
  });

  test('Archive in the sidebar brings a tab back; Downloads shows what is coming in', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://alpha.com');
    await page.getByTestId('btn-clear-today').click();
    await callRail(page);
    await page.getByTestId('rail-archive').click();
    await expect(page.getByTestId('side-archive-row')).toHaveCount(1);
    await page.getByTestId('side-archive-restore').click();
    await expect(todayRows(page)).toHaveCount(1);
    // A download coming in: the ring round the rail's icon, and its row in the view.
    await hooks(page, 't.setDownloads(arg)', [entry({})]);
    await expect(page.getByTestId('rail-downloads').locator('.dl-progress-done')).toHaveAttribute('stroke-dashoffset', '0.75');
    await callRail(page);
    await page.getByTestId('rail-downloads').click();
    await expect(page.getByTestId('side-downloads').getByTestId('download-dl-1')).toBeVisible();
    // A failed one, with nothing else coming in, marks the icon.
    await hooks(page, 't.setDownloads(arg)', [entry({ state: 'failed', error: 'The connection was lost' })]);
    await expect(page.getByTestId('rail-downloads').locator('.rail-dot')).toHaveCount(1);
  });
});

test.describe('the Library', () => {
  test('History, Downloads, Archive and Extensions are four pages behind one row of tabs', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://alpha.com');
    await page.keyboard.press(`${MOD}+Shift+h`);
    const lib = page.getByTestId('library');
    await expect(lib).toHaveAttribute('data-panel', 'history');
    await expect(lib.getByRole('heading', { level: 1 })).toHaveText('History');
    await expect(page.getByTestId('library-stats')).toContainText('Today');
    // The page sits in the page area: the sidebar is still there beside it.
    const card = (await page.getByTestId('page-card').boundingBox())!;
    const box = (await lib.boundingBox())!;
    expect(Math.round(box.x)).toBe(Math.round(card.x));
    expect(Math.round(box.width)).toBe(Math.round(card.width));
    await expect(page.getByTestId('sidebar')).toBeVisible();
    // The tabs move between the pages; the arrow keys do too.
    await page.getByTestId('library-archive').click();
    await expect(lib).toHaveAttribute('data-panel', 'archive');
    await expect(lib.getByRole('heading', { level: 1 })).toHaveText('Archive');
    await page.getByTestId('library-archive').press('ArrowRight');
    await expect(page.getByTestId('extensions')).toBeVisible();
    await expect(page.getByTestId('library-extensions')).toBeFocused();
    await page.getByTestId('library-extensions').press('ArrowRight');
    await expect(page.getByTestId('history-page')).toBeVisible();
    // Going from one page to the next never plays the Library's own entrance again.
    await expect(lib).toHaveCSS('opacity', '1');
    // Picking a tab in the sidebar leaves the Library, like leaving any page.
    await todayRows(page).first().click();
    await expect(lib).toHaveCount(0);
  });

  test('the close button and Esc both return to the page', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Shift+h`);
    await page.getByTestId('library').getByTestId('sheet-close').click();
    await expect(page.getByTestId('library')).toHaveCount(0);
    await page.keyboard.press(`${MOD}+Shift+j`);
    await expect(page.getByTestId('downloads')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('library')).toHaveCount(0);
  });
});

test.describe('the floating sidebar', () => {
  test('dragging its edge resizes it: it stays open while the pointer is over the page', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'https://alpha.com');
    await page.keyboard.press(`${MOD}+s`);
    await expect(page.getByTestId('app')).toHaveAttribute('data-collapsed', 'true');
    await page.mouse.move(400, 300);
    await page.mouse.move(2, 300, { steps: 6 });
    await expect(page.getByTestId('app')).toHaveAttribute('data-sidebar-peek', 'true');
    // Measured at rest, not while it slides out.
    await page.getByTestId('sidebar').evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)));
    const before = (await page.getByTestId('sidebar').boundingBox())!;
    const edge = (await page.getByTestId('sidebar-resizer').boundingBox())!;
    // The whole handle lies inside the floating sidebar's edge, so all of it can be grabbed.
    expect(edge.x + edge.width).toBeLessThanOrEqual(before.x + before.width + 0.5);
    const x = edge.x + edge.width - 2;
    await page.mouse.move(x, 300, { steps: 4 });
    await page.mouse.down();
    await page.mouse.move(x + 30, 300, { steps: 6 });
    await page.mouse.move(x + 60, 300, { steps: 6 });
    await expect(page.getByTestId('app')).toHaveAttribute('data-sidebar-peek', 'true');
    await page.mouse.up();
    await expect(page.getByTestId('app')).toHaveAttribute('data-sidebar-peek', 'true');
    const after = (await page.getByTestId('sidebar').boundingBox())!;
    expect(Math.round(after.width - before.width)).toBe(60);
    // Moving away over the page afterwards closes it, as before.
    await page.mouse.move(x + 61, 300);
    await page.mouse.move(900, 300, { steps: 6 });
    await expect(page.getByTestId('app')).not.toHaveAttribute('data-sidebar-peek', 'true');
  });
});
