// The rail: a thin strip of icons down the sidebar's edge. Each one swaps the sidebar to one
// job (your tabs, Extensions, Downloads, History, Archive, Notes, Boosts), so every tool gets
// the sidebar's full height. Picking the open tool again goes back to your tabs.

import { useRef } from 'react';
import { Archive, Download, History, PanelsTopLeft, Puzzle, StickyNote, Wand2 } from 'lucide-react';
import { setUi, useKite, type SidebarView } from '../../store';
import { useExtensions } from '../../extensions';
import { HistoryView } from './HistoryView';
import { ArchiveView } from './ArchiveView';
import { DownloadsView } from './DownloadsView';
import { ExtensionsView } from './ExtensionsView';
import { NotesView } from './NotesView';
import { BoostsView } from './BoostsView';

const VIEWS: { id: SidebarView; label: string; icon: React.ReactNode }[] = [
  { id: 'tabs', label: 'Tabs', icon: <PanelsTopLeft size={16} /> },
  { id: 'extensions', label: 'Extensions', icon: <Puzzle size={16} /> },
  { id: 'downloads', label: 'Downloads', icon: <Download size={16} /> },
  { id: 'history', label: 'History', icon: <History size={16} /> },
  { id: 'archive', label: 'Archive', icon: <Archive size={16} /> },
  { id: 'notes', label: 'Notes', icon: <StickyNote size={16} /> },
  { id: 'boosts', label: 'Boosts', icon: <Wand2 size={16} /> },
];

export function Rail() {
  const view = useKite((st) => st.ui.sidebarView);
  const strip = useRef<HTMLElement>(null);

  // Downloads: the string under the icon while a file is coming in; a dot when one failed.
  const downloads = useKite((st) => st.ui.downloads);
  const coming = downloads.filter((d) => d.state === 'progressing');
  const known = coming.filter((d) => d.total > 0);
  const p = known.length ? known.reduce((a, d) => a + d.received, 0) / known.reduce((a, d) => a + d.total, 0) : null;
  const failed = !coming.length && downloads.some((d) => d.state === 'failed');
  // Extensions: a dot when one couldn't start.
  const broken = useExtensions()?.some((x) => x.error) ?? false;

  const pick = (id: SidebarView) => setUi({ sidebarView: id !== 'tabs' && id === view ? 'tabs' : id });
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = VIEWS[(i + by + VIEWS.length) % VIEWS.length];
    setUi({ sidebarView: next.id });
    requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>(`[data-testid="rail-${next.id}"]`)?.focus());
  };

  return (
    <nav className="sb-rail no-drag" ref={strip} role="tablist" aria-label="Sidebar views" aria-orientation="vertical" data-testid="rail">
      {VIEWS.map((v, i) => {
        const on = view === v.id;
        const busy = v.id === 'downloads' && coming.length > 0;
        const alert = (v.id === 'downloads' && failed) || (v.id === 'extensions' && broken);
        const title = busy ? `${v.label}: ${coming.length} coming in` : alert ? `${v.label}: needs a look` : v.label;
        return (
          <button key={v.id} role="tab" className="rail-btn" aria-selected={on} aria-controls="sb-view" aria-label={title} title={title} tabIndex={on ? 0 : -1} data-on={on || undefined} data-busy={busy || undefined} data-testid={`rail-${v.id}`} onClick={() => pick(v.id)} onKeyDown={(e) => onKey(e, i)}>
            {v.icon}
            {busy && (p === null ? <span className="thread" data-busy aria-hidden="true" /> : <span className="thread" style={{ ['--p' as string]: p }} aria-hidden="true" />)}
            {alert && <span className="rail-dot" aria-hidden="true" />}
          </button>
        );
      })}
    </nav>
  );
}

/** The tool the rail chose, in place of the tab list. */
export function RailView({ view }: { view: Exclude<SidebarView, 'tabs'> }) {
  return (
    <div className="sb-view" id="sb-view" role="tabpanel" data-view={view}>
      {view === 'history' ? <HistoryView /> : view === 'archive' ? <ArchiveView /> : view === 'downloads' ? <DownloadsView /> : view === 'extensions' ? <ExtensionsView /> : view === 'notes' ? <NotesView /> : <BoostsView />}
    </div>
  );
}
