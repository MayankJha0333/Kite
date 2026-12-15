// Keeps the main process and the UI in step for Shields, downloads and privacy:
// settings go down, download progress and blocked counts come up.

import type { Prefs } from '@shared/ipc';
import { setSiteAllowed } from '@shared/shields';
import { updateSettings } from '@shared/settings';
import * as ops from '@shared/ops';
import { bridge } from './platform';
import { act, getS, setUi, toast, useKite } from './store';
import { surface } from './surfaces';
import { playSound } from './sound';
import { flyToDownloads } from './downloadFly';

const prefsOf = (): Prefs => {
  const s = getS().settings;
  return { shields: s.shields, httpsOnly: s.httpsOnly, sendGpc: s.sendGpc, askWhereToSave: s.askWhereToSave, downloadConnections: s.downloadConnections, searchSuggestions: s.searchSuggestions, searchEngine: s.searchEngine, videoDownloadBar: s.videoDownloadBar };
};

export function startBrowser() {
  let last = '';
  const sync = () => {
    const p = prefsOf();
    const json = JSON.stringify(p);
    if (json === last) return;
    last = json;
    bridge.setPrefs(p);
  };
  sync();
  // The tab on screen and the last website tab shown, for extensions that ask which tab is active.
  let sent = '';
  let site: string | null = null;
  const syncActive = () => {
    const tab = ops.activeTab(getS());
    const id = tab?.id ?? null;
    if (tab && !tab.url.startsWith('chrome-extension:')) site = tab.id;
    if (site && !getS().items[site]) site = null; // closed
    const key = `${id}|${site}`;
    if (key === sent) return;
    sent = key;
    bridge.setActiveTab(id, site);
  };
  syncActive();
  useKite.subscribe((st, prev) => {
    if (st.s.settings !== prev.s.settings) sync();
    if (st.s !== prev.s) syncActive();
  });

  // A download that was not there a moment ago has started: show it going to Downloads.
  // (What was already in the list when Kite opened is not news.)
  let known: Set<string> | null = null;
  // Where the Download button on a video was pressed, for the next download to leave from.
  let pressed: { x: number; y: number; at: number } | null = null;
  const noteDownloads = (downloads: import('@shared/downloads').DownloadEntry[]) => {
    const fresh = known !== null && downloads.some((d) => !known!.has(d.id) && d.state === 'progressing');
    known = new Set(downloads.map((d) => d.id));
    setUi({ downloads });
    if (!fresh) return;
    const from = pressed && Date.now() - pressed.at < 3000 ? { x: pressed.x, y: pressed.y } : null;
    pressed = null;
    flyToDownloads(from);
  };
  void bridge.downloads().then((downloads) => {
    known ??= new Set();
    noteDownloads(downloads.map((d) => (known!.add(d.id), d)));
  });
  bridge.onDownloads(noteDownloads);
  // The Download button on a video: its menu started a download (say so), or asked for Downloads.
  bridge.onVideoSave(({ action, at }) => {
    if (action !== 'started') return setUi({ panel: 'downloads' });
    // The press was at a point in the page: the page's card says where that is in the window.
    const card = document.querySelector('[data-testid="page-card"]')?.getBoundingClientRect();
    if (at && card) pressed = { x: card.left + at.x, y: card.top + at.y, at: Date.now() };
    toast('Download started', 'Show', () => setUi({ panel: 'downloads' }));
  });
  bridge.onDownloadDone((d) => {
    playSound(d.state === 'completed' ? 'done' : 'error');
    if (d.state === 'completed') toast(`Downloaded “${d.name.slice(0, 44)}”`, 'Show', () => void bridge.downloadAction('reveal', d.id), 6000);
    else toast(`Couldn’t download “${d.name.slice(0, 36)}”${d.error ? `: ${d.error}` : ''}`, 'Downloads', () => setUi({ panel: 'downloads' }), 8000);
  });
  bridge.onShieldsCount(({ tabId, count }) => setUi((u) => (u.blocked[tabId] === count ? {} : { blocked: { ...u.blocked, [tabId]: count } })));
}

/** Turn blocking off or on for the site in the current tab, and reload it so the change shows. */
export function setShieldsForSite(url: string, on: boolean) {
  act((d) => updateSettings(d, { shields: setSiteAllowed(d.settings.shields, url, !on) }));
  setUi({ siteInfo: false });
  const t = ops.activeTab(getS());
  if (t) surface(t.id)?.reload();
  toast(on ? 'Shields are on for this site' : 'Shields are off for this site');
}
