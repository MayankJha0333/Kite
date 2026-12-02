// A short tour of the real desktop app, recorded as .webm by Playwright.
// Usage: npm run build && node scripts/shots/film.mjs <outdir>   (temporary profile)
import { _electron as electron } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? 'film';
mkdirSync(out, { recursive: true });
const app = await electron.launch({
  args: ['.', '--no-sandbox'],
  env: { ...process.env, KITE_USER_DATA: mkdtempSync(join(tmpdir(), 'kite-film-')), KITE_TEST: '1' },
  recordVideo: { dir: out, size: { width: 1440, height: 860 } },
});
const win = await app.firstWindow();
await win.waitForSelector('[data-testid=sidebar]');
await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1440, 860); w.center(); });
const video = win.video();
const open = async (url, settle) => {
  await win.keyboard.press('Meta+t');
  await win.keyboard.type(url, { delay: 45 });
  await win.keyboard.press('Enter');
  await win.waitForTimeout(settle);
};
const rows = () => win.locator('[data-testid=today-list] [data-testid^=row-]');
await win.waitForTimeout(600);
await open('news.ycombinator.com', 1500);
await open('en.wikipedia.org/wiki/Kite', 2000);
await win.getByTestId('btn-settings').click();
for (const id of ['midnight-ink', 'peach-fizz', 'sea-glass']) { await win.getByTestId(`preset-${id}`).click(); await win.waitForTimeout(700); }
await win.getByTestId('customize').getByTestId('sheet-close').click();
await win.keyboard.press('Meta+t');
await win.keyboard.type('news', { delay: 120 });
await win.waitForTimeout(900);
for (let i = 0; i < 3 && (await win.getByTestId('command-bar').count()); i++) { await win.keyboard.press('Escape'); await win.waitForTimeout(300); }
await rows().filter({ hasText: /Wikipedia/ }).first().click();
await rows().filter({ hasText: /Hacker News/ }).first().click({ button: 'right' });
await win.getByTestId('menu-split-with').click();
await win.waitForTimeout(1500);
await app.close();
console.log(await video.path());
