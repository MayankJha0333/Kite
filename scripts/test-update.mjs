// Proves in-place updating on real artifacts.
//
//   npm run test:update      (macOS only; launches Kite twice per scenario, so run it alone)
//
// Builds Kite 9.9.0 and 9.9.1 signed with one throwaway certificate, and a 9.9.1 signed with a
// different one. A local server stands in for GitHub and update.electronjs.org.
//   A. 9.9.0 is installed and offered 9.9.1 (same certificate): it must download it, ask to
//      restart, and be 9.9.1 after the next quit.
//   B. 9.9.0 is offered the 9.9.1 signed by another certificate: it must refuse the update,
//      fall back to the release page, and stay 9.9.0.

import { _electron as electron } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCertificate } from './make-signing-cert.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arch = process.arch;
const REPO = 'MayankJha0333/M-Arc';
const OLD = '9.9.0';
const NEW = '9.9.1';
const PAGE = `https://github.com/${REPO}/releases/tag/${NEW}`;
const zipName = (v) => `Kite-${v}-mac-${arch}.zip`;
const ZIP = zipName(NEW);
const shipIt = path.join(os.homedir(), 'Library/Caches/com.mayankjha.kite.ShipIt');
const shipItExisted = fs.existsSync(shipIt);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-update-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts });

async function until(what, timeoutMs, check) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(1000);
  }
}

function build(version, certDir, name) {
  const p12 = path.join(certDir, 'cert.p12');
  const password = fs.readFileSync(path.join(certDir, 'password'), 'utf8');
  const out = path.join(tmp, name);
  console.log(`Building ${name}…`);
  run('npx', ['electron-builder', '--mac', 'zip', `--${arch}`, '--publish', 'never', `-c.extraMetadata.version=${version}`, `-c.directories.output=${out}`], {
    stdio: 'inherit',
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false', KITE_SIGN_P12: fs.readFileSync(p12).toString('base64'), KITE_SIGN_P12_PASSWORD: password },
  });
  return path.join(out, zipName(version));
}

function makeCert(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const password = crypto.randomBytes(16).toString('hex');
  makeCertificate(path.join(dir, 'cert.p12'), password, `Kite Test ${name}`);
  fs.writeFileSync(path.join(dir, 'password'), password);
  return dir;
}

/** Stands in for GitHub's releases API and update.electronjs.org; `serve.zip` is the update it hands out. */
function startServer(log, serve) {
  const server = http.createServer((req, res) => {
    log(`${req.method} ${req.url}`);
    const json = (body) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(body)));
    if (req.url === `/repos/${REPO}/releases/latest`) return json({ tag_name: NEW, draft: false, prerelease: false, html_url: PAGE, body: 'Test update', assets: [] });
    if (req.url === `/${REPO}/darwin-${arch}/${OLD}`) return json({ name: `Kite ${NEW}`, notes: 'Test update', url: `http://127.0.0.1:${server.address().port}/${ZIP}` });
    if (req.url === `/${ZIP}` && serve.zip) return (res.writeHead(200, { 'content-type': 'application/zip', 'content-length': fs.statSync(serve.zip).size }), fs.createReadStream(serve.zip).pipe(res));
    res.writeHead(204).end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const version = (appPath) => run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', path.join(appPath, 'Contents/Info.plist')]).trim();

function launch(appPath, port, name) {
  const env = { ...process.env, KITE_TEST: '1', KITE_TEST_QUIET: '1', KITE_USER_DATA: fs.mkdtempSync(path.join(tmp, `${name}-data-`)) };
  delete env.ELECTRON_RUN_AS_NODE;
  if (port) env.KITE_TEST_UPDATE_SERVER = `http://127.0.0.1:${port}`;
  return electron.launch({ executablePath: path.join(appPath, 'Contents/MacOS/Kite'), args: ['--no-sandbox'], env });
}

async function scenario(name, zipOld, zipNew, expect) {
  const install = path.join(tmp, `install-${name}`);
  fs.mkdirSync(install);
  run('ditto', ['-x', '-k', zipOld, install]);
  const appPath = path.join(install, 'Kite.app');
  if (version(appPath) !== OLD) throw new Error(`Installed ${version(appPath)}, expected ${OLD}.`);
  const serve = { zip: zipNew };
  const server = await startServer((line) => console.log(`  [${name}] server: ${line}`), serve);
  let app;
  try {
    app = await launch(appPath, server.address().port, name);
    const win = await app.firstWindow();
    await app.evaluate(({ dialog, shell }) => {
      globalThis.__dialogs = [];
      globalThis.__opened = [];
      dialog.showMessageBox = async (...args) => (globalThis.__dialogs.push(args.map((a) => a?.message).find(Boolean)), { response: 1 });
      shell.openExternal = async (url) => void globalThis.__opened.push(url);
    });
    const found = await win.evaluate(() => window.kite.checkForUpdate());
    if (found.value?.version !== NEW || found.value.inPlace !== true) throw new Error(`The check found ${JSON.stringify(found)}.`);
    await win.evaluate((url) => window.kite.openUpdate(url), found.value.pageUrl);
    const read = (key) => app.evaluate((_, k) => globalThis[k], key);
    if (expect === 'update') {
      await until('the "ready to install" dialog', 180_000, async () => (await read('__dialogs')).includes(`Kite ${NEW} is ready to install`));
    } else {
      await until('the fallback to the release page', 180_000, async () => (await read('__opened')).includes(PAGE));
      if ((await read('__dialogs')).some((m) => /ready to install/.test(m))) throw new Error('Kite offered an update signed by another certificate.');
    }
    await app.close();
    app = undefined;
    if (expect === 'update') {
      await until(`ShipIt to swap in ${NEW}`, 120_000, () => version(appPath) === NEW);
      run('codesign', ['--verify', '--deep', '--strict', appPath]);
      app = await launch(appPath, undefined, `${name}-after`);
      await app.firstWindow();
      const running = await app.evaluate(({ app: a }) => a.getVersion());
      if (running !== NEW) throw new Error(`The updated app reports ${running}.`);
      await app.close();
      app = undefined;
    } else {
      await sleep(5000);
      if (version(appPath) !== OLD) throw new Error(`The app changed to ${version(appPath)}.`);
    }
  } finally {
    await app?.close().catch(() => undefined);
    server.close();
  }
}

let failed = false;
try {
  if (process.platform !== 'darwin') throw new Error('This test needs macOS.');
  run('npm', ['run', 'build'], { stdio: 'inherit' });
  const certA = makeCert('cert-a');
  const certB = makeCert('cert-b');
  const old = build(OLD, certA, 'old');
  const good = build(NEW, certA, 'new');
  const wrong = build(NEW, certB, 'new-wrong-cert');
  for (const [name, newer, expect, title] of [
    ['A', good, 'update', 'same certificate installs the update'],
    ['B', wrong, 'fallback', 'another certificate is refused, falling back to the release page'],
  ]) {
    try {
      await scenario(name, old, newer, expect);
      console.log(`PASS ${name}: ${title}`);
    } catch (e) {
      failed = true;
      console.log(`FAIL ${name}: ${title}\n  ${e.message}`);
    }
  }
} catch (e) {
  failed = true;
  console.log(`FAIL: ${e.message}`);
} finally {
  if (!shipItExisted && fs.existsSync(shipIt)) {
    fs.rmSync(shipIt, { recursive: true, force: true });
    console.log(`Removed ${shipIt}, which this run created.`);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
