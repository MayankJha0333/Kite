// Runs in every extension page and service worker before the extension's own code: fills in the
// Chrome APIs Electron and the engine leave out (see shared/extensionShims.ts), and gives them a way
// to ask Kite (offscreen documents, side panels, sign-in windows).

import { contextBridge, ipcRenderer } from 'electron';
import { installChromeShims } from '../shared/extensionShims';

try {
  contextBridge.exposeInMainWorld('__kiteExt', (name: string, args: unknown[]) => ipcRenderer.invoke('ext:api', name, args));
  contextBridge.executeInMainWorld({ func: installChromeShims });
} catch (err) {
  // A context without a main world has nothing to fill; anything else is worth knowing about.
  console.warn('Kite: extension stand-ins were not installed:', err);
}
