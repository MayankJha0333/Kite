import { expect, test, type ElectronApplication } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './harness';

const DEFAULT_IDS = Object.values({
  'uBlock Origin Lite': 'ddkjiahejlhfcafbddmgiahcphecmpfh',
  AdBlock: 'gighmmpiobklfepjocnamgkkbiglidom',
  'Dark Reader': 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
  Bitwarden: 'nngceckbapebfimnlniiiahkandclblb',
  '1Password': 'aeblfdkhhhdcdjpifhhbdiojplfjncoa',
  Vimium: 'dbepggeogbaibhgnhhndojpepiihcmeb',
  OneTab: 'chphlpgkkbolifaimnlloiipkdnihall',
  Momentum: 'laookkfknpbbblfpciffpaejjkokdgca',
  'Google Translate': 'aapbdbdomjkkjkaonfhkkikfgjllcleb',
  Grammarly: 'kbfnbcaeplbcioakkpcpgfkobkghlhen',
  Tampermonkey: 'dhdgffkkebhmkfjojejmpbldmpobfkfo',
  'Return YouTube Dislike': 'gebbhagfogifgggkldgodflihgfeippi',
  'Raindrop.io': 'ldgfbffkinooeloadekpmfoklnobpien',
  'Session Buddy': 'edacconmaakjimmfgnblocblbcdcpbko',
});
const wanted = process.env.KITE_STORE_SMOKE ?? '';
const IDS = wanted === '1' ? DEFAULT_IDS : wanted.split(',').filter(Boolean);
const BROKEN = /Uncaught TypeError|is not a function|Cannot read properties of (undefined|null)/;

let app: ElectronApplication;
let userData = '';
test.skip(!IDS.length, 'set KITE_STORE_SMOKE to install extensions from the Chrome Web Store');
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  ({ app, userData } = await launch(undefined, [], { KITE_TEST_QUIET: '1' }));
  await app.evaluate(({ session }) => {
    const g = globalThis as any;
    g.__workerErrors = [];
    session.fromPartition('persist:kite').serviceWorkers.on('console-message', (_e: unknown, d: { level: number; message: string; sourceUrl: string }) => {
      if (d.level >= 3) g.__workerErrors.push(`${d.sourceUrl}: ${d.message}`);
    });
  });
});
test.afterAll(async () => app?.close());

const main = <T>(code: string, arg?: unknown) => app.evaluate(async (_e, [c, a]) => new Function('t', 'arg', `return (async () => { ${c} })()`)((globalThis as any).__kiteTest, a), [code, arg] as const) as Promise<T>;

const visit = (url: string) =>
  app.evaluate(async ({ BrowserWindow, session }, u) => {
    const w = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { session: session.fromPartition('persist:kite'), sandbox: true, contextIsolation: true } });
    const errors: string[] = [];
    w.webContents.on('console-message', (e: any) => e.level === 'error' && errors.push(String(e.message)));
    await w.loadURL(u).catch((err: Error) => errors.push(err.message));
    await new Promise((r) => setTimeout(r, 2500));
    const nodes: number = await w.webContents.executeJavaScript('document.body ? document.body.querySelectorAll("*").length : 0').catch(() => 0);
    w.destroy();
    return { nodes, errors };
  }, url);

for (const storeId of IDS)
  test(`store extension ${storeId}: installs, starts and draws its pages`, async () => {
    test.setTimeout(120_000);
    await app.evaluate(() => ((globalThis as any).__workerErrors.length = 0));
    const preview = await main<{ token: string; name: string }>('return t.extensions().previewStore(arg)', storeId);
    await main('await t.extensions().confirm(arg)', preview.token);
    await new Promise((r) => setTimeout(r, 4000));
    const ext = (await main<{ id: string; storeId?: string; error?: string }[]>('return t.extensions().list()')).find((x) => x.storeId === storeId)!;
    expect(ext.error, preview.name).toBeUndefined();
    for (const which of ['popup', 'options', 'newtab']) {
      const url = await main<string | null>(`return t.extensions().pageUrl(arg, "${which}")`, ext.id);
      if (!url) continue;
      const page = await visit(url);
      expect(page.nodes, `${preview.name} ${which}`).toBeGreaterThan(2);
      expect(page.errors.filter((m) => BROKEN.test(m)), `${preview.name} ${which}`).toEqual([]);
    }
    const workerErrors: string[] = await app.evaluate(() => (globalThis as any).__workerErrors.slice());
    expect(workerErrors.filter((m) => BROKEN.test(m)), preview.name).toEqual([]);
    await main('await t.extensions().remove(arg)', ext.id);
  });

test('an older store extension updates to the store’s current version', async () => {
  test.setTimeout(120_000);
  const preview = await main<{ token: string; version: string }>('return t.extensions().previewStore(arg)', IDS[0]);
  await main('await t.extensions().confirm(arg)', preview.token);
  const manifest = join(userData, 'extensions', IDS[0], 'manifest.json');
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), version: '0.0.1' }));
  expect(await main('return t.extensions().checkUpdates()')).toEqual({ updated: 1, waiting: 0, failed: 0 });
  expect(JSON.parse(readFileSync(manifest, 'utf8')).version).toBe(preview.version);
  const [ext] = await main<{ error?: string }[]>('return t.extensions().list()');
  expect(ext.error).toBeUndefined();
  await main('await t.extensions().remove(arg)', IDS[0]);
});
