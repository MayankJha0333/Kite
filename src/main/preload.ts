// Exposes a small, typed API to Kite's own UI. Web pages never get this
// (webviews have their preload removed, and the main process also checks
// that every message comes from Kite's own UI).

import { contextBridge, ipcRenderer } from 'electron';
import type { KiteBridge, LittleInit, OpenRequest } from '../shared/ipc';

function listen<T>(channel: string, cb: (v: T) => void): () => void {
  const fn = (_e: Electron.IpcRendererEvent, v: T) => cb(v);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

/**
 * Messages that can arrive before the UI has finished starting (links from other
 * apps, pages handed over from a little window) are held until someone listens.
 */
function buffered<T>(channel: string) {
  const queue: T[] = [];
  let listener: ((v: T) => void) | null = null;
  ipcRenderer.on(channel, (_e, v: T) => (listener ? listener(v) : queue.push(v)));
  return (cb: (v: T) => void) => {
    listener = cb;
    while (queue.length) cb(queue.shift()!);
    return () => {
      if (listener === cb) listener = null;
    };
  };
}

const onExternal = buffered<string>('external-url');
const onOpenFile = buffered<string>('open-file');
const onLittleToMain = buffered<{ url: string; spaceId: string | null }>('little-to-main');
const onLittleArchived = buffered<{ url: string; title: string }>('little-archived');

const api: KiteBridge = {
  isElectron: true,
  platform: process.platform,
  loadState: () => ipcRenderer.invoke('state:load'),
  recoveredState: () => ipcRenderer.invoke('state:recovered'),
  revealBackup: () => ipcRenderer.send('state:reveal-backup'),
  saveState: (json) => ipcRenderer.invoke('state:save', json),
  saveStateSync: (json) => ipcRenderer.sendSync('state:save-sync', json) === true,
  registerPage: (id, tabId) => ipcRenderer.send('page:register', id, tabId),
  unregisterPage: (id) => ipcRenderer.send('page:unregister', id),
  setPageScheme: (id, scheme) => ipcRenderer.send('page:scheme', id, scheme),
  execIsolated: (id, code) => ipcRenderer.invoke('page:exec-isolated', id, code),
  pipEnter: (id) => ipcRenderer.invoke('pip:enter', id),
  pipExit: (id) => ipcRenderer.invoke('pip:exit', id),
  popupMenu: (items, x, y) => ipcRenderer.invoke('menu:popup', items, x, y),
  sfSymbol: (req) => ipcRenderer.invoke('sf:symbol', req),
  mediaPlaying: (id) => ipcRenderer.invoke('page:media-playing', id),
  debugLog: (msg) => ipcRenderer.send('debug:log', msg),
  pipFrameAction: (a) => ipcRenderer.send('pip-frame:action', a),
  pipFrameMedia: (cmd) => ipcRenderer.send('pip-frame:media', cmd),
  pipFrameDrag: (phase, edge) => ipcRenderer.send('pip-frame:drag', phase, edge),
  onPipFrameState: (cb) => listen<import('../shared/pipFrame').PipFrameState>('pip-frame-state', cb),
  onFocusTab: (cb) => listen<string>('focus-tab', cb),
  onVideoSave: (cb) => listen<{ webContentsId: number; action: 'started' | 'open'; at?: { x: number; y: number } | null }>('video-save', cb),
  onTabMuted: (cb) => listen<{ tabId: string; muted: boolean }>('tab-muted', cb),
  onDownloadOnlyPage: (cb) => listen<number>('download-only-page', cb),
  setPipTargets: (tabIds) => ipcRenderer.send('pip:targets', tabIds),
  setActiveTab: (tabId, siteTabId) => ipcRenderer.send('tab:active', tabId, siteTabId),
  onPipState: (cb) => listen<{ tabId: string; popped: boolean }>('pip-state', cb),
  setShortcuts: (map, hotkey) => ipcRenderer.send('shortcuts:set', map, hotkey),
  onShortcut: (cb) => listen<string>('shortcut', cb),
  onOpen: (cb) => listen<OpenRequest>('open-request', cb),
  onOpenSplit: (cb) => listen<{ url: string; sourceTabId: string }>('open-split', cb),
  onExternalUrl: onExternal,
  onOpenFile,
  onLittleToMain,
  openLittle: (url) => ipcRenderer.send('little:open', url),
  moveLittleToMain: (url, spaceId) => ipcRenderer.send('little:to-main', url, spaceId),
  onLittleInit: (cb: (i: LittleInit) => void) => listen<LittleInit>('little-init', cb),
  archiveFromLittle: (url, title) => ipcRenderer.send('little:archive', url, title),
  onLittleArchived,
  pickArcFile: () => ipcRenderer.invoke('arc:pick'),
  readDefaultArcFile: () => ipcRenderer.invoke('arc:read-default'),
  findBrowsers: () => ipcRenderer.invoke('import:find'),
  readBrowser: (browser, profileDir, kinds) => ipcRenderer.invoke('import:read', browser, profileDir, kinds),
  importBrowserSecrets: (browser, profileDir, want, partition) => ipcRenderer.invoke('import:secrets', browser, profileDir, want, partition),
  importBrowserExtensions: (browser, profileDir) => ipcRenderer.invoke('import:extensions', browser, profileDir),
  setDefaultBrowser: () => ipcRenderer.invoke('browser:set-default'),
  isDefaultBrowser: () => ipcRenderer.invoke('browser:is-default'),
  exportFile: (name, text) => ipcRenderer.invoke('file:export', name, text),
  appInfo: () => ipcRenderer.invoke('app:info'),
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  openUpdate: (url) => ipcRenderer.send('update:open', url),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  onUpdateStatus: (cb) => listen('update-status', cb),
  restartToUpdate: () => ipcRenderer.send('update:restart'),
  revealData: () => ipcRenderer.send('app:reveal-data'),
  printPage: (id) => ipcRenderer.send('page:print', id),
  savePage: (id) => ipcRenderer.invoke('page:save', id),
  capturePage: (id, full) => ipcRenderer.invoke('page:capture', id, full),
  revealCapture: (path) => ipcRenderer.send('capture:reveal', path),
  pageSource: (url, partition) => ipcRenderer.invoke('page:source', url, partition),
  setWindowButtons: (v) => ipcRenderer.send('window:buttons', v),
  onWindowState: (cb) => listen('window-state', cb),
  setWindowShell: (color) => ipcRenderer.send('window:shell', color),
  setPrefs: (p) => ipcRenderer.send('prefs:set', p),
  shieldsStatus: () => ipcRenderer.invoke('shields:status'),
  refreshShields: () => ipcRenderer.invoke('shields:refresh'),
  shieldsPageLog: (id) => ipcRenderer.invoke('shields:page', id),
  clearShieldsStats: () => ipcRenderer.send('shields:clear-stats'),
  onShieldsStatus: (cb) => listen('shields-status', cb),
  onShieldsCount: (cb) => listen('shields-count', cb),
  allowHttp: (host) => ipcRenderer.send('net:allow-http', host),
  preconnect: (url, partition) => ipcRenderer.send('net:preconnect', url, partition),
  weather: (place) => ipcRenderer.invoke('home:weather', place),
  siteIcon: (url) => ipcRenderer.invoke('site:icon', url),
  searchSuggestions: (query) => ipcRenderer.invoke('search:suggest', query),
  iconPixels: (url) => ipcRenderer.invoke('icon:pixels', url),
  permissions: () => ipcRenderer.invoke('permissions:list'),
  onPermissions: (cb) => listen('permissions-state', cb),
  forgetPermission: (site, permission) => ipcRenderer.send('permissions:forget', site, permission),
  clearData: (what, site) => ipcRenderer.invoke('privacy:clear', what, site),
  downloads: () => ipcRenderer.invoke('downloads:list'),
  onDownloads: (cb) => listen('downloads-state', cb),
  onDownloadDone: (cb) => listen('download-done', cb),
  downloadAction: (action, id) => ipcRenderer.invoke('downloads:act', action, id),
  downloadLink: (url, partition) => ipcRenderer.invoke('downloads:link', url, partition),
  pageMedia: (id) => ipcRenderer.invoke('media:list', id),
  downloadMedia: (id, url) => ipcRenderer.send('media:download', id, url),
  hlsVariants: (id, url) => ipcRenderer.invoke('media:hls-variants', id, url),
  downloadHls: (id, url, title) => ipcRenderer.send('media:hls-download', id, url, title),
  extensions: () => ipcRenderer.invoke('ext:list'),
  onExtensions: (cb) => listen('extensions-state', cb),
  extensionPick: (kind) => ipcRenderer.invoke('ext:pick', kind),
  extensionFromStore: (input) => ipcRenderer.invoke('ext:store', input),
  extensionConfirm: (token) => ipcRenderer.invoke('ext:confirm', token),
  extensionCancel: (token) => ipcRenderer.send('ext:cancel', token),
  extensionEnable: (id, enabled) => ipcRenderer.invoke('ext:enable', id, enabled),
  extensionSetShortcut: (id, command, keys) => ipcRenderer.invoke('ext:shortcut', id, command, keys),
  extensionRemove: (id) => ipcRenderer.invoke('ext:remove', id),
  extensionOpen: (id, which) => ipcRenderer.invoke('ext:open', id, which),
  extensionPageUrl: (id, which) => ipcRenderer.invoke('ext:page-url', id, which),
  extensionPopup: (id, anchor) => ipcRenderer.invoke('ext:popup', id, anchor),
  extensionsReady: () => ipcRenderer.invoke('ext:ready'),
  extensionActions: () => ipcRenderer.invoke('ext:actions'),
  onExtensionActions: (cb) => listen('ext-actions', cb),
  extensionClick: (id, anchor) => ipcRenderer.invoke('ext:click', id, anchor),
  onExtensionPopup: (cb) => listen('ext-open-popup', cb),
  onExtensionSidePanel: (cb) => listen('ext-side-panel', cb),
  onClosePage: (cb) => listen('close-page', cb),
  extensionTabs: (model) => ipcRenderer.send('ext:tabs', model),
  onExtensionTabAction: (cb) => listen('ext-tab-action', cb),
  onExtensionHostCall: (cb) => listen('ext-host-call', cb),
  extensionHostReply: (seq, reply) => ipcRenderer.send('ext:host-reply', seq, reply),
  extensionEvents: (events) => ipcRenderer.send('ext:events', events),
  extensionOmnibox: (id, e) => ipcRenderer.invoke('ext:omnibox', id, e),
  onExtensionOmnibox: (cb) => listen('ext-omnibox', cb),
  extensionCheckUpdates: () => ipcRenderer.invoke('ext:check-updates'),
  extensionAcceptUpdate: (id) => ipcRenderer.invoke('ext:update-accept', id),
  extensionDismissUpdate: (id) => ipcRenderer.send('ext:update-dismiss', id),
  claudeStatus: () => ipcRenderer.invoke('claude:status'),
  onClaudeStatus: (cb) => listen('claude-status', cb),
  claudeAct: (action) => ipcRenderer.invoke('claude:act', action),
  setClaudeSpace: (view) => ipcRenderer.send('claude:view', view),
  onClaudeRequest: (cb) => listen('claude-request', cb),
  passwordVaultState: () => ipcRenderer.invoke('passwords:state'),
  onPasswordVaultState: (cb) => listen('passwords-vault-state', cb),
  unlockPasswords: () => ipcRenderer.invoke('passwords:unlock'),
  listPasswords: (query) => ipcRenderer.invoke('passwords:list', query),
  updatePassword: (id, patch) => ipcRenderer.invoke('passwords:update', id, patch),
  deletePassword: (id) => ipcRenderer.invoke('passwords:delete', id),
  revealPassword: (id) => ipcRenderer.invoke('passwords:reveal', id),
  copyPassword: (id) => ipcRenderer.invoke('passwords:copy', id),
  onPasswordsChanged: (cb) => listen('passwords-changed', () => cb()),
  listNeverSaveSites: () => ipcRenderer.invoke('passwords:never-list'),
  removeNeverSaveSite: (origin) => ipcRenderer.invoke('passwords:never-remove', origin),
  importPasswords: () => ipcRenderer.invoke('passwords:import'),
  exportPasswords: () => ipcRenderer.invoke('passwords:export'),
  onPasswordOffer: (cb) => listen('password-offer', cb),
  onPasswordOfferClosed: (cb) => listen('password-offer-closed', cb),
  answerPasswordOffer: (offerId, answer) => ipcRenderer.send('passwords:offer-answer', offerId, answer),
  onAuthRequest: (cb) => listen('auth-request', cb),
  onAuthClosed: (cb) => listen('auth-closed', cb),
  answerAuth: (id, answer) => ipcRenderer.send('auth:answer', id, answer),
  onFillPrompt: (cb) => listen('fill-prompt', cb),
  onFillPromptClosed: (cb) => listen('fill-prompt-closed', cb),
  onFillPromptKey: (cb) => listen('fill-prompt-key', cb),
  fillPassword: (tabId, frameId, accountId) => ipcRenderer.send('passwords:fill', tabId, frameId, accountId),
  fillGeneratedPassword: (tabId, frameId) => ipcRenderer.send('passwords:fill-generated', tabId, frameId),
};

contextBridge.exposeInMainWorld('kite', api);
