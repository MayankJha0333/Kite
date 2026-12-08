import type { Page } from '@playwright/test';
import { test, expect, openApp, MOD } from './fixtures';

const hooks = <T,>(page: Page, fn: string, arg?: unknown) => page.evaluate(([f, a]) => new Function('t', 'arg', `return ${f}`)((window as any).__kiteTest, a), [fn, arg] as const) as Promise<T>;

const base = { source: 'store', version: '2.1.0', description: 'Dark mode everywhere', manifestVersion: 3, access: ['Save its own settings'], sites: ['All websites'], limits: [], hasPopup: true, hasOptions: true };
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
