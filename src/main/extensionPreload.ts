// Runs in every extension page and service worker before the extension's own code: fills in the
// Chrome APIs Electron leaves out (see shared/extensionShims.ts). In a page (a pop-up or options
// page), it also tells the extension which tab you were on.

import { contextBridge, ipcRenderer } from 'electron';
import { answerActiveTab, installChromeShims } from '../shared/extensionShims';

try {
  contextBridge.executeInMainWorld({ func: installChromeShims });
  if (typeof document !== 'undefined') {
    const tabId = Number(ipcRenderer.sendSync('ext:active-tab')) || 0;
    if (tabId) contextBridge.executeInMainWorld({ func: answerActiveTab, args: [tabId] });
  } else {
    contextBridge.exposeInMainWorld('__kiteActiveTab', () => ipcRenderer.invoke('ext:active-tab'));
    contextBridge.executeInMainWorld({ func: answerActiveTab, args: [null] });
  }
} catch {
  /* a context without a main world: nothing to fill */
}
