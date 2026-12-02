import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, todayRows, savedState, MOD, settingsTab } from './fixtures';

const caret = (page: Page, testId: string) => page.getByTestId(testId).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]);
const suggestCalls = (page: Page) => page.evaluate(() => window.__kiteTest!.calls.filter((c) => c.startsWith('suggest:')));

/** A site that is only in history: visited, then its tab closed, so the bar is the only way back. */
async function visitAndClose(page: Page, address: string) {
  await newTab(page, address);
  await page.keyboard.press(`${MOD}+w`);
  await expect(page.getByTestId('start-input')).toBeFocused();
}

async function openBar(page: Page) {
  await page.keyboard.press(`${MOD}+t`);
  await expect(page.getByTestId('cb-input')).toBeFocused();
}

async function switchSuggestions(page: Page, on: boolean) {
  await page.keyboard.press(`${MOD}+Comma`);
  await page.getByTestId(`settings-${settingsTab('search')}`).click();
  const sw = page.getByTestId('set-suggestions');
  if (((await sw.getAttribute('aria-checked')) === 'true') !== on) await sw.click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings')).toHaveCount(0);
}

test.describe('inline completion', () => {
  test('the command bar completes a site from history, selected: Tab accepts, Backspace takes it away and it stays away', async ({ page }) => {
    await openApp(page);
    await visitAndClose(page, 'docs.example.com');
    await openBar(page);
    const input = page.getByTestId('cb-input');
    await page.keyboard.type('docs');
    await expect(input).toHaveValue('docs.example.com');
    expect(await caret(page, 'cb-input')).toEqual([4, 16]);
    await page.keyboard.press('Tab');
    await expect(input).toHaveValue('docs.example.com');
    await expect(input).toBeFocused();
    expect(await caret(page, 'cb-input')).toEqual([16, 16]);

    await input.fill('');
    await page.keyboard.type('doc');
    await expect(input).toHaveValue('docs.example.com');
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('doc');
    await page.waitForTimeout(250);
    await expect(input).toHaveValue('doc');
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('do');
    await page.waitForTimeout(150);
    await expect(input).toHaveValue('do');
    await page.keyboard.type('c');
    await expect(input).toHaveValue('docs.example.com');
  });

  test('Enter opens exactly what is shown; → accepts; Esc takes the completion away first', async ({ page }) => {
    await openApp(page);
    await visitAndClose(page, 'docs.example.com');
    await openBar(page);
    const input = page.getByTestId('cb-input');
    await page.keyboard.type('docs');
    // The first row is the page at that very address, so Enter opens exactly that.
    await expect(page.locator('.cb-row').first()).toHaveAttribute('data-kind', 'history');
    await expect(page.locator('.cb-row').first()).toContainText('docs.example.com');
    await page.keyboard.press('ArrowRight');
    expect(await caret(page, 'cb-input')).toEqual([16, 16]);
    await input.fill('');
    await page.keyboard.type('docs');
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('docs');
    await expect(page.getByTestId('command-bar')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('');
    await page.keyboard.type('docs');
    await expect(input).toHaveValue('docs.example.com');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('command-bar')).toHaveCount(0);
    await expect(page.getByTestId('url-pill')).toContainText('docs.example.com');
    await expect(todayRows(page)).toHaveCount(1);
  });

  test('an open tab at the completed address is switched to, not opened twice', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'github.com');
    await newTab(page, 'b.com');
    await openBar(page);
    await page.keyboard.type('git');
    await expect(page.getByTestId('cb-input')).toHaveValue('github.com');
    await expect(page.locator('.cb-row').first()).toContainText('Switch to tab');
    await page.keyboard.press('Enter');
    await expect(todayRows(page)).toHaveCount(2);
  });

  test('nothing completes in the middle of a word, or for a search with spaces', async ({ page }) => {
    await openApp(page);
    await visitAndClose(page, 'docs.example.com');
    await openBar(page);
    const input = page.getByTestId('cb-input');
    await page.keyboard.type('xample');
    await expect(input).toHaveValue('xample');
    await input.fill('');
    await page.keyboard.type('docs e');
    await expect(input).toHaveValue('docs e');
    await input.fill('');
    await page.keyboard.type('www.docs');
    await expect(input).toHaveValue('www.docs.example.com');
  });

  test('the start page search field completes the same way and opens what it shows', async ({ page }) => {
    await openApp(page);
    await visitAndClose(page, 'docs.example.com');
    const input = page.getByTestId('start-input');
    await input.click();
    await page.keyboard.type('doc');
    await expect(input).toHaveValue('docs.example.com');
    expect(await caret(page, 'start-input')).toEqual([3, 16]);
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('doc');
    await page.waitForTimeout(250);
    await expect(input).toHaveValue('doc');
    await page.keyboard.type('s');
    await expect(input).toHaveValue('docs.example.com');
    await page.keyboard.press('Tab');
    expect(await caret(page, 'start-input')).toEqual([16, 16]);
    await input.fill('');
    await page.keyboard.type('docs');
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('docs');
    await page.keyboard.type('.');
    await expect(input).toHaveValue('docs.example.com');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('url-pill')).toContainText('docs.example.com');
  });
});

test.describe('search suggestions', () => {
  test('off by default: nothing is sent while you type', async ({ page }) => {
    await openApp(page);
    await openBar(page);
    await page.keyboard.type('react');
    await page.waitForTimeout(400);
    expect(await suggestCalls(page)).toEqual([]);
    await expect(page.locator('.cb-row[data-kind="word"]')).toHaveCount(0);
  });

  test('switched on, the command bar lists five phrases under Search, and picking one searches it', async ({ page }) => {
    await openApp(page);
    await switchSuggestions(page, true);
    await openBar(page);
    await page.keyboard.type('react');
    const words = page.locator('.cb-row[data-kind="word"]');
    await expect(words).toHaveCount(5);
    await expect(words.first()).toHaveText('react near me');
    await expect(page.locator('.cb-label')).toHaveText(['Search']);
    expect(await suggestCalls(page)).toEqual(['suggest:react']);
    await words.nth(1).click();
    await expect(page.getByTestId('url-pill')).toContainText('google.com');
    await expect(page.getByTestId('url-pill')).toContainText('react');
  });

  test('an address is not sent; the arrows walk through every row, phrases included', async ({ page }) => {
    await openApp(page);
    await switchSuggestions(page, true);
    await openBar(page);
    await page.keyboard.type('docs.example.com');
    await page.waitForTimeout(400);
    expect(await suggestCalls(page)).toEqual([]);
    await page.getByTestId('cb-input').fill('');
    await page.keyboard.type('kite');
    await expect(page.locator('.cb-row[data-kind="word"]')).toHaveCount(5);
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('.cb-row[data-on]')).toHaveAttribute('data-kind', 'word');
    await expect(page.locator('.cb-row[data-on]')).toHaveText('kite app');
  });

  test('the start page lists them too and opens the picked phrase as a search', async ({ page }) => {
    await openApp(page);
    await switchSuggestions(page, true);
    const input = page.getByTestId('start-input');
    await input.click();
    await page.keyboard.type('weather');
    const words = page.locator('[data-testid="start-suggest"] li[data-kind="word"]');
    await expect(words).toHaveCount(5);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('url-pill')).toContainText('weather');
    await expect(page.getByTestId('url-pill')).toContainText('near');
  });

  test('turning it off again stops the requests', async ({ page }) => {
    await openApp(page);
    await switchSuggestions(page, true);
    await switchSuggestions(page, false);
    await openBar(page);
    await page.keyboard.type('react');
    await page.waitForTimeout(400);
    expect(await suggestCalls(page)).toEqual([]);
    expect((await savedState(page)).settings.searchSuggestions).toBe(false);
  });
});

test.describe('site icons', () => {
  /** Strip every icon from the saved state and move one tab into a Space that is not on screen. */
  async function withoutIcons(page: Page) {
    await openApp(page);
    await newTab(page, 'https://shown.example/');
    await newTab(page, 'https://hidden.example/');
    const s = await savedState(page);
    await page.evaluate((state) => {
      const hidden = Object.values(state.items as Record<string, { kind: string; url: string; id: string; favicon?: string }>).find((it) => it.url.startsWith('https://hidden.example'))!;
      for (const it of Object.values(state.items as Record<string, { favicon?: string }>)) delete it.favicon;
      for (const h of state.history) delete h.favicon;
      const home = state.spaces[0];
      home.today = home.today.filter((id: string) => id !== hidden.id);
      state.spaces.push({ ...structuredClone(home), id: 'space-other', name: 'Other', pinned: [hidden.id], today: [] });
      state.activeBySpace['space-other'] = null;
      localStorage.setItem('kite-state', JSON.stringify(state));
    }, s);
    await page.reload();
    await expect(page.getByTestId('sidebar')).toBeVisible();
  }

  test('icons are asked for at start-up, also for tabs that are not on screen', async ({ page }) => {
    await withoutIcons(page);
    await expect.poll(() => page.evaluate(() => window.__kiteTest!.calls.filter((c) => c.startsWith('siteIcon:')))).toEqual(expect.arrayContaining(['siteIcon:https://shown.example/', 'siteIcon:https://hidden.example/']));
  });

  test('an icon that arrives after the letter fades in over it and leaves a plain icon; a known one just appears', async ({ page }) => {
    await withoutIcons(page);
    const row = page.locator('.row[data-title="shown.example"]').first();
    await expect(row.locator('img.site-icon')).toHaveCount(1);
    await expect(row.locator('.site-icon.letter')).toHaveCount(0);
    await expect(row.locator('img.site-icon[data-arriving]')).toHaveCount(0);
    // Icons are in the saved state now: a fresh start shows them from the first frame, with no letter and no fade.
    await savedState(page);
    await page.reload();
    const again = page.locator('.row[data-title="shown.example"]').first();
    await expect(again.locator('img.site-icon')).toHaveCount(1);
    await expect(again.locator('.site-icon-swap')).toHaveCount(0);
    await expect(again.locator('.site-icon.letter')).toHaveCount(0);
  });
});
