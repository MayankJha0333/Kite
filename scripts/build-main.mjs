// Bundles the Electron main + preload processes with esbuild.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron', 'koffi'],
  sourcemap: true,
  logLevel: 'warning',
};

// The extension engine's CommonJS build (it finds its own preload script by the folder it runs from) and that preload script, beside the bundle.
const engine = createRequire(import.meta.url).resolve('electron-chrome-extensions');
mkdirSync('dist/main', { recursive: true });
// Its debug logging is switched on in the published build (every chrome.* call of every extension is
// written to that extension's console): turned off here. Fails loudly if the library's code changes.
const enginePreload = readFileSync(engine.replace(/cjs[\\/]index\.js$/, 'chrome-extension-api.preload.js'), 'utf8');
const quietPreload = enginePreload.replace(/if \(true\) \{(\s*console\.log\()/g, 'if (false) {$1');
if ((quietPreload.match(/if \(false\) \{\s*console\.log\(/g) ?? []).length !== 3) throw new Error('electron-chrome-extensions preload changed: check its debug logging before building.');
writeFileSync('dist/main/chrome-extension-api.preload.js', quietPreload);
await build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.cjs', alias: { 'electron-chrome-extensions': engine } });
await build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/main/preload.cjs' });
// Shields: builds filter engines off the main thread.
await build({ ...common, entryPoints: ['src/main/shieldsWorker.ts'], outfile: 'dist/main/shieldsWorker.cjs' });
// Extensions: checks and unpacks a package in a process of its own.
await build({ ...common, entryPoints: ['src/main/unpackWorker.ts'], outfile: 'dist/main/unpackWorker.cjs' });
// Shields: runs in every web page frame at document start (sandboxed: Electron's modules only).
await build({ ...common, entryPoints: ['src/main/pagePreload.ts'], outfile: 'dist/main/pagePreload.cjs', platform: 'browser', target: 'chrome156' });
// Extensions: fills in the Chrome APIs Electron leaves out, in their pages and service workers.
for (const phase of ['early', 'late'])
  await build({ ...common, entryPoints: ['src/main/extensionPreload.ts'], outfile: `dist/main/extensionPreload${phase === 'late' ? '-late' : ''}.cjs`, platform: 'browser', target: 'chrome156', define: { KITE_PHASE: JSON.stringify(phase) } });
console.log('main + preloads + shields worker built');
