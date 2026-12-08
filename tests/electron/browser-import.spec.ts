// Importing from another browser in the real app, from a fake Brave profile in a temp folder.
// The Keychain is never touched: KITE_IMPORT_KEY stands in for the browser's password, and
// KITE_IMPORT_ROOT points at the fake data. Extensions are left out (they need the network).

import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { createCipheriv, createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deriveKey } from '../../src/main/browserImport/crypto';
import { atIndex, inWindow, navigation, selected, snss } from '../fixtures/snss';
import { launch, MOD } from './harness';

const PASSWORD = 'fake-brave-keychain-password';
const KEY = deriveKey(PASSWORD);
const seal = (plain: Buffer) => {
  const c = createCipheriv('aes-128-cbc', KEY, Buffer.alloc(16, 0x20));
  return Buffer.concat([Buffer.from('v10'), c.update(plain), c.final()]);
};
const chromeMicros = (ms: number) => BigInt(ms + 11_644_473_600_000) * 1000n;

function buildFakeBrave(): string {
  const root = mkdtempSync(join(tmpdir(), 'kite-import-root-'));
  const brave = join(root, 'BraveSoftware', 'Brave-Browser');
  const profile = join(brave, 'Default');
  mkdirSync(join(profile, 'Sessions'), { recursive: true });
  mkdirSync(join(profile, 'Network'), { recursive: true });
  writeFileSync(join(brave, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Person 1' } } } }));
  const url = (name: string, u: string) => ({ type: 'url', name, url: u });
  writeFileSync(join(profile, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { children: [url('Fake Bookmark One', 'https://bookmark-one.test/'), { type: 'folder', name: 'Reading', children: [url('Fake Bookmark Two', 'https://bookmark-two.test/')] }] }, other: { children: [] } } }));
  writeFileSync(join(profile, 'Preferences'), JSON.stringify({ default_search_provider_data: { template_url_data: { short_name: 'Fake Search', url: 'https://fake-search.test/find?q={searchTerms}&{google:RLZ}' } } }));
  writeFileSync(join(profile, 'Sessions', 'Session_13300000000000000'), snss(inWindow(1, 1), atIndex(1, 0), navigation(1, 0, 'https://open-tab-one.test/', 'Fake Open Tab One'), selected(1, 0), inWindow(1, 2), atIndex(2, 1), navigation(2, 0, 'https://open-tab-two.test/', 'Fake Open Tab Two'), selected(2, 0)));

  const history = new DatabaseSync(join(profile, 'History'));
  history.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER)');
  const addUrl = history.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time) VALUES (?, ?, ?, ?)');
  addUrl.run('https://history-one.test/', 'Fake History One', 4, chromeMicros(Date.now() - 3_600_000));
  addUrl.run('https://history-two.test/', 'Fake History Two', 1, chromeMicros(Date.now() - 7_200_000));
  addUrl.run('chrome://settings/', 'Not a web page', 1, chromeMicros(Date.now()));
  history.close();

  const logins = new DatabaseSync(join(profile, 'Login Data'));
  logins.exec('CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER)');
  const addLogin = logins.prepare('INSERT INTO logins VALUES (?, ?, ?, ?)');
  addLogin.run('https://login-one.test/signin', 'ada', seal(Buffer.from('pw-one')), 0);
  addLogin.run('https://login-two.test/', 'grace', seal(Buffer.from('pw-two')), 0);
  addLogin.run('https://never.test/', '', seal(Buffer.from('x')), 1);
  logins.close();

  const cookies = new DatabaseSync(join(profile, 'Network', 'Cookies'));
  cookies.exec('CREATE TABLE meta (key TEXT UNIQUE NOT NULL, value TEXT); INSERT INTO meta VALUES (\'version\', \'24\')');
  cookies.exec('CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, has_expires INTEGER, is_persistent INTEGER)');
  const addCookie = cookies.prepare('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const host = '.cookie-site.test';
  const sealed = seal(Buffer.concat([createHash('sha256').update(host).digest(), Buffer.from('signed-in-token')]));
  addCookie.run(host, 'sid', '', sealed, '/', chromeMicros(Date.now() + 86_400_000), 1, 1, 1, 1, 1);
  addCookie.run(host, 'old', '', sealed, '/', chromeMicros(Date.now() - 86_400_000), 1, 1, 1, 1, 1);
  cookies.close();
  return root;
}

let app: ElectronApplication;
let win: Page;
let userData = '';

test.beforeAll(async () => {
  const root = buildFakeBrave();
  ({ app, win, userData } = await launch(undefined, [], { KITE_TEST_QUIET: '1', KITE_IMPORT_ROOT: root, KITE_IMPORT_KEY: PASSWORD }));
});
test.afterAll(async () => {
  await app?.close();
});

const savedState = () => JSON.parse(readFileSync(join(userData, 'kite-data.json'), 'utf8'));

test('imports a fake Brave profile: bookmarks, tabs, history, search, logins and passwords', async () => {
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill('import from another browser');
  await win.getByTestId('cb-input').press('Enter');
  await expect(win.getByTestId('import-browser')).toBeVisible();

  const profile = win.getByTestId('import-browser-profile');
  await expect(profile).toHaveCount(1);
  await expect(profile).toContainText('Brave · Person 1');
  await expect(profile).toContainText('2 bookmarks');
  await expect(profile).toContainText('2 open tabs');
  await expect(profile).toContainText('2 history');
  await expect(profile).toContainText('2 saved passwords');
  for (const k of ['bookmarks', 'tabs', 'history', 'passwords', 'cookies', 'search']) await expect(win.getByTestId(`import-kind-${k}`).locator('input')).toBeChecked();
  await expect(win.getByTestId('import-kind-extensions')).toHaveCount(0); // none in the fake profile

  await win.getByTestId('import-browser-run').click();
  await expect(win.getByTestId('toast').filter({ hasText: 'Imported from Brave' })).toContainText('2 passwords');
  await expect(win.getByTestId('toast').filter({ hasText: 'Imported from Brave' })).toContainText('1 login');

  // The sidebar: one bookmarks folder (pinned), the open tabs (Today).
  await expect(win.locator('.folder-row[data-title="Brave bookmarks"]')).toHaveCount(1);
  await expect(win.getByTestId('today-list')).toContainText('Fake Open Tab One');
  await expect(win.getByTestId('today-list')).toContainText('Fake Open Tab Two');

  await expect.poll(() => savedState().history?.map((h: { url: string }) => h.url).sort(), { timeout: 10_000 }).toEqual(['https://history-one.test/', 'https://history-two.test/']);
  const s = savedState();
  expect(s.settings.searchEngine).toBe('https://fake-search.test/find?q=%s');
  expect(s.settings.searchEngineChosen).toBe(true);
  const folder = Object.values(s.items as Record<string, { kind: string; title: string; children?: string[] }>).find((i) => i.kind === 'folder' && i.title === 'Brave bookmarks')!;
  expect(folder.children).toHaveLength(2);

  // The login cookie is in Kite's cookie jar; the expired one is not.
  const cookies = await app.evaluate(async ({ session }) => (await session.fromPartition('persist:kite').cookies.get({ domain: 'cookie-site.test' })).map((c) => ({ name: c.name, value: c.value })));
  expect(cookies).toEqual([{ name: 'sid', value: 'signed-in-token' }]);

  // The saved passwords are in the vault (the blocked "never save" row is not).
  const saved = await app.evaluate(() => (globalThis as any).__kiteTest.vault().all().map((e: any) => `${e.origin} ${e.username} ${e.password}`).sort());
  expect(saved).toEqual(['https://login-one.test ada pw-one', 'https://login-two.test grace pw-two']);
});
