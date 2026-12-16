// Starts the app: loads saved state, turns on autosave, wires keyboard + main-process events.

import { useEffect } from 'react';
import { loadState } from '@shared/persistence';
import { findAction, isTextEditingShortcut } from '@shared/shortcuts';
import * as ops from '@shared/ops';
import type { Settings } from '@shared/types';
import { bridge, isMac, now } from './platform';
import { getS, getUi, markLoaded, startAutosave, toast, unload, useKite } from './store';
import { openUrl, runAction, autoArchiveNow, openInSplit, selectItem, warmPinnedSites } from './commands';
import { handleOpenRequest, handleExternalUrl, handleOpenedFile } from './routingRuntime';
import { startClaude } from './claudeRuntime';
import { watchBoosts } from './boostRuntime';
import { startPip } from './pipRuntime';
import { startBrowser } from './browserRuntime';
import { startSounds } from './sound';
import { watchUpdates } from './updateRuntime';
import { watchHome } from './components/home/firstRun';
import { prefetchSiteIcons } from './siteIcons';
import { answerHostCall, extensionStateChanged, openSidePanel, runTabAction, sendExtensionTabs, showRequestedPopup } from './extensions';

/** All shortcuts including the numbered ones (⌘1…⌘9 tabs, ⌃1…⌃9 Spaces; off Mac: Ctrl+1…9 tabs, Alt+1…9 Spaces). */
/** Where typing goes: text inputs, text areas, menus you choose from with the arrows, and editable text (notes). */
const TEXT_FIELDS = 'textarea, select, [contenteditable=""], [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="color"], [type="file"])';

export function fullShortcutMap(settings: Settings): Record<string, string> {
  const map: Record<string, string> = { ...settings.shortcuts };
  for (let n = 1; n <= 9; n++) {
    map[`tab${n}`] = `mod+${n}`;
    // Off Mac, "mod" is Ctrl too, so Ctrl+n would clash with the tab shortcut: Spaces use Alt+n there.
    map[`space${n}`] = isMac ? `ctrl+${n}` : `alt+${n}`;
  }
  return map;
}

let booted = false;

export async function boot() {
  if (booted) return;
  booted = true;
  const raw = await bridge.loadState().catch(() => null);
  const state = loadState(raw);
  // The saved file was broken: say so, and point at the backup, instead of looking like a first launch.
  void bridge.recoveredState().then((day) => {
    if (day === null) return;
    const when = day ? new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : '';
    toast(
      when ? `Kite couldn’t read your saved tabs, so it started fresh. A copy from ${when} is in Kite’s backups. To bring it back, use Settings → Backup and import → Restore.` : 'Kite couldn’t read your saved tabs, so it started fresh.',
      when ? 'Show Backup' : undefined,
      when ? () => bridge.revealBackup() : undefined,
      600_000,
    );
  });
  useKite.getState().load(state);
  startAutosave();
  prefetchSiteIcons(state);
  watchBoosts();
  startPip();
  startBrowser();
  startClaude();
  startSounds();
  watchUpdates();
  watchHome();
  const active = ops.activeItemId(state);
  if (active) {
    const it = state.items[active];
    if (it.kind === 'tab') markLoaded(active);
    if (it.kind === 'split') it.panes.forEach(markLoaded);
  }

  // Warm the pinned and favourite sites once the window has settled.
  setTimeout(warmPinnedSites, 2500);

  // Auto-archive: once at launch (Kite may have been closed for days), then every minute.
  autoArchiveNow();
  setInterval(autoArchiveNow, 60_000);

  bridge.onShortcut((a) => runAction(a));
  bridge.onOpen((req) => handleOpenRequest(req));
  bridge.onExternalUrl((url) => handleExternalUrl(url));
  bridge.onOpenFile((url) => handleOpenedFile(url));
  // "Back to tab" on the floating video.
  bridge.onFocusTab((tabId) => {
    if (useKite.getState().s.items[tabId]) selectItem(tabId);
  });
  // The floating video's speaker button unmuted its tab: show that in the sidebar.
  bridge.onTabMuted(({ tabId, muted }) => useKite.getState().setUi((u) => ({ muted: { ...u.muted, [tabId]: muted } })));
  // A tab opened just to download a file is closed once the download starts, as browsers do (no Undo: nothing was there).
  bridge.onDownloadOnlyPage((wcId) => closePageById(wcId, true));
  // Extensions: a tab closed by chrome.tabs.remove, a pop-up or side panel an extension asked for.
  bridge.onClosePage((wcId) => closePageById(wcId, false));
  bridge.onExtensionPopup((id) => void showRequestedPopup(id));
  bridge.onExtensionSidePanel(({ extensionId, url }) => openSidePanel(extensionId, url));
  bridge.onExtensionTabAction(runTabAction);
  bridge.onExtensionHostCall(answerHostCall);
  sendExtensionTabs();
  useKite.subscribe((st, prev) => {
    if (st.s !== prev.s) extensionStateChanged(prev.s);
  });
  bridge.onOpenSplit(({ url }) => openInSplit(url));
  bridge.onLittleToMain(({ url, spaceId }) => openUrl(url, 'new', { spaceId: spaceId ?? undefined }));
  bridge.onLittleArchived(({ url, title }) =>
    useKite.getState().act((d) => {
      d.archive.unshift({ id: `arc_little_${Date.now()}`, title, url, kind: 'tab', spaceId: d.activeSpaceId, archivedAt: Date.now(), reason: 'auto' });
    }),
  );

  // Keep the main process's copy of shortcuts current (it forwards keys typed inside pages).
  let lastMap = '';
  const syncShortcuts = () => {
    const s = getS().settings;
    const json = JSON.stringify([fullShortcutMap(s), s.littleHotkey]);
    if (json === lastMap) return;
    lastMap = json;
    bridge.setShortcuts(fullShortcutMap(s), s.littleHotkey);
  };
  syncShortcuts();
  useKite.subscribe((st, prev) => {
    if (st.s.settings !== prev.s.settings) syncShortcuts();
  });

  // Dropping a link on Kite opens it as a tab (and never navigates Kite's own window).
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.some((t) => t === 'text/uri-list' || t === 'Files')) e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    const text = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '';
    if (!e.dataTransfer?.types.some((t) => t === 'text/uri-list' || t === 'Files')) return;
    e.preventDefault();
    const url = text.split('\n').map((x) => x.trim()).find((x) => /^https?:\/\//i.test(x));
    if (url) openUrl(url, 'new');
  });

  window.addEventListener(
    'keydown',
    (e) => {
      const ui = getUi();
      const map = fullShortcutMap(getS().settings);
      const action = findAction(e, map, isMac);
      if (e.key === 'Escape' && !action) {
        if (ui.menu) return useKite.getState().setUi({ menu: null });
        // Esc closes an open Peek even when focus isn't inside it yet
        // (the Peek page may still be loading, or focus is on the app or the page behind).
        if (ui.peek) {
          e.preventDefault();
          return runAction('closePeek');
        }
        return;
      }
      if (!action) return;
      // While recording a new shortcut in Settings, let the recorder have the key.
      if ((e.target as HTMLElement)?.closest?.('[data-recording="true"]')) return;
      // ⌘← and its kind also move the caret: a field being typed in keeps the key.
      if (isTextEditingShortcut(map[action], isMac) && (e.target as HTMLElement)?.closest?.(TEXT_FIELDS)) return;
      e.preventDefault();
      e.stopPropagation();
      runAction(action);
    },
    true,
  );
}

export function useBoot() {
  useEffect(() => {
    void boot();
  }, []);
}

/** Closes the tab that shows the page with this webContents id, without Undo (nothing the person did). Only a tab in a Space, or any tab when `onlyToday` is false. */
function closePageById(wcId: number, onlyToday: boolean) {
  const wv = [...document.querySelectorAll<HTMLElement & { getWebContentsId?(): number }>('webview[data-tab]')].find((w) => {
    try {
      return w.getWebContentsId?.() === wcId;
    } catch {
      return false;
    }
  });
  const tabId = wv?.dataset.tab;
  if (!tabId) return;
  const s = useKite.getState().s;
  const it = s.items[tabId];
  if (it?.kind !== 'tab' || (onlyToday && !s.spaces.some((sp) => sp.today.includes(tabId)))) return;
  useKite.getState().act((d) => ops.closeItem(d, tabId, now()));
  unload(tabId);
  const next = ops.activeItemId(useKite.getState().s);
  if (next) selectItem(next);
}
