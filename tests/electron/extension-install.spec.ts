// Installing extension packages in the real app: checked and unpacked in a process of their own.

import { expect, test, type ElectronApplication } from '@playwright/test';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { extensionIdOf } from '../../src/main/crx';
import { makeCrx, signer } from '../fixtures/makeCrx';
import { launch } from './harness';

let app: ElectronApplication;
let userData = '';
const files = mkdtempSync(join(tmpdir(), 'kite-crx-'));
const publisher = signer();
const manifest = strToU8(JSON.stringify({ manifest_version: 3, name: 'Signed', version: '1.0', action: { default_popup: 'popup.html' } }));
const small = zipSync({ 'manifest.json': manifest, 'popup.html': strToU8('<title>hi</title>') });
/** 300 MB that barely compresses, so unpacking it takes a while. */
const big = () => {
  const block = new Uint8Array(randomBytes(5 * 1024 * 1024));
  return zipSync({ 'manifest.json': manifest, ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`data/${i}.bin`, [block, { level: 0 }] as const])) } as Parameters<typeof zipSync>[0]);
};

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  ({ app, userData } = await launch(undefined, [], { KITE_TEST_QUIET: '1' }));
});
test.afterAll(async () => app?.close());

const main = <T>(code: string, arg?: unknown) => app.evaluate(async (_e, [c, a]) => new Function('t', 'arg', `return (async () => { ${c} })()`)((globalThis as any).__kiteTest, a), [code, arg] as const) as Promise<T>;
const save = (name: string, data: Uint8Array) => {
  writeFileSync(join(files, name), data);
  return join(files, name);
};
const tryFile = (path: string) => main<{ token?: string; name?: string; error?: string }>('return t.extensions().previewFile(arg).catch((e) => ({ error: e.message }))', path);
const staged = () => readdirSync(join(userData, 'extensions', '.staging'));
const unpackers = () => app.evaluate(({ app: a }) => a.getAppMetrics().filter((m) => m.name === 'Kite Extension Unpacker').map((m) => m.pid));

test('a signed .crx installs and loads, and its unpacker process goes away', async () => {
  const preview = await tryFile(save('good.crx', makeCrx(small, [publisher])));
  expect(preview).toMatchObject({ name: 'Signed' });
  await main('await t.extensions().confirm(arg)', preview.token);
  const [ext] = await main<{ id: string; enabled: boolean; error?: string }[]>('return t.extensions().list()');
  expect(ext).toMatchObject({ enabled: true });
  expect(ext.error).toBeUndefined();
  await main('await t.extensions().remove(arg)', ext.id);
  expect(staged()).toEqual([]);
  await expect.poll(unpackers).toEqual([]);
});

test('a changed, unsigned or damaged package is refused with a reason and leaves nothing behind', async () => {
  const changed = makeCrx(small, [publisher]);
  changed[changed.length - 40] ^= 1;
  expect(await tryFile(save('changed.crx', changed))).toEqual({ error: 'This extension was changed after it was signed, so it wasn’t added.' });
  expect(await tryFile(save('wrong.crx', makeCrx(small, [signer()], publisher.publicKey)))).toEqual({ error: 'This extension isn’t signed by its publisher, so it wasn’t added.' });
  expect(await tryFile(save('cut.zip', small.subarray(0, small.length - 30)))).toEqual({ error: 'This extension file is damaged.' });
  expect(await tryFile(save('page.crx', strToU8('<html>an error page</html>')))).toEqual({ error: 'This file isn’t a Chrome extension (.crx or .zip).' });
  expect(staged()).toEqual([]);
});

test('a download the Chrome Web Store didn’t sign is refused', async () => {
  const path = save('fake-store.crx', makeCrx(small, [publisher]));
  await app.evaluate(({ net }, p) => {
    const g = globalThis as any;
    g.__realFetch = net.fetch;
    net.fetch = (async () => new Response(process.getBuiltinModule('node:fs').readFileSync(p))) as typeof net.fetch;
  }, path);
  const ask = (id: string) => main<{ error?: string }>('return t.extensions().previewStore(arg).catch((e) => ({ error: e.message }))', id);
  try {
    expect(await ask(extensionIdOf(publisher.publicKey))).toEqual({ error: 'This extension isn’t signed by the Chrome Web Store, so it wasn’t added.' });
    expect(await ask('a'.repeat(32))).toEqual({ error: 'The Chrome Web Store sent a different extension than the one you asked for, so it wasn’t added.' });
  } finally {
    await app.evaluate(({ net }) => void (net.fetch = (globalThis as any).__realFetch));
  }
  expect(staged()).toEqual([]);
});

test('Kite stays responsive while a 300 MB package unpacks, and survives its unpacker dying', async () => {
  test.setTimeout(120_000);
  const path = save('big.crx', makeCrx(big(), [publisher]));
  const run = await main<{ longest: number; took: number; token: string }>(
    `let last = performance.now(), longest = 0;
     const timer = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5);
     const start = performance.now();
     const { token } = await t.extensions().previewFile(arg);
     clearInterval(timer);
     return { longest, took: performance.now() - start, token };`,
    path,
  );
  console.log(`unpacked in ${Math.round(run.took)} ms; the main process was never busy for more than ${Math.round(run.longest)} ms`);
  expect(run.longest).toBeLessThan(500);
  await main('t.extensions().cancel(arg)', run.token);

  const result = tryFile(path);
  await expect.poll(async () => (await unpackers()).length, { intervals: [10] }).toBe(1);
  process.kill((await unpackers())[0], 'SIGKILL');
  expect(await result).toEqual({ error: 'This extension couldn’t be unpacked.' });
  expect(staged()).toEqual([]);
  expect(await tryFile(save('again.crx', makeCrx(small, [publisher])))).toMatchObject({ name: 'Signed' });
});
