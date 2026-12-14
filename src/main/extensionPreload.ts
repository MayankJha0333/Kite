import { contextBridge, ipcRenderer } from 'electron';
import { installChromeShims, type ShimPhase } from '../shared/extensionShims';

declare const KITE_PHASE: ShimPhase;

type Listener = (...args: unknown[]) => void;
const listeners = new Map<string, Set<Listener>>();

try {
  if (KITE_PHASE === 'early') {
    contextBridge.exposeInMainWorld('__kiteExt', (name: string, args: unknown[]) => ipcRenderer.invoke('ext:api', name, args));
    contextBridge.exposeInMainWorld('__kiteListen', (extensionId: string, name: string, fn: Listener) => {
      if (typeof name !== 'string' || typeof fn !== 'function') return;
      let set = listeners.get(name);
      if (!set) {
        listeners.set(name, (set = new Set()));
        ipcRenderer.send('crx-add-listener', String(extensionId), name);
        ipcRenderer.on(`crx-${name}`, (_e, ...args: unknown[]) => listeners.get(name)?.forEach((f) => f(...args)));
      }
      set.add(fn);
    });
    contextBridge.exposeInMainWorld('__kiteUnlisten', (extensionId: string, name: string) => {
      if (!listeners.delete(name)) return;
      ipcRenderer.removeAllListeners(`crx-${name}`);
      ipcRenderer.send('crx-remove-listener', String(extensionId), name);
    });
  }
  contextBridge.executeInMainWorld({ func: installChromeShims, args: [KITE_PHASE] });
} catch (err) {
  // A context without a main world has nothing to fill; anything else is worth knowing about.
  console.warn('Kite: extension stand-ins were not installed:', err);
}
