import type { Locator, Page } from '@playwright/test';
import { test, expect, openApp, newTab, todayRows, pinnedRows, settledRows, MOD } from './fixtures';

/** Drag with a real mouse. `where` picks the spot on the target (top/middle/bottom). */
async function drag(page: Page, from: Locator, to: Locator, where: 'top' | 'middle' | 'bottom' | 'left' | 'right' = 'middle') {
  await settledRows(page); // rows glide after a change; measure them at rest
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 12, { steps: 3 });
  const x = where === 'left' ? b.x + 4 : where === 'right' ? b.x + b.width - 4 : b.x + b.width / 2;
  const y = where === 'top' ? b.y + 3 : where === 'bottom' ? b.y + b.height - 3 : b.y + b.height / 2;
  await page.mouse.move(x, y, { steps: 8 });
  await page.mouse.up();
}

async function titles(rows: Locator) {
  return rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-title')));
}

test.describe('folders', () => {
  test('⌘⌥F creates a folder and starts renaming it', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Alt+f`);
    await expect(page.getByTestId('rename-input')).toBeFocused();
    await page.getByTestId('rename-input').fill('Work');
    await page.getByTestId('rename-input').press('Enter');
    await expect(page.locator('.folder-row')).toHaveAttribute('data-title', 'Work');
  });

  test('“Move to Folder → New Folder” wraps a tab; click toggles open/closed', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await todayRows(page).first().click({ button: 'right' });
    await page.getByTestId('menu-move-folder').click();
    await page.getByTestId('menu-new-folder-with').click();
    await page.getByTestId('rename-input').press('Enter');
    const folder = page.locator('.folder');
    await expect(folder.locator('.folder-children [data-testid^="row-"]')).toHaveCount(1);
    await expect(todayRows(page)).toHaveCount(0);
    await folder.locator('.folder-row').click();
    await expect(folder).toHaveAttribute('data-collapsed', 'true');
    await expect(folder.locator('.folder-children:not(.folder-peek)')).toHaveCount(0);
    // Arc: the open tab still peeks out from under its closed folder.
    await expect(folder.locator('.folder-peek [data-title="a.com"]')).toHaveCount(1);
    await folder.locator('.folder-row').click();
    await expect(folder.locator('.folder-peek')).toHaveCount(0);
    await expect(folder.locator('.folder-children [data-testid^="row-"]')).toHaveCount(1);
  });

  test('move a tab into an existing folder from the menu', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Alt+f`);
    await page.getByTestId('rename-input').fill('Reading');
    await page.getByTestId('rename-input').press('Enter');
    await newTab(page, 'a.com');
    await todayRows(page).first().click({ button: 'right' });
    await page.getByTestId('menu-move-folder').click();
    await page.locator('[data-testid^="menu-folder-"]').click();
    await expect(page.locator('.folder-children [data-title="a.com"]')).toHaveCount(1);
  });

  test('delete folder archives its tabs and can be undone', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await todayRows(page).first().click({ button: 'right' });
    await page.getByTestId('menu-move-folder').click();
    await page.getByTestId('menu-new-folder-with').click();
    await page.getByTestId('rename-input').fill('Gone');
    await page.getByTestId('rename-input').press('Enter');
    await page.locator('.folder-row').click({ button: 'right' });
    await page.getByTestId('menu-delete-folder').click();
    await expect(page.locator('.folder')).toHaveCount(0);
    await expect(page.getByTestId('toast').filter({ hasText: 'moved to Archive' })).toHaveCount(1);
    await page.getByTestId('toast').getByText('Undo').click();
    await expect(page.locator('.folder .folder-children [data-title="a.com"]')).toHaveCount(1);
  });

  test('Undo on a deleted folder keeps what you did while the toast was up', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await todayRows(page).first().click({ button: 'right' });
    await page.getByTestId('menu-move-folder').click();
    await page.getByTestId('menu-new-folder-with').click();
    await page.getByTestId('rename-input').fill('Gone');
    await page.getByTestId('rename-input').press('Enter');
    await page.locator('.folder-row').click({ button: 'right' });
    await page.getByTestId('menu-delete-folder').click();
    await expect(page.locator('.folder')).toHaveCount(0);
    await newTab(page, 'later.com');
    await page.getByTestId('toast').filter({ hasText: 'Deleted' }).getByText('Undo').click();
    await expect(page.locator('.folder .folder-children [data-title="a.com"]')).toHaveCount(1);
    await expect(todayRows(page).filter({ hasText: 'later.com' })).toHaveCount(1);
  });

  test('ungroup keeps the tabs', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await todayRows(page).first().click({ button: 'right' });
    await page.getByTestId('menu-move-folder').click();
    await page.getByTestId('menu-new-folder-with').click();
    await page.getByTestId('rename-input').press('Enter');
    await page.locator('.folder-row').click({ button: 'right' });
    await page.getByTestId('menu-ungroup').click();
    await expect(page.locator('.folder')).toHaveCount(0);
    await expect(pinnedRows(page)).toHaveCount(1);
  });

  test('collapse all / expand all from the Space menu', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Alt+f`);
    await page.getByTestId('rename-input').press('Enter');
    await page.keyboard.press(`${MOD}+Alt+f`);
    await page.getByTestId('rename-input').press('Enter');
    await page.getByTestId('space-menu').click();
    await page.getByTestId('menu-more').click();
    await page.getByTestId('menu-collapse-all').click();
    await expect(page.locator('.folder[data-collapsed]')).toHaveCount(2);
    await page.getByTestId('space-menu').click();
    await page.getByTestId('menu-more').click();
    await page.getByTestId('menu-expand-all').click();
    await expect(page.locator('.folder[data-collapsed]')).toHaveCount(0);
  });
});

test.describe('drag and drop', () => {
  test('reorder Today tabs by dragging', async ({ page }) => {
    await openApp(page);
    for (const u of ['a.com', 'b.com', 'c.com']) await newTab(page, u);
    expect(await titles(todayRows(page))).toEqual(['c.com', 'b.com', 'a.com']);
    await drag(page, todayRows(page).nth(0), todayRows(page).nth(2), 'bottom');
    expect(await titles(todayRows(page))).toEqual(['b.com', 'a.com', 'c.com']);
    await drag(page, todayRows(page).nth(2), todayRows(page).nth(0), 'top');
    expect(await titles(todayRows(page))).toEqual(['c.com', 'b.com', 'a.com']);
  });

  test('drag from Today to Pinned pins the tab', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await drag(page, todayRows(page).first(), page.getByTestId('pinned-end'));
    await expect(pinnedRows(page)).toHaveCount(1);
    await expect(todayRows(page)).toHaveCount(0);
  });

  test('drag into the middle of a folder drops inside it', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Alt+f`);
    await page.getByTestId('rename-input').press('Enter');
    await newTab(page, 'a.com');
    await drag(page, todayRows(page).first(), page.locator('.folder-row'), 'middle');
    await expect(page.locator('.folder-children [data-title="a.com"]')).toHaveCount(1);
  });

  test('drag onto Favorites makes a favorite', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await drag(page, todayRows(page).first(), page.getByTestId('favorites'));
    await expect(page.locator('[data-testid^="fav-"]')).toHaveCount(1);
  });

  test('dropping a tab on the “Drag to add Favorites” card makes it a favorite', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    const card = page.getByTestId('favorites-hint');
    await expect(card).toBeVisible();
    await drag(page, todayRows(page).first(), card);
    await expect(page.locator('[data-testid^="fav-"]')).toHaveCount(1);
    await expect(todayRows(page)).toHaveCount(0);
    await expect(card).toHaveCount(0);
  });

  test('the card lights up while a tab is held over it, with no second drop slot under it', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await settledRows(page);
    const card = page.getByTestId('favorites-hint');
    const ringAtRest = await card.evaluate((el) => getComputedStyle(el).boxShadow);
    const a = (await todayRows(page).first().boundingBox())!;
    const b = (await card.boundingBox())!;
    await page.mouse.move(a.x + 40, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    await expect(page.getByTestId('favorites')).toHaveAttribute('data-over', 'true');
    await expect.poll(() => card.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe(ringAtRest);
    await expect(page.getByText('Drop here to add to Favorites')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.getByTestId('favorites')).not.toHaveAttribute('data-over', 'true');
    await expect(page.locator('[data-testid^="fav-"]')).toHaveCount(0);
  });

  test('a folder held over the card is not taken', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Alt+f`);
    await page.getByTestId('rename-input').press('Enter');
    await settledRows(page);
    const card = page.getByTestId('favorites-hint');
    const a = (await page.locator('.folder-row').boundingBox())!;
    const b = (await card.boundingBox())!;
    await page.mouse.move(a.x + 40, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    await expect(page.getByTestId('drag-ghost')).toBeVisible();
    await expect(page.getByTestId('favorites')).not.toHaveAttribute('data-over', 'true');
    await page.mouse.up();
    await expect(page.locator('[data-testid^="fav-"]')).toHaveCount(0);
    await expect(page.locator('.folder-row')).toHaveCount(1);
    await expect(card).toBeVisible();
  });

  test('the card still closes with a click, stays closed, and the drop slot is back', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.getByTestId('favorites-hint-close').click();
    await expect(page.getByTestId('favorites-hint')).toHaveCount(0);
    await page.reload();
    await expect(todayRows(page)).toHaveCount(1);
    await expect(page.getByTestId('favorites-hint')).toHaveCount(0);
    await drag(page, todayRows(page).first(), page.getByTestId('favorites'));
    await expect(page.locator('[data-testid^="fav-"]')).toHaveCount(1);
  });

  test('while dragging, a ghost follows and the drop line shows; Esc cancels', async ({ page }) => {
    await openApp(page);
    for (const u of ['a.com', 'b.com']) await newTab(page, u);
    await settledRows(page);
    const a = (await todayRows(page).nth(0).boundingBox())!;
    const b = (await todayRows(page).nth(1).boundingBox())!;
    await page.mouse.move(a.x + 40, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 40, b.y + b.height - 3, { steps: 8 });
    await expect(page.getByTestId('drag-ghost')).toBeVisible();
    await expect(todayRows(page).nth(1)).toHaveAttribute('data-drop', 'after');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.getByTestId('drag-ghost')).toHaveCount(0);
    expect(await titles(todayRows(page))).toEqual(['b.com', 'a.com']);
  });

  test('a drag does not count as a click', async ({ page }) => {
    await openApp(page);
    for (const u of ['a.com', 'b.com']) await newTab(page, u);
    // b is active; dragging a must not select it
    await drag(page, todayRows(page).nth(1), todayRows(page).nth(0), 'top');
    await expect(page.locator('.row[data-active]')).toHaveAttribute('data-title', 'b.com');
  });
});

test.describe('folders: look', () => {
  test('a folder shows Arc\'s own glyph, and rows inside step in by one icon', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await todayRows(page).first().click({ button: 'right' });
    await page.getByTestId('menu-move-folder').click();
    await page.getByTestId('menu-new-folder-with').click();
    await page.keyboard.press('Enter');
    const folder = page.locator('.folder').first();
    await expect(folder.locator('.folder-children .row')).toHaveCount(1);
    await settledRows(page); // rows glide into place; measure them at rest
    const parent = (await folder.locator('.folder-row .arc-folder').boundingBox())!;
    const child = (await folder.locator('.folder-children .row .site-icon').boundingBox())!;
    // The folder glyph sits 2pt left of the favicon column; the child row is pushed in by 16.
    expect(Math.round(child.x - parent.x)).toBe(18);
  });
});
