import type { Page } from '@playwright/test';
import { dragDot } from './colourField';
import { test, expect, openApp, newTab, todayRows, pinnedRows, activeRowTitle, savedState, visibleFrame, MOD, openLook } from './fixtures';

async function addSpace(page: Page, name: string, at?: [number, number]) {
  await page.getByTestId('btn-new-space').click();
  await expect(page.getByTestId('space-editor')).toBeVisible();
  await page.getByTestId('space-name-input').fill(name);
  if (at) {
    await page.getByTestId('space-look').click();
    await dragDot(page, 0, at[0], at[1]);
    await page.getByTestId('customize').getByTestId('sheet-close').click();
    await expect(page.getByTestId('customize')).toHaveCount(0);
  } else {
    await page.getByTestId('space-done').click();
    await expect(page.getByTestId('space-editor')).toHaveCount(0);
  }
}

function spaceBtn(page: Page, name: string) {
  return page.locator(`[data-testid^="space-"][data-name="${name}"]`);
}

test.describe('spaces', () => {
  test('create a Space, name it, and switch between Spaces', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'home.com');
    await addSpace(page, 'Work', [0.3, 0.1]);
    await expect(page.getByTestId('space-name')).toHaveText('Work');
    await expect(todayRows(page)).toHaveCount(0);
    await newTab(page, 'work.com');
    await spaceBtn(page, 'Home').click();
    await expect(page.getByTestId('space-name')).toHaveText('Home');
    expect(await activeRowTitle(page)).toBe('home.com');
    await expect(visibleFrame(page).locator('#title')).toHaveText('home.com');
    await spaceBtn(page, 'Work').click();
    expect(await activeRowTitle(page)).toBe('work.com');
  });

  test('a plain click on the Space name opens nothing; its menu comes from the … button, right-click or Enter; double-click renames', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('space-name').click();
    await expect(page.getByTestId('context-menu')).toHaveCount(0);
    await page.getByTestId('space-menu').click();
    const menu = page.getByTestId('menu-edit-space');
    await expect(menu).toBeVisible();
    const header = (await page.getByTestId('space-header').boundingBox())!;
    const item = (await menu.boundingBox())!;
    expect(item.y).toBeGreaterThan(header.y + header.height - 1);
    await menu.click();
    await expect(page.getByTestId('space-editor')).toBeVisible();
    await page.getByTestId('space-done').click();
    await expect(page.getByTestId('space-editor')).toHaveCount(0);

    // Arc renames a Space right in its header.
    await page.getByTestId('space-name').dblclick();
    await expect(page.getByTestId('menu-edit-space')).toHaveCount(0);
    await expect(page.getByTestId('space-rename-input')).toBeFocused();
    await page.getByTestId('space-rename-input').fill('Personal');
    await page.getByTestId('space-rename-input').press('Enter');
    await expect(page.getByTestId('space-name')).toHaveText('Personal');
    // Esc puts the old name back.
    await page.getByTestId('space-name').dblclick();
    await page.getByTestId('space-rename-input').fill('Nope');
    await page.getByTestId('space-rename-input').press('Escape');
    await expect(page.getByTestId('space-name')).toHaveText('Personal');

    await page.getByTestId('space-header').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('menu-edit-space')).toBeVisible();
  });

  test('each Space has its own colors on the window', async ({ page }) => {
    await openApp(page);
    const before = await page.getByTestId('app').evaluate((el) => getComputedStyle(el).getPropertyValue('--tint-1'));
    await addSpace(page, 'Ocean', [0.62, 0.72]);
    const after = await page.getByTestId('app').evaluate((el) => getComputedStyle(el).getPropertyValue('--tint-1'));
    expect(after.trim()).toMatch(/^#[0-9a-f]{6}$/);
    expect(after).not.toBe(before);
  });

  test('custom colors, appearance and strength apply live', async ({ page }) => {
    await openApp(page);
    await openLook(page);
    await dragDot(page, 0, 0.62, 0.72);
    await expect(page.getByTestId('app')).not.toHaveCSS('--tint-1', '#6c948b');
    await page.getByTestId('space-mode-dark').click();
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('space-mode-light').click();
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', 'light');
    // Grain is off on the default (Calm Air) look: the slider turns it up (in light, full grain is 0.32), then off.
    await page.getByTestId('space-grain').fill('1');
    await expect(page.getByTestId('app')).toHaveCSS('--grain-opacity', '0.32');
    await page.getByTestId('space-grain').fill('0');
    await expect(page.getByTestId('app')).toHaveCSS('--grain-opacity', '0');
    await page.getByTestId('space-intensity').fill('0');
    const s = await savedState(page);
    expect(s.spaces[0].theme).toMatchObject({ colors: [expect.stringMatching(/^#[0-9a-f]{6}$/), expect.any(String)], mode: 'light', grain: false, grainAmount: 0, intensity: 0 });
  });

  test('icon from the picker or typed', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('space-menu').click();
    await page.getByTestId('menu-edit-space').click();
    await page.locator('.emoji', { hasText: '🚀' }).click();
    await expect(page.locator('.space-header .space-icon')).toHaveText('🚀');
    await page.getByTestId('space-icon-input').fill('Z');
    await expect(page.locator('.space-header .space-icon')).toHaveText('Z');
    // One character as a person sees it: the first, and a flag stays whole.
    await page.getByTestId('space-icon-input').fill('ab');
    await expect(page.locator('.space-header .space-icon')).toHaveText('a');
    await page.getByTestId('space-icon-input').fill('🇯🇵');
    await expect(page.locator('.space-header .space-icon')).toHaveText('🇯🇵');
  });

  test('⌃1/⌃2 and ⌘⌥→/← switch Spaces', async ({ page }) => {
    await openApp(page);
    await addSpace(page, 'Two');
    await addSpace(page, 'Three');
    await page.keyboard.press('Control+1');
    await expect(page.getByTestId('space-name')).toHaveText('Home');
    await page.keyboard.press('Control+2');
    await expect(page.getByTestId('space-name')).toHaveText('Two');
    await page.keyboard.press(`${MOD}+Alt+ArrowRight`);
    await expect(page.getByTestId('space-name')).toHaveText('Three');
    await page.keyboard.press(`${MOD}+Alt+ArrowRight`);
    await expect(page.getByTestId('space-name')).toHaveText('Home');
    await page.keyboard.press(`${MOD}+Alt+ArrowLeft`);
    await expect(page.getByTestId('space-name')).toHaveText('Three');
  });

  test('two-finger swipe on the sidebar switches Spaces', async ({ page }) => {
    await openApp(page);
    await addSpace(page, 'Two');
    await page.getByTestId('sb-scroll').hover();
    await page.mouse.wheel(140, 0);
    await expect(page.getByTestId('space-name')).toHaveText('Home');
    await page.waitForTimeout(500);
    await page.mouse.wheel(-140, 0);
    await expect(page.getByTestId('space-name')).toHaveText('Two');
  });

  test('drag a tab onto another Space moves it there', async ({ page }) => {
    await openApp(page);
    await addSpace(page, 'Work');
    await spaceBtn(page, 'Home').click();
    await newTab(page, 'move-me.com');
    const row = todayRows(page).first();
    const a = (await row.boundingBox())!;
    const b = (await spaceBtn(page, 'Work').boundingBox())!;
    await page.mouse.move(a.x + 40, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(todayRows(page)).toHaveCount(0);
    // The tab left the list: the toast says where it went and can follow it.
    await expect(page.getByTestId('toast')).toContainText('Moved to Work');
    await page.getByTestId('toast').getByText('Show').click();
    await expect(page.getByTestId('space-name')).toHaveText('Work');
    await expect(todayRows(page)).toHaveCount(1);
  });

  test('pinned tabs stay with their own Space', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.keyboard.press(`${MOD}+d`);
    await addSpace(page, 'Two');
    await expect(pinnedRows(page)).toHaveCount(0);
    await spaceBtn(page, 'Home').click();
    await expect(pinnedRows(page)).toHaveCount(1);
  });

  test('delete a Space (its tabs go to the Archive) and undo', async ({ page }) => {
    await openApp(page);
    await addSpace(page, 'Temp');
    await newTab(page, 'temp.com');
    await spaceBtn(page, 'Temp').click({ button: 'right' });
    await page.getByTestId('menu-delete-space').click();
    await expect(spaceBtn(page, 'Temp')).toHaveCount(0);
    await expect(page.getByTestId('space-name')).toHaveText('Home');
    let s = await savedState(page);
    expect(s.archive[0].url).toBe('https://temp.com');
    await page.getByTestId('toast').getByText('Undo').click();
    await expect(spaceBtn(page, 'Temp')).toHaveCount(1);
    s = await savedState(page);
    expect(s.spaces).toHaveLength(2);
  });

  test('the only Space cannot be deleted', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('space-menu').click();
    await expect(page.getByTestId('menu-delete-space')).toBeDisabled();
  });

  test('reorder Spaces from the menu', async ({ page }) => {
    await openApp(page);
    await addSpace(page, 'Two');
    await spaceBtn(page, 'Two').click({ button: 'right' });
    await page.getByTestId('menu-more').click();
    await page.getByTestId('menu-space-left').click();
    const names = await page.locator('[data-testid="space-bar"] [role="tab"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-name')));
    expect(names).toEqual(['Two', 'Home']);
  });

  test('Spaces survive restart, including which one was open', async ({ page }) => {
    await openApp(page);
    await addSpace(page, 'Work', [0.4, 0.6]);
    await savedState(page);
    await page.reload();
    await expect(page.getByTestId('space-name')).toHaveText('Work');
    await expect(page.locator('[data-testid="space-bar"] [role="tab"]')).toHaveCount(2);
  });
});

test.describe('Space header and switcher: look', () => {
  test('the Space name is a quiet label over its list, not a row', async ({ page }) => {
    await openApp(page);
    const name = page.getByTestId('space-name');
    const label = await name.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { weight: cs.fontWeight, transform: cs.textTransform, size: parseFloat(cs.fontSize) };
    });
    expect(label).toEqual({ weight: '600', transform: 'none', size: 13 });
    // Today has no text label: a hairline divides it from the pinned items, and the list is still named for assistive tech.
    await expect(page.getByTestId('sidebar').getByText('Today', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('today-list')).toHaveAttribute('aria-label', 'Today');
    expect(await page.locator('.sb-rule').evaluate((el) => el.getBoundingClientRect().height)).toBe(0.5);
  });

  test('the Pinned fold lives in the Space header: hidden until pointed at, always shown when folded', async ({ page }) => {
    await openApp(page);
    await expect(page.getByTestId('pinned-toggle')).toHaveCount(0); // nothing pinned, nothing to fold
    await newTab(page, 'a.com');
    await page.keyboard.press(`${MOD}+d`);
    const toggle = page.getByTestId('pinned-toggle');
    await expect(toggle).toHaveCSS('opacity', '0');
    await page.getByTestId('space-header').hover();
    await expect(toggle).toHaveCSS('opacity', '1');
    await toggle.click();
    await expect(page.getByTestId('pinned-list')).toHaveAttribute('data-collapsed', 'true');
    await page.mouse.move(600, 400);
    await expect(toggle).toHaveCSS('opacity', '1');
    await expect(toggle).toContainText('1 pinned');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  test('the Space menu is short: one way into the editor, housekeeping under More', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('space-menu').click();
    const top = await page.getByTestId('context-menu').first().locator('[data-testid^="menu-"]').evaluateAll((els) => els.map((e) => e.textContent?.trim()));
    expect(top).toEqual(['Rename Space', 'Edit Space…', 'New Folder', 'Collapse Pinned Section', 'More', 'Delete Space']);
    await page.getByTestId('menu-more').click();
    for (const id of ['menu-collapse-all', 'menu-expand-all', 'menu-reset-space', 'menu-space-left', 'menu-space-right', 'menu-space-to-folder']) await expect(page.getByTestId(id)).toBeVisible();
    // With only one Space there is nowhere to turn it into a folder.
    await expect(page.getByTestId('menu-space-to-folder')).toBeDisabled();
    await page.keyboard.press('Escape');
  });

  test('every Space in the switcher is at full strength; the current one is marked; the keyboard ring is not clipped', async ({ page }) => {
    await openApp(page);
    await addSpace(page, 'Work');
    const home = spaceBtn(page, 'Home');
    const work = spaceBtn(page, 'Work');
    for (const dot of [home, work]) expect(await dot.evaluate((el) => [getComputedStyle(el).opacity, getComputedStyle(el).filter])).toEqual(['1', 'none']);
    await expect(work).toHaveAttribute('aria-selected', 'true');
    // The mark is one filled highlight, lying exactly behind the Space you are in.
    const mark = page.locator('.space-bar > .glider');
    expect(await mark.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    const active = page.locator('[data-space-dot][data-active]');
    await expect.poll(async () => Math.abs((await mark.boundingBox())!.x - (await active.boundingBox())!.x)).toBeLessThan(1);
    // A real outline, drawn inside the button, so the scrolling bar cannot cut it off.
    // The switcher is one Tab stop (the current Space).
    await work.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(work).toBeFocused();
    expect(await work.evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineOffset])).toEqual(['solid', '-2px']);
  });

  test('with many Spaces the one you are in and the plus stay in view, clear of Customize', async ({ page }) => {
    await openApp(page);
    for (let i = 0; i < 9; i++) await addSpace(page, `Space ${i}`);
    const inView = async (el: ReturnType<Page['locator']>) => {
      const b = (await el.boundingBox())!;
      const bar = (await page.getByTestId('space-bar').boundingBox())!;
      return b.x >= bar.x - 1 && b.x + b.width <= bar.x + bar.width + 1;
    };
    await expect(page.getByTestId('space-bar')).toHaveAttribute('data-overflow', '');
    expect(await inView(page.locator('[data-space-dot][data-active]'))).toBe(true);
    await page.getByTestId('space-bar').locator('[data-space-dot]').first().click();
    await expect.poll(() => inView(page.locator('[data-space-dot][data-active]'))).toBe(true);
    await expect(page.getByTestId('btn-new-space')).toBeInViewport();
    await page.locator('.sb-footer').hover();
    const bar = (await page.getByTestId('space-bar').boundingBox())!;
    const cz = (await page.getByTestId('btn-settings').boundingBox())!;
    expect(cz.x).toBeGreaterThanOrEqual(bar.x + bar.width);
  });
});
