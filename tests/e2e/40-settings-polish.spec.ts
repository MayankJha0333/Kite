import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab, savedState, MOD, settingsTab } from './fixtures';

async function openSettings(page: Page, section?: string) {
  await page.keyboard.press(`${MOD}+Comma`);
  await expect(page.getByTestId('settings')).toBeVisible();
  if (section) await page.getByTestId(`settings-${settingsTab(section)}`).click();
}

const hooks = <T>(page: Page, fn: string, arg?: unknown) => page.evaluate(([f, a]) => new Function('t', 'arg', `return ${f}`)((window as any).__kiteTest, a), [fn, arg] as const) as Promise<T>;
const undo = (page: Page) => page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click();

test.describe('settings: nothing is lost in one click', () => {
  test('Clear history can be undone', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await openSettings(page, 'privacy');
    await page.getByTestId('set-clear-history').click();
    expect((await savedState(page)).history).toEqual([]);
    await undo(page);
    await expect.poll(async () => (await savedState(page)).history.length).toBeGreaterThan(0);
  });

  test('Reset layout can be undone', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'layout');
    await page.getByTestId('set-side-right').click();
    await page.getByTestId('set-reset-appearance').click();
    await expect(page.getByTestId('app')).toHaveAttribute('data-side', 'left');
    await undo(page);
    await expect(page.getByTestId('app')).toHaveAttribute('data-side', 'right');
  });

  test('Delete rule can be undone', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('Meta+t');
    await page.getByTestId('cb-input').fill('link routing');
    await page.keyboard.press('Enter');
    await page.getByTestId('route-add').click();
    await page.getByTestId('route-delete').click();
    await expect(page.getByTestId('route-row')).toHaveCount(0);
    await undo(page);
    await expect(page.getByTestId('route-row')).toHaveCount(1);
  });

  test('Delete Boost can be undone', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'news.example.com');
    await page.keyboard.press(`${MOD}+Alt+b`);
    await page.getByTestId('boost-delete').click();
    await expect(page.getByTestId('boost-row')).toHaveCount(0);
    await undo(page);
    await expect(page.getByTestId('boost-row')).toHaveCount(1);
  });
});

test.describe('settings: privacy lists', () => {
  test('a long site name is cut short, shows as a host, and a long list scrolls', async ({ page }) => {
    await openApp(page);
    const longHost = `${'very-long-subdomain-'.repeat(5)}example.com`;
    const many = Array.from({ length: 60 }, (_, i) => ({ site: `https://site${i}.example.com`, permission: 'notifications', label: 'show notifications', allowed: i % 2 === 0 }));
    await hooks(page, 't.permissions = arg', [{ site: `https://${longHost}`, permission: 'midi', label: 'use your MIDI devices', allowed: false }, ...many]);
    await openSettings(page, 'privacy');
    const first = page.locator('.perm-row').first();
    await expect(first.locator('b')).toHaveText(longHost);
    const row = (await first.boundingBox())!;
    const btn = (await first.getByRole('button').boundingBox())!;
    const word = (await first.locator('span').boundingBox())!;
    expect(btn.x + btn.width).toBeLessThanOrEqual(row.x + row.width + 1);
    expect(word.x + word.width).toBeLessThanOrEqual(btn.x + 1);
    expect(word.height).toBeLessThan(30);
    expect((await page.getByTestId('perm-list').boundingBox())!.height).toBeLessThanOrEqual(321);
  });
});

test.describe('settings: search engine', () => {
  test('the custom engine field sits right under its label', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'search');
    await page.getByTestId('set-engine').selectOption('custom');
    const title = (await page.getByText('Your own search engine').boundingBox())!;
    const field = (await page.getByTestId('set-engine-custom').boundingBox())!;
    expect(field.y - (title.y + title.height)).toBeLessThan(60);
  });
});

test.describe('settings: shortcuts', () => {
  test('the recorder refuses keys the system already uses', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'keys');
    const before = await page.getByTestId('key-caps-reopenClosed').textContent();
    await page.getByTestId('key-btn-reopenClosed').click();
    await page.keyboard.press(`${MOD}+c`);
    await expect(page.getByTestId('key-warn')).toContainText('is Copy');
    await expect(page.getByTestId('key-caps-reopenClosed')).toHaveText(before!);
    await expect(page.getByTestId('key-btn-reopenClosed')).toHaveText('Record');
  });
});

test.describe('settings: typing mistakes show next to the field', () => {
  test('custom engine, Exceptions and Lists by address explain themselves under the field', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'search');
    await page.getByTestId('set-engine').selectOption('custom');
    await page.getByTestId('set-engine-custom').fill('nope');
    await page.getByTestId('set-engine-custom').press('Enter');
    await expect(page.getByTestId('engine-problem')).toContainText('https://');
    await expect(page.getByTestId('set-engine-custom')).toHaveAttribute('aria-invalid', 'true');
    await page.getByTestId('set-engine-custom').fill('https://x.example/?q=%s');
    await expect(page.getByTestId('engine-problem')).toHaveCount(0);
    await page.getByTestId('set-engine-custom').press('Enter');
    await expect(page.getByTestId('toast').last()).toContainText('saved');

    await openSettings(page, 'privacy');
    await page.getByTestId('shields-allow-input').fill('   ');
    await page.getByTestId('shields-allow-add').click();
    await expect(page.getByTestId('allow-problem')).toContainText('Type a site');
    await page.getByTestId('shields-advanced').click();
    await page.getByTestId('shields-custom-url').fill('ftp://nope');
    await page.getByTestId('shields-custom-add').click();
    await expect(page.getByTestId('custom-list-problem')).toContainText('https://');
  });
});

test.describe('settings: downloads', () => {
  test('a failed download says what happened in words', async ({ page }) => {
    await openApp(page);
    await hooks(page, 't.setDownloads(arg)', [{ id: 'dl-9', url: 'https://a.com/f.zip', name: 'f.zip', path: '', kind: 'file', state: 'failed', received: 0, total: 0, speed: 0, startedAt: 1, resumable: false, site: 'a.com', error: 'net::ERR_CONNECTION_RESET' }]);
    await page.getByTestId('btn-downloads').click();
    const status = page.getByTestId('download-dl-9').getByTestId('download-status');
    await expect(status).toContainText('The connection dropped');
    await expect(status).not.toContainText('net::');
  });
});

test.describe('settings: error style', () => {
  test('an empty Boost site asks in red text under a field that stays plain', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Alt+b`);
    await page.getByTestId('boost-new').click();
    await expect(page.getByRole('alert')).toHaveText('Type a site, like youtube.com.');
    expect(await page.getByTestId('boost-new-domain').evaluate((e) => getComputedStyle(e).boxShadow)).not.toContain('194, 48, 43');
    await expect(page.locator('.notice.danger')).toHaveCount(0);
  });
});

test.describe('settings: link routing input', () => {
  test('an empty or malformed site is flagged and not counted in Settings', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('Meta+t');
    await page.getByTestId('cb-input').fill('link routing');
    await page.keyboard.press('Enter');
    await page.getByTestId('route-add').click();
    await page.getByTestId('route-value').focus();
    await page.getByTestId('route-test').focus();
    await expect(page.getByTestId('route-problem')).toContainText('Type a site');
    await page.getByTestId('route-value').fill('spotify.com');
    await expect(page.getByTestId('route-problem')).toHaveCount(0);
    await page.getByTestId('route-value').fill('');
    await page.getByTestId('route-test').focus();
    await expect(page.getByTestId('route-problem')).toHaveCount(1);
    await page.getByRole('button', { name: 'Done' }).click();
    await openSettings(page, 'links');
    await expect(page.getByTestId('settings-open-routing')).toContainText('Add a rule');
  });
});

test.describe('settings: drilling in and back', () => {
  test('Esc and Done in Link routing and Boosts land back in Settings', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'links');
    await page.getByTestId('settings-open-routing').click();
    await expect(page.getByTestId('routing-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('routing-panel')).toHaveCount(0);
    await expect(page.getByTestId('settings-open-routing')).toBeVisible();
    await page.getByTestId('settings-open-routing').click();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('settings-open-routing')).toBeVisible();
    await openSettings(page, 'extensions');
    await page.getByTestId('settings-open-boosts').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('boosts-list')).toHaveCount(0);
    await expect(page.getByTestId('settings-open-boosts')).toBeVisible();
  });
});

test.describe('settings: history and counts', () => {
  test('clearing Today says so, and an empty History shows no count', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.keyboard.press(`${MOD}+Shift+h`);
    await expect(page.getByTestId('history-count')).toHaveText('1 page');
    await page.getByTestId('history-clear').click();
    await page.getByTestId(/history-clear-86400000/).click();
    await expect(page.getByTestId('toast').last()).toContainText('Cleared today’s history');
    await expect(page.getByTestId('history-empty')).toBeVisible();
    await expect(page.getByTestId('history-count')).toHaveCount(0);
  });
});

test.describe('settings: Boosts hint', () => {
  test('the empty state shows the real shortcut in Mac order', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.keyboard.press(`${MOD}+Alt+b`);
    await page.getByTestId('boost-delete').click();
    await expect(page.getByTestId('boosts-list')).toContainText('No Boosts yet');
    await expect(page.getByTestId('boosts-list').locator('.keys .kbd')).toHaveText(['⌥', '⌘', 'B']);
  });
});

test.describe('settings: one search field', () => {
  test('Shortcuts has no second search box; the Settings search filters the list', async ({ page }) => {
    await openApp(page);
    await openSettings(page, 'keys');
    await expect(page.getByRole('searchbox')).toHaveCount(1);
    await page.getByTestId('settings-search').fill('zoom');
    await expect(page.getByTestId('keys-list').locator('.key-row')).toHaveCount(3);
  });
});

test.describe('settings: downloads order', () => {
  test('your downloads come before the media on this page', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await hooks(page, 't.setDownloads(arg)', [{ id: 'dl-1', url: 'https://a.com/f.zip', name: 'f.zip', path: '/tmp/f.zip', kind: 'file', state: 'completed', received: 10, total: 10, speed: 0, startedAt: 1, resumable: false, site: 'a.com' }]);
    await page.getByTestId('btn-downloads').click();
    const row = (await page.getByTestId('download-dl-1').boundingBox())!;
    const media = (await page.getByTestId('page-media').boundingBox())!;
    expect(row.y).toBeLessThan(media.y);
  });
});

test.describe('settings: long download names', () => {
  test('a long name keeps its file type', async ({ page }) => {
    await openApp(page);
    const name = `${'A-very-long-file-name-that-never-seems-to-end-'.repeat(4)}.dmg`;
    await hooks(page, 't.setDownloads(arg)', [{ id: 'dl-1', url: 'https://a.com/f.dmg', name, path: '/tmp/f.dmg', kind: 'file', state: 'completed', received: 10, total: 10, speed: 0, startedAt: 1, resumable: false, site: 'a.com' }]);
    await page.getByTestId('btn-downloads').click();
    const ext = page.getByTestId('download-dl-1').locator('.dl-ext');
    await expect(ext).toHaveText('.dmg');
    await expect(ext).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('download-dl-1').locator('.dl-stem')).toHaveCSS('text-overflow', 'ellipsis');
  });
});
