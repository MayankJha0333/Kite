// Real-app checks for the Arc foundation: a dark Space shows its pages dark, and SF Symbols come from macOS.
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInitialState } from '../../src/shared/defaults';
import { launch, MOD, startSite } from './harness';

let app: ElectronApplication;
let win: Page;
let site: Awaited<ReturnType<typeof startSite>>;

test.beforeAll(async () => {
  site = await startSite();
  const userData = mkdtempSync(join(tmpdir(), 'kite-arc-'));
  const state = createInitialState();
  state.spaces[0].theme = { ...state.spaces[0].theme, mode: 'dark' };
  writeFileSync(join(userData, 'kite-data.json'), JSON.stringify(state));
  ({ app, win } = await launch(userData, [], { KITE_TEST_QUIET: '1' }));
});
test.afterAll(async () => {
  await app?.close();
  site?.server.close();
});

const inPage = <T>(js: string) =>
  win.evaluate((code) => {
    const wv = [...document.querySelectorAll('webview')].find((w) => (w as HTMLElement).dataset.visible === 'true') as unknown as { executeJavaScript(c: string): Promise<unknown> };
    return wv.executeJavaScript(code);
  }, js) as Promise<T>;
const DARK = `matchMedia('(prefers-color-scheme: dark)').matches`;

test('a page in a dark Space sees prefers-color-scheme: dark, also after it navigates', async () => {
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(site.url('/'));
  await win.getByTestId('cb-input').press('Enter');
  await expect.poll(() => inPage<boolean>(DARK).catch(() => null), { timeout: 15000 }).toBe(true);
  await inPage('location.href = "/article"');
  await expect.poll(() => inPage<string>(`document.title + "|" + ${DARK}`).catch(() => ''), { timeout: 15000 }).toMatch(/^Article on .*\|true$/);
});

test('an SF Symbol is drawn by macOS at 2x, and a missing one is null', async () => {
  test.skip(process.platform !== 'darwin', 'SF Symbols are macOS only');
  const r = await win.evaluate(async () => {
    const k = window.kite!;
    const got = await k.sfSymbol({ name: 'arrow.clockwise', size: 16, weight: 'medium', scale: 'medium' });
    const none = await k.sfSymbol({ name: 'no.such.symbol', size: 16, weight: 'medium', scale: 'medium' });
    if (!got) return { none, got };
    const img = new Image();
    img.src = got.url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const x = c.getContext('2d')!;
    x.drawImage(img, 0, 0);
    const px = x.getImageData(0, 0, c.width, c.height).data;
    let ink = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i] > 128) ink++;
    return { none, w: got.width, h: got.height, pw: img.naturalWidth, ph: img.naturalHeight, ink };
  });
  expect(r.none).toBeNull();
  expect(r.pw).toBe(r.w! * 2);
  expect(r.ph).toBe(r.h! * 2);
  expect(r.ink).toBeGreaterThan(30);
});

test('short symbol names (tagged NSString pointers) draw without crashing the app', async () => {
  test.skip(process.platform !== 'darwin', 'SF Symbols are macOS only');
  const names = ['xmark', 'link', 'plus', 'arrow.left', 'arrow.right', 'arrow.clockwise', 'sidebar.left', 'magnifyingglass', 'info.circle', 'square.split.2x1', 'arrow.up.left.and.arrow.down.right'];
  const drawn = await win.evaluate(async (list) => {
    const out: Record<string, number> = {};
    for (const name of list) out[name] = (await window.kite!.sfSymbol({ name, size: 15, weight: 'semibold', scale: 'medium' }))?.width ?? 0;
    return out;
  }, names);
  for (const name of names) expect(drawn[name], name).toBeGreaterThan(0);
  // The app is still up and answering.
  expect(await win.evaluate(() => document.readyState)).toBe('complete');
});
