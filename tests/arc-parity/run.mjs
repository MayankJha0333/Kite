// Arc-parity baseline harness. Launches the built Kite quietly (no focus steal), puts it in each state shown in
// reference/*.png, captures it, and diffs it against Arc. See README.md.
//   env -u ELECTRON_RUN_AS_NODE node tests/arc-parity/run.mjs [--only 11-page,20-peek] [--out DIR] [--scoreboard FILE] [--tol 6]
import { _electron as electron } from '@playwright/test';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const argv = process.argv.slice(2);
const opt = (name, d) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : d);
const outDir = resolve(opt('--out', join(here, 'out')));
const only = opt('--only', '') ? opt('--only', '').split(',') : null;
const tol = opt('--tol', '6');
const scoreboardPath = opt('--scoreboard', join(outDir, 'scoreboard.md'));
const want = (s) => !only || only.includes(s);
mkdirSync(join(outDir, 'kite'), { recursive: true });

// ---- the offline web: example.com, iana.org and arc.net, all served from fixtures/ --------------------------
const fx = (p) => join(here, 'fixtures', p);
const types = { '.css': 'text/css', '.svg': 'image/svg+xml', '.js': 'text/javascript', '.ttf': 'font/ttf', '.html': 'text/html' };
const server = createServer((req, res) => {
  const host = (req.headers.host ?? '').split(':')[0];
  const path = (req.url ?? '/').split('?')[0];
  const send = (file, type) => { res.setHeader('content-type', type ?? types[extname(file)] ?? 'application/octet-stream'); res.end(readFileSync(file)); };
  if (host === 'example.com') return path === '/s.js' ? send(fx('s.js')) : send(fx('example.html'), 'text/html; charset=utf-8');
  if (host.endsWith('iana.org')) {
    if (path.startsWith('/static/')) {
      const file = fx('iana' + path.replace(/\.[0-9a-f]{12}(?=\.)/, ''));
      return existsSync(file) ? send(file) : (res.statusCode = 404, res.end());
    }
    return send(fx('iana.html'), 'text/html; charset=utf-8');
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(readFileSync(fx('arc.html')));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const EXAMPLE = `http://example.com:${port}/`;
const IANA = `http://www.iana.org:${port}/help/example-domains`;
const ARC = `http://arc.net:${port}/welcome`;

// ---- the seeded profile -------------------------------------------------------------------------------
await build({ entryPoints: [join(here, 'tools/seed.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: join(outDir, 'seed.cjs'), logLevel: 'error' });
const { seedState } = (await import(join(outDir, 'seed.cjs'))).default ?? (await import(join(outDir, 'seed.cjs')));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MOD = 'Meta';
const results = [];

async function launch() {
  const userData = mkdtempSync(join(tmpdir(), 'kite-parity-'));
  writeFileSync(join(userData, 'kite-data.json'), JSON.stringify(seedState(EXAMPLE)));
  const app = await electron.launch({
    args: ['.', '--host-resolver-rules=MAP example.com 127.0.0.1, MAP arc.net 127.0.0.1, MAP www.iana.org 127.0.0.1'],
    cwd: root,
    env: { ...process.env, KITE_USER_DATA: userData, KITE_TEST: '1', KITE_TEST_QUIET: '1' },
  });
  const win = await app.firstWindow({ timeout: 45000 });
  await win.waitForSelector('[data-testid=sidebar]');
  return { app, win };
}

/** Sets a window's size in points (Kite's title bar is inset, so content == window). */
const sizeWindow = (app, w, h, little) =>
  app.evaluate(({ BrowserWindow }, a) => {
    const wins = BrowserWindow.getAllWindows();
    const win = a.little ? wins.find((x) => x.webContents.getURL().includes('mode=little')) : wins.find((x) => !x.webContents.getURL().includes('mode=little'));
    win.setMinimumSize(100, 100);
    win.setBounds({ x: 80 + (a.little ? 400 : 0), y: 60, width: a.w, height: a.h });
  }, { w, h, little });

async function capture(page, state) {
  const file = join(outDir, 'kite', `${state}.png`);
  // The window's own compositor output (what a person sees). Playwright's page.screenshot goes through CDP, which draws a
  // <webview> guest ~118 pt right of where it really is (the page is laid out and shown correctly; only that capture path is off).
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === url).webContents.capturePage()).toPNG().toString('base64'), page.url());
  writeFileSync(file, Buffer.from(png, 'base64'));
  const dims = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]).toString().match(/\d+/g);
  console.log(`captured ${state} (${dims[dims.length - 2]}x${dims[dims.length - 1]})`);
}

// ---- the states ---------------------------------------------------------------------------------------
const skipped = [];
const { app, win } = await launch();
try {
  await sizeWindow(app, 1280, 800, false);
  await win.waitForFunction(() => innerWidth === 1280, null, { timeout: 5000 }).catch(() => {});
  console.log('viewport', await win.evaluate(() => `${innerWidth}x${innerHeight}@${devicePixelRatio}`));
  await win.locator('webview').first().waitFor({ state: 'attached', timeout: 15000 });
  await sleep(2500);
  await win.mouse.move(700, 400);
  await sleep(400);
  if (want('11-page')) await capture(win, '11-page');

  const row = win.locator('[data-testid^="row-"][data-title="Getting Started"]');
  const rowBox = await row.boundingBox();
  if (want('12-hover-row') || want('13-row-menu')) {
    if (!rowBox) skipped.push(['12-hover-row, 13-row-menu', 'Getting Started row not found']);
    else {
      await win.mouse.move(rowBox.x + rowBox.width / 2, rowBox.y + rowBox.height / 2);
      await sleep(500);
      if (want('12-hover-row')) await capture(win, '12-hover-row');
      if (want('13-row-menu')) {
        await win.mouse.click(rowBox.x + 90, rowBox.y + rowBox.height / 2, { button: 'right' });
        await win.getByTestId('context-menu').waitFor({ timeout: 4000 }).catch(() => {});
        await sleep(500);
        await capture(win, '13-row-menu');
        await win.keyboard.press('Escape');
        await sleep(300);
      }
      await win.mouse.move(700, 400);
    }
  }

  if (want('17-cmdbar-empty') || want('18-cmdbar-query')) {
    await win.keyboard.press(`${MOD}+t`);
    await win.getByTestId('cb-input').waitFor({ timeout: 4000 });
    await sleep(700);
    if (want('17-cmdbar-empty')) await capture(win, '17-cmdbar-empty');
    await win.getByTestId('cb-input').fill('exa');
    await sleep(700);
    if (want('18-cmdbar-query')) await capture(win, '18-cmdbar-query');
    await win.keyboard.press('Escape');
    await sleep(500);
  }

  if (want('14-sidebar-hidden') || want('15-sidebar-peekout')) {
    await win.keyboard.press(`${MOD}+s`);
    await win.mouse.move(700, 400);
    await sleep(900);
    if (want('14-sidebar-hidden')) await capture(win, '14-sidebar-hidden');
    if (want('15-sidebar-peekout')) {
      await win.mouse.move(3, 300);
      await win.mouse.move(2, 400);
      await sleep(1000);
      await capture(win, '15-sidebar-peekout');
      await win.mouse.move(900, 400);
      await sleep(500);
    }
    await win.keyboard.press(`${MOD}+s`);
    await sleep(700);
  }

  if (want('20-peek')) {
    // Peek opens from a shift-click on a link. The fixture page has none, so one is added for a moment.
    const wv = win.locator('.surface-slot[data-visible] webview');
    await wv.evaluate((el, href) => el.executeJavaScript(`(()=>{const a=document.createElement('a');a.id='kite-parity-link';a.href=${JSON.stringify(href)};a.textContent='.';a.style.cssText='position:fixed;left:0;top:0;width:40px;height:40px;z-index:99999;font-size:1px';document.body.append(a)})()`), IANA);
    const box = await wv.boundingBox();
    await win.keyboard.down('Shift');
    for (let i = 0; i < 6 && !(await win.getByTestId('peek').count()); i++) {
      await win.mouse.click(box.x + 20, box.y + 20);
      await sleep(600);
    }
    await win.keyboard.up('Shift');
    if (await win.getByTestId('peek').count()) {
      await sleep(3000);
      await win.mouse.move(700, 790);
      await capture(win, '20-peek');
      await win.getByTestId('peek-close').click().catch(() => {});
      await sleep(600);
    } else skipped.push(['20-peek', 'shift-click on an injected link did not open Peek']);
    await wv.evaluate((el) => el.executeJavaScript(`document.getElementById('kite-parity-link')?.remove()`)).catch(() => {});
  }

  if (want('22-split')) {
    await win.keyboard.press(`${MOD}+Shift+=`);
    await win.getByTestId('cb-input').waitFor({ timeout: 4000 }).catch(() => {});
    await win.getByTestId('cb-input').fill(ARC);
    await win.keyboard.press('Enter');
    if (await win.getByTestId('split-chrome').waitFor({ timeout: 8000 }).then(() => true, () => false)) {
      await sleep(2500);
      await win.mouse.move(700, 790);
      await capture(win, '22-split');
    } else skipped.push(['22-split', 'split view did not open']);
  }

  if (want('23-little')) {
    await win.evaluate(() => window.kite.openLittle('kite://new'));
    let little;
    for (let i = 0; i < 40 && !little; i++) { await sleep(250); little = app.windows().find((w) => w !== win && /mode=little/.test(w.url())); }
    if (!little) skipped.push(['23-little', 'Little window did not open']);
    else {
      await sizeWindow(app, 490, 329, true);
      await sleep(1200);
      console.log('little viewport', await little.evaluate(() => `${innerWidth}x${innerHeight}@${devicePixelRatio}`));
      await capture(little, '23-little');
    }
  }
} finally {
  await app.close().catch(() => {});
  server.close();
}

// ---- diff + scoreboard --------------------------------------------------------------------------------
const bin = join(here, '.build/pixdiff');
if (!existsSync(bin)) {
  mkdirSync(dirname(bin), { recursive: true });
  execFileSync('swiftc', ['-O', join(here, 'tools/pixdiff.swift'), '-o', bin], { stdio: 'inherit' });
}
const states = ['11-page', '12-hover-row', '13-row-menu', '14-sidebar-hidden', '15-sidebar-peekout', '17-cmdbar-empty', '18-cmdbar-query', '20-peek', '22-split', '23-little'].filter(want);
for (const st of states) {
  const kite = join(outDir, 'kite', `${st}.png`);
  if (!existsSync(kite)) continue;
  const o = execFileSync(bin, [join(here, 'reference', `${st}.png`), kite, st, join(here, 'regions.json'), join(outDir, 'diff'), tol]).toString();
  results.push(JSON.parse(o));
}
writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 1));

const r1 = (n) => (Math.round(n * 10) / 10).toFixed(1);
let md = `# Arc parity scoreboard\n\nCell = % of pixels with dE > ${tol}, and mean dE. Lower is better; 0.0 / 0.0 is pixel-identical. Region rectangles: regions.json.\n\n`;
md += '| state | region | % differing | mean dE |\n|---|---|---:|---:|\n';
for (const r of results) {
  const names = Object.keys(r.regions).sort((a, b) => (a === 'whole' ? -1 : b === 'whole' ? 1 : a.localeCompare(b)));
  for (const n of names) md += `| ${r.state}${r.sizeMismatch ? ' (size differs)' : ''} | ${n} | ${r1(r.regions[n].pctDiff)} | ${r1(r.regions[n].meanDE)} |\n`;
}
md += `\nNot captured: ${skipped.length ? skipped.map(([s, why]) => `${s} (${why})`).join('; ') : 'none'}\n`;
writeFileSync(scoreboardPath, md);
console.log(md);
