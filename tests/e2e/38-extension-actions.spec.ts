// What the extension engine reports to the toolbar: the badge and live title of a pinned extension, a click on
// an extension with no pop-up, and a side panel docked beside the page (closable, one at a time).
import type { Page } from '@playwright/test';
import { test, expect, openApp } from './fixtures';

const hooks = <T>(page: Page, fn: string, arg?: unknown) => page.evaluate(([f, a]) => new Function('t', 'arg', `return ${f}`)((window as any).__kiteTest, a), [fn, arg] as const) as Promise<T>;

const base = { source: 'store', version: '1.0.0', description: '', manifestVersion: 3, access: [], sites: ['All websites'], hasPopup: false, hasOptions: false };
const installed = (id: string, name: string, over: Record<string, unknown> = {}) => ({ ...base, id, name, enabled: true, installedAt: Date.now(), ...over });
const action = (extensionId: string, over: Record<string, unknown> = {}) => ({ extensionId, tabId: 1, title: '', badgeText: '', badgeColor: '#5f6368', hasAction: true, popup: false, sidePanel: null, ...over });

test.describe('extension toolbar state', () => {
  test('a pinned extension shows its badge in the colour it chose, and its live title', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Tidy Tabs')]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ext-badge-x-1')).toHaveCount(0);
    await hooks(page, 't.setExtensionActions(arg)', [action('x-1', { badgeText: '12', badgeColor: 'rgb(255, 0, 0)', title: '12 tabs' })]);
    await expect(page.getByTestId('ext-badge-x-1')).toHaveText('12');
    await expect(page.getByTestId('ext-badge-x-1')).toHaveCSS('background-color', 'rgb(255, 0, 0)');
    await expect(page.getByTestId('ext-pinned-x-1')).toHaveAttribute('title', 'Tidy Tabs: 12 tabs');
    await hooks(page, 't.setExtensionActions(arg)', [action('x-1')]);
    await expect(page.getByTestId('ext-badge-x-1')).toHaveCount(0);
  });

  test('a button the extension turned off for this tab shows dimmed, and its badge text takes the colour it set', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Tidy Tabs')]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-pin').click();
    await page.keyboard.press('Escape');
    await hooks(page, 't.setExtensionActions(arg)', [action('x-1', { badgeText: '3', badgeColor: 'rgb(0, 0, 0)', badgeTextColor: 'rgb(255, 255, 0)', enabled: false })]);
    await expect(page.getByTestId('ext-pinned-x-1')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('ext-badge-x-1')).toHaveCSS('color', 'rgb(255, 255, 0)');
    await hooks(page, 't.setExtensionActions(arg)', [action('x-1', { enabled: true })]);
    await expect(page.getByTestId('ext-pinned-x-1')).not.toHaveAttribute('aria-disabled');
  });

  test('clicking an extension with no pop-up asks the engine (chrome.action.onClicked), and stays on the page when it answers', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Translate this')]);
    await hooks(page, 't.extensionClickAnswer = arg', 'clicked');
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-open').click();
    expect(await hooks<string[]>(page, 't.calls')).toContain('extClick:x-1');
    // Nothing else opened: no panel, no options tab.
    await expect(page.getByTestId('extensions')).toHaveCount(0);
  });

  test('a side panel opens beside the page from the menu or from the extension, one at a time, and closes', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setExtensions(arg)', [installed('x-1', 'Notes Panel'), installed('x-2', 'Other Panel')]);
    await hooks(page, 't.setExtensionActions(arg)', [action('x-1', { sidePanel: 'chrome-extension://aaa/panel.html' }), action('x-2', { sidePanel: 'chrome-extension://bbb/panel.html' })]);
    await page.getByTestId('btn-extensions').click();
    await page.getByTestId('ext-menu-x-1').getByTestId('ext-menu-side-panel').click();
    const panel = page.getByTestId('ext-side-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Notes Panel');
    await expect(panel).toContainText('chrome-extension://aaa/panel.html');
    const card = (await page.getByTestId('page-card').boundingBox())!;
    const dock = (await panel.boundingBox())!;
    expect(card.x + card.width).toBeLessThanOrEqual(dock.x + 1);
    // Another extension asks for its panel: it takes the place of the first.
    await hooks(page, 't.openSidePanel(arg)', { extensionId: 'x-2', url: 'chrome-extension://bbb/panel.html' });
    await expect(panel).toHaveCount(1);
    await expect(panel).toContainText('Other Panel');
    await page.getByTestId('ext-side-panel-close').click();
    await expect(panel).toHaveCount(0);
  });
});
