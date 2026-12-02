// The README and landing-page pictures, taken from the real desktop app (real websites).
// Usage: npm run build && node scripts/shots/docs.mjs <outdir> [--video]
// Uses a temporary profile; your own data is never touched.
import { _electron as electron } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? 'docs-shots';
const withVideo = process.argv.includes('--video');
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'kite-docs-'));
const app = await electron.launch({
  args: ['.', '--no-sandbox'],
  env: { ...process.env, KITE_USER_DATA: dir, KITE_TEST: '1' },
  ...(withVideo ? { recordVideo: { dir: join(out, 'video'), size: { width: 1440, height: 900 } } } : {}),
});
const win = await app.firstWindow();
await win.waitForSelector('[data-testid=sidebar]');
await app.evaluate(({ BrowserWindow }) => {
  const w = BrowserWindow.getAllWindows()[0];
  w.setContentSize(1440, 900);
  w.center();
});
await win.waitForTimeout(800);

const shot = async (name) => {
  await win.waitForTimeout(700);
  await win.screenshot({ path: join(out, `${name}.jpg`), type: 'jpeg', quality: 82 });
  console.log('shot', name);
};
const open = async (url, settle = 3500) => {
  await win.keyboard.press('Meta+t');
  await win.fill('[data-testid=cb-input]', url);
  await win.press('[data-testid=cb-input]', 'Enter');
  await win.waitForTimeout(settle);
};
const look = async (id) => {
  const panel = win.getByTestId('customize');
  if (!(await panel.count())) await win.getByTestId('btn-settings').click();
  await win.getByTestId(`preset-${id}`).scrollIntoViewIfNeeded();
  await win.getByTestId(`preset-${id}`).click();
  await win.waitForTimeout(400);
};
const closeLook = async () => {
  if (await win.getByTestId('customize').count()) await win.getByTestId('customize').getByTestId('sheet-close').click();
  await win.waitForTimeout(300);
};
const rows = () => win.locator('[data-testid=today-list] [data-testid^=row-]');

// Real tabs; the last one opened is the one on screen.
await open('news.ycombinator.com');
await open('github.com/electron/electron');
await open('developer.mozilla.org');
await open('en.wikipedia.org/wiki/Kite', 5000);
// Favorites: the three older tabs (the row after the newest, three times).
for (let i = 0; i < 3; i++) {
  await rows().nth(1).click({ button: 'right' });
  await win.getByTestId('menu-favorite').click();
  await win.waitForTimeout(300);
}
// A few more open tabs for the sidebar.
await open('stackoverflow.com', 2500);
await open('python.org', 2500);
await rows().filter({ hasText: /Kite/ }).first().click();
await win.waitForTimeout(1500);

// 1. hero (light) and browsing (dark)
await look('sea-glass'); await closeLook();
await shot('hero');
await look('midnight-ink'); await closeLook();
await shot('browsing');

// 2. command bar with autocomplete
await look('peach-fizz'); await closeLook();
await win.keyboard.press('Meta+t');
await win.keyboard.type('git', { delay: 90 });
await shot('command-bar');
for (let i = 0; i < 3 && (await win.getByTestId('command-bar').count()); i++) { await win.keyboard.press('Escape'); await win.waitForTimeout(300); }

// 3. customize panel, Look section with the Looks grid
await look('lilac-mist');
await win.getByTestId('looks-grid').scrollIntoViewIfNeeded();
await shot('customize');
await closeLook();

// 4. home page: favorites and widgets
await win.getByTestId('btn-new-tab').click();
await win.waitForTimeout(800);
await look('dawn');
for (const k of ['clock', 'todo', 'note']) {
  await win.getByTestId('cz-widget-add').click();
  await win.getByTestId(`cz-add-${k}`).click();
  await win.waitForTimeout(250);
  if (k === 'todo') {
    const t = win.locator('input[data-testid^="wg-todo-input-"]');
    for (const s of ['Fly the kite', 'Read the news']) { await t.fill(s); await win.keyboard.press('Enter'); }
  }
  if (k === 'note') await win.locator('textarea[data-testid^="wg-note-"]').fill('Pick up lemons.\nBook the train.');
}
await closeLook();
await win.getByTestId('start-input').focus().catch(() => {});
await shot('home-favorites');

// 5. split view: two real pages
await look('aurora-veil'); await closeLook();
await rows().filter({ hasText: /Wikipedia/ }).first().click();
await win.waitForTimeout(800);
await rows().filter({ hasText: /Newest Questions/ }).first().click({ button: 'right' });
await win.getByTestId('menu-split-with').click().catch(() => console.log('no menu-split-with'));
await win.waitForTimeout(1500);
await shot('split-view');

await app.close();
