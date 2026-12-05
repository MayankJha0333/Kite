// Prints the card, slot and webview rects and the page's own innerWidth. Run after `npm run build`.
import { _electron as electron } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const server = createServer((q, r) => { r.setHeader('content-type', q.url.endsWith('s.js') ? 'text/javascript' : 'text/html; charset=utf-8'); r.end(readFileSync(join(here, '../fixtures', q.url.endsWith('s.js') ? 's.js' : 'example.html'))); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const out = mkdtempSync(join(tmpdir(), 'probe-'));
await build({ entryPoints: [join(here, 'seed.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: join(out, 'seed.cjs'), logLevel: 'error' });
const { seedState } = (await import(join(out, 'seed.cjs'))).default ?? (await import(join(out, 'seed.cjs')));
writeFileSync(join(out, 'kite-data.json'), JSON.stringify(seedState(`http://example.com:${server.address().port}/`)));
const app = await electron.launch({ args: ['.', '--host-resolver-rules=MAP example.com 127.0.0.1'], cwd: root, env: { ...process.env, KITE_USER_DATA: out, KITE_TEST: '1', KITE_TEST_QUIET: '1' } });
const win = await app.firstWindow({ timeout: 40000 });
const logger = () => { window.__log = []; const t0 = performance.now(); const tick = () => { const w = document.querySelector('webview'); if (w) { const b = w.getBoundingClientRect(); const k = [b.x, b.y, b.width, b.height].join(); if (window.__log.at(-1)?.[1] !== k) window.__log.push([Math.round(performance.now() - t0), k]); } requestAnimationFrame(tick); }; tick(); };
await win.addInitScript(`(${logger})()`);
await win.reload();
if (!process.env.NOSIZE) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 80, y: 60, width: 1280, height: 800 }));
await win.locator('webview').first().waitFor({ state: 'attached' });
await new Promise((r) => setTimeout(r, 3000));
if (process.env.RECTS) console.log(await win.evaluate(() => { const out = []; const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map((n) => +n.toFixed(1)).join(','); }; for (const sel of document.querySelector('.sidebar') ? ['.sb-top','.sb-top .icon-btn','.url-pill','.favorites-zone','.space-header, .sb-space','.row','.sb-head','.sb-rule','.sb-clear','.row.new-tab','.sb-footer','.sb-footer .icon-btn','.sb-footer *'] : []) for (const e of document.querySelectorAll('.sidebar ' + sel.split(',')[0])) out.push(sel + ' ' + (e.getAttribute('aria-label') || e.getAttribute('data-title') || e.textContent.slice(0, 14)) + ' ' + r(e)); return out.join('\n'); }));
console.log(await win.evaluate(async () => {
  const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map((n) => +n.toFixed(1)).join(','); };
  const wv = document.querySelector('.surface-slot[data-visible] webview');
  return JSON.stringify({ card: r(document.querySelector('.stage > .card')), slot: r(document.querySelector('.surface-slot[data-visible]')), webview: r(wv), inner: await wv.executeJavaScript('innerWidth+"x"+innerHeight+" dpr"+devicePixelRatio+" h1:"+JSON.stringify(document.querySelector("h1,p")?.getBoundingClientRect())') });
}));
console.log(JSON.stringify(await win.evaluate(() => window.__log)));
const shot = async (n) => { await win.screenshot({ path: (process.env.PROBE_SHOT || '/tmp/probe') + n + '.png' }); };
console.log(await app.evaluate(({ BrowserWindow }) => JSON.stringify(BrowserWindow.getAllWindows()[0].getBounds())));
await shot('a');
{ const b64 = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')); (await import('node:fs')).writeFileSync((process.env.PROBE_SHOT || '/tmp/probe') + 'c.png', Buffer.from(b64, 'base64')); }
if (process.env.DETACH) {
  console.log(await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => `${w.getType()}:${w.debugger.isAttached()}`).join(' ')));
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().forEach((w) => { if (w.getType() === 'webview' && w.debugger.isAttached()) w.debugger.detach(); }));
  await new Promise((r) => setTimeout(r, 800));
  await shot('d');
}
if (process.env.EXP) {
  await win.evaluate((css) => { const st = document.createElement('style'); st.textContent = css; document.head.append(st); }, process.env.EXP);
  await new Promise((r) => setTimeout(r, 800));
  await shot('e');
}
if (process.env.NUDGE) {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 80, y: 60, width: 1281, height: 800 }));
  await new Promise((r) => setTimeout(r, 800));
  await shot('b');
}
await app.close(); server.close();
