// Sidebar rows open a native menu on macOS, in Arc's order: Copy Link, then Open in Split View and
// Move to, then Archive Item, then the rest of Kite's actions. The test stands in for the native
// menu (the page cannot see an NSMenu) and reads the template that would be shown.

import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab } from './fixtures';

type Item = { label?: string; separator?: boolean; submenu?: Item[] };
const shown = (page: Page) => page.evaluate(() => (window as any).__kiteTest.nativeMenu.shown as Item[][]);
const arm = (page: Page, pick: string | null = null) => page.evaluate((p) => Object.assign((window as any).__kiteTest.nativeMenu, { enabled: true, pick: p }), pick);

test.describe('native sidebar row menu', () => {
  test('lists Arc\'s items first and keeps Kite\'s own after a separator', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await arm(page);
    // The newest tab is the open one; the older one can be split with it.
    await page.locator('[data-testid=today-list] [data-testid^=row-]').last().click({ button: 'right' });
    await expect.poll(async () => (await shown(page)).length).toBe(1);
    const labels = (await shown(page))[0].map((i) => (i.separator ? '—' : i.label));
    expect(labels.slice(0, 7)).toEqual(['Copy Link', '—', 'Open in Split View', '—', 'Archive Item', '—', 'Pin']);
    // The in-window menu did not open as well.
    await expect(page.getByTestId('context-menu')).toHaveCount(0);
  });

  test('choosing Archive Item archives the tab', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await newTab(page, 'b.com');
    await arm(page, 'Archive Item');
    const rows = page.locator('[data-testid=today-list] [data-testid^=row-]');
    const before = await rows.count();
    await rows.first().click({ button: 'right' });
    await expect(rows).toHaveCount(before - 1);
  });

  test('without native menus the in-window menu opens, with every action reachable', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.locator('[data-testid=today-list] [data-testid^=row-]').first().click({ button: 'right' });
    await expect(page.getByTestId('menu-copy-url')).toBeVisible();
  });
});
