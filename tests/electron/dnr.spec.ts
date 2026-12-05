// declarativeNetRequest in the real app: a rule file from an extension's manifest blocks, redirects
// and rewrites real requests of a page. The rules are handed to Kite's request pipeline directly
// (network.dnr.load); that extensions.ts calls the same function for every loaded extension is
// covered by the extension tests once the lead has wired it.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, MOD } from './harness';

let server: Server;
let port = 0;
const seen: { path: string; headers: Record<string, string | string[] | undefined> }[] = [];
let app: ElectronApplication;
let win: Page;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? '/';
    seen.push({ path, headers: req.headers });
    const send = (type: string, body: string, extra: Record<string, string> = {}) => {
      res.writeHead(200, { 'content-type': type, 'content-length': String(Buffer.byteLength(body)), ...extra });
      res.end(body);
    };
    if (path.startsWith('/page'))
      return send(
        'text/html',
        `<!doctype html><title>DNR Page</title>
         <script src="/dnr-blocked.js" onerror="document.documentElement.dataset.blocked='yes'"></script>
         <script src="/dnr-moved.js"></script>
         <script src="/dnr-plain.js"></script>
         <script>fetch('/dnr-echo').then((r) => { document.documentElement.dataset.header = r.headers.get('x-added') || 'none'; });</script>`,
      );
    if (path.startsWith('/dnr-blocked.js')) return send('text/javascript', `document.documentElement.dataset.blocked = 'ran'`);
    if (path.startsWith('/dnr-moved.js')) return send('text/javascript', `document.documentElement.dataset.moved = 'original'`);
    if (path.startsWith('/dnr-target.js')) return send('text/javascript', `document.documentElement.dataset.moved = 'redirected'`);
    if (path.startsWith('/dnr-plain.js')) return send('text/javascript', `document.documentElement.dataset.plain = 'ran'`);
    if (path.startsWith('/dnr-echo')) return send('text/plain', 'echo', { 'access-control-allow-origin': '*' });
    send('text/html', '<!doctype html><title>Plain</title>');
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  port = (server.address() as { port: number }).port;
  ({ app, win } = await launch(undefined, [], { KITE_TEST_QUIET: '1' }));
});
test.afterAll(async () => {
  await app?.close();
  server.close();
});

async function inPage<T = unknown>(code: string): Promise<T> {
  return win.evaluate((js) => {
    const wv = [...document.querySelectorAll('webview')].find((w) => (w as HTMLElement).dataset.visible === 'true') as unknown as { executeJavaScript(c: string): Promise<unknown> };
    return wv.executeJavaScript(js);
  }, code) as Promise<T>;
}

test('declarativeNetRequest: a static ruleset blocks, redirects and adds a header on a real page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kite-dnr-ext-'));
  mkdirSync(join(dir, 'ext'));
  const rule = (id: number, action: unknown, condition: unknown) => ({ id, priority: 1, action, condition });
  writeFileSync(join(dir, 'ext', 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Fixture', version: '1', declarative_net_request: { rule_resources: [{ id: 'r', enabled: true, path: 'r.json' }] } }));
  writeFileSync(
    join(dir, 'ext', 'r.json'),
    JSON.stringify([
      rule(1, { type: 'block' }, { urlFilter: '/dnr-blocked.js', resourceTypes: ['script'] }),
      rule(2, { type: 'redirect', redirect: { url: `http://127.0.0.1:${port}/dnr-target.js` } }, { urlFilter: '/dnr-moved.js', resourceTypes: ['script'] }),
      rule(3, { type: 'modifyHeaders', requestHeaders: [{ header: 'x-from-dnr', operation: 'set', value: 'yes' }], responseHeaders: [{ header: 'x-added', operation: 'set', value: 'by-rule' }] }, { urlFilter: '/dnr-echo', resourceTypes: ['xmlhttprequest'] }),
    ]),
  );
  await app.evaluate(
    async ({ session }, [path, data]) => {
      const t = (globalThis as any).__kiteTest;
      await t.network().dnr.load(session.fromPartition('persist:kite'), { id: 'dnrfixturednrfixturednrfixture12', path, version: '1', dataDir: data });
    },
    [join(dir, 'ext'), join(dir, 'data')] as const,
  );

  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(`http://127.0.0.1:${port}/page`);
  await win.getByTestId('cb-input').press('Enter');
  await expect.poll(() => inPage('document.title'), { timeout: 15000 }).toBe('DNR Page');
  await expect.poll(() => inPage('document.documentElement.dataset.plain'), { timeout: 10000 }).toBe('ran');
  // blocked: the browser reported an error and the server never saw the request
  expect(await inPage('document.documentElement.dataset.blocked')).toBe('yes');
  expect(seen.some((r) => r.path.startsWith('/dnr-blocked.js'))).toBe(false);
  // redirected to the other script
  expect(await inPage('document.documentElement.dataset.moved')).toBe('redirected');
  expect(seen.some((r) => r.path.startsWith('/dnr-moved.js'))).toBe(false);
  // request header added on the way out, response header added on the way in
  await expect.poll(() => inPage('document.documentElement.dataset.header')).toBe('by-rule');
  expect(seen.find((r) => r.path.startsWith('/dnr-echo'))?.headers['x-from-dnr']).toBe('yes');
});
