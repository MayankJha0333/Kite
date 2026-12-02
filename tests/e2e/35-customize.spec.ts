import { test, expect, openApp, newTab, savedState, openCustomize, closeCustomize, addWidgetInPanel } from './fixtures';
import type { Page } from '@playwright/test';

const panel = (page: Page) => page.getByTestId('customize');
const reach = (page: Page) => panel(page).getByTestId('cz-look').locator('.cz-reach');

async function addSpace(page: Page, name: string) {
  await page.getByTestId('btn-new-space').click();
  await page.getByTestId('space-name-input').fill(name);
  await page.getByTestId('space-done').click();
  await expect(page.getByTestId('space-editor')).toHaveCount(0);
}

const spaceBtn = (page: Page, name: string) => page.locator(`[data-testid^="space-"][data-name="${name}"]`);

test.describe('Customize: one panel', () => {
  test('the home page button and a right-click on the page open the panel, not a menu', async ({ page }) => {
    await openApp(page);
    await openCustomize(page);
    await expect(page.getByTestId('context-menu')).toHaveCount(0);
    for (const id of ['cz-look', 'cz-home', 'cz-widgets-section', 'cz-window']) await expect(panel(page).getByTestId(id)).toBeVisible();
    await expect(panel(page).getByTestId('cz-look').locator('.cz-reach')).toHaveText('This Space · Home');
    for (const id of ['cz-home', 'cz-widgets-section', 'cz-window']) await expect(panel(page).getByTestId(id).locator('.cz-reach')).toHaveText('All Spaces');
    await closeCustomize(page);
    await page.getByTestId('empty-state').click({ button: 'right', position: { x: 40, y: 300 } });
    await expect(panel(page)).toBeVisible();
    await expect(page.getByTestId('context-menu')).toHaveCount(0);
  });

  test('Look follows the active Space while the panel stays open', async ({ page }) => {
    await openApp(page);
    await addSpace(page, 'Work');
    await openCustomize(page);
    await expect(reach(page)).toHaveText('This Space · Work');
    await panel(page).getByTestId('preset-ember').click();
    await expect(panel(page).getByTestId('preset-ember')).toHaveAttribute('aria-checked', 'true');
    await spaceBtn(page, 'Home').click();
    await expect(panel(page)).toBeVisible();
    await expect(reach(page)).toHaveText('This Space · Home');
    await expect(panel(page).getByTestId('preset-ember')).toHaveAttribute('aria-checked', 'false');
    await expect(panel(page).getByTestId('preset-quiet')).toHaveAttribute('aria-checked', 'true');
    await spaceBtn(page, 'Work').click();
    await expect(reach(page)).toHaveText('This Space · Work');
    await expect(panel(page).getByTestId('preset-ember')).toHaveAttribute('aria-checked', 'true');
  });

  test('widgets: list, add (with the limit), remove with Undo, remove all with Undo', async ({ page }) => {
    await openApp(page);
    await openCustomize(page);
    await expect(panel(page).getByTestId('cz-widgets-empty')).toBeVisible();
    await expect(panel(page).getByTestId('cz-widgets-clear')).toBeDisabled();
    await page.getByTestId('cz-widget-add').click();
    await expect(panel(page).getByTestId('cz-widget-kinds').getByRole('button')).toHaveCount(6);
    await expect(panel(page).getByTestId('cz-add-weather')).toContainText('Now and the next days');
    await page.getByTestId('cz-add-clock').click();
    await expect(panel(page).getByTestId('cz-widget-kinds')).toHaveCount(0);
    await addWidgetInPanel(page, 'note');
    await expect(panel(page).getByTestId('cz-widget')).toHaveCount(2);
    await expect(page.getByTestId('home-widgets').locator('.widget')).toHaveCount(2);
    await panel(page).getByTestId('cz-widget').first().getByTestId('cz-widget-remove').click();
    await expect(panel(page).getByTestId('cz-widget')).toHaveCount(1);
    await page.getByTestId('toast').getByText('Undo').click();
    await expect(panel(page).getByTestId('cz-widget')).toHaveCount(2);
    await panel(page).getByTestId('cz-widgets-clear').click();
    await expect(panel(page).getByTestId('cz-widget')).toHaveCount(0);
    await expect(panel(page).getByTestId('cz-widgets-clear')).toBeDisabled();
    await page.getByTestId('toast').getByText('Undo').last().click();
    await expect(panel(page).getByTestId('cz-widget')).toHaveCount(2);
    expect((await savedState(page)).home.widgets).toHaveLength(2);
    for (let i = 0; i < 10; i++) await addWidgetInPanel(page, 'timer');
    await addWidgetInPanel(page, 'timer');
    await expect(page.getByTestId('toast').filter({ hasText: 'plenty of widgets' })).toBeVisible();
    await expect(panel(page).getByTestId('cz-widget')).toHaveCount(12);
  });

  test('the Home page switches use Favorites and Keyboard shortcut hints wording and change the page', async ({ page }) => {
    await openApp(page);
    await openCustomize(page);
    await expect(panel(page).getByText('Keyboard shortcut hints')).toBeVisible();
    await expect(panel(page).getByText('Shortcut hints', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('start-page').or(page.getByTestId('empty-state')).locator('.start-greet')).toBeVisible();
    await panel(page).getByTestId('cz-greeting').click();
    await expect(page.locator('.start-greet')).toHaveCount(0);
  });

  test('Add to Favorites opens the popover on the home page, or on a new tab’s home page', async ({ page }) => {
    await openApp(page);
    await openCustomize(page);
    await panel(page).getByTestId('cz-add-favorite').click();
    await expect(page.getByTestId('shortcut-editor')).toBeVisible();
    await page.getByTestId('shortcut-url').fill('example.com');
    await page.getByTestId('shortcut-save').click();
    await expect(page.getByTestId('start-favorite')).toHaveCount(1);
    await closeCustomize(page);
    await newTab(page, 'a.com');
    await expect(page.getByTestId('start-page')).toHaveCount(0);
    await page.getByTestId('btn-settings').click();
    await panel(page).getByTestId('cz-add-favorite').click();
    await expect(page.getByTestId('start-page')).toBeVisible();
    await expect(page.getByTestId('shortcut-editor')).toBeVisible();
  });

  test('Edit Space › Look… opens Customize on that Space’s Look', async ({ page }) => {
    await openApp(page);
    await addSpace(page, 'Work');
    await spaceBtn(page, 'Home').click();
    await spaceBtn(page, 'Work').click({ button: 'right' });
    await page.getByTestId('menu-edit-space').click();
    await expect(page.getByTestId('space-editor').getByTestId('theme-controls')).toHaveCount(0);
    await page.getByTestId('space-look').click();
    await expect(page.getByTestId('space-editor')).toHaveCount(0);
    await expect(panel(page)).toBeVisible();
    await expect(reach(page)).toHaveText('This Space · Work');
    await expect(page.getByTestId('space-name')).toHaveText('Work');
    await expect(panel(page).getByTestId('theme-controls')).toBeVisible();
  });
});
