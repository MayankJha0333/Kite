// Bundles the Electron main + preload processes with esbuild.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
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
copyFileSync(engine.replace(/cjs[\\/]index\.js$/, 'chrome-extension-api.preload.js'), 'dist/main/chrome-extension-api.preload.js');
await build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.cjs', alias: { 'electron-chrome-extensions': engine } });
await build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/main/preload.cjs' });
// Shields: builds filter engines off the main thread.
await build({ ...common, entryPoints: ['src/main/shieldsWorker.ts'], outfile: 'dist/main/shieldsWorker.cjs' });
// Shields: runs in every web page frame at document start (sandboxed: Electron's modules only).
await build({ ...common, entryPoints: ['src/main/pagePreload.ts'], outfile: 'dist/main/pagePreload.cjs', platform: 'browser', target: 'chrome156' });
// Extensions: fills in the Chrome APIs Electron leaves out, in their pages and service workers.
await build({ ...common, entryPoints: ['src/main/extensionPreload.ts'], outfile: 'dist/main/extensionPreload.cjs', platform: 'browser', target: 'chrome156' });
console.log('main + preloads + shields worker built');
