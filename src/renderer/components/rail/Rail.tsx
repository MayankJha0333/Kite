// The rail: a thin strip of icons down the sidebar's edge. Each one swaps the sidebar to one
// job (your tabs, Downloads, History, Archive, Notes, Boosts), so every tool gets the sidebar's
// full height. Picking the open tool again goes back to your tabs. Extensions are not here:
// they already have their button in the toolbar above.
//
// It is out of sight until the pointer comes near the sidebar's outer edge (anywhere along it,
// or out through it), then stays while the pointer is on or around it, and waits a moment
// before it goes: easy to call, hard to lose.

import { useEffect, useRef, useState } from 'react';
import { Archive, Download, History, PanelsTopLeft, StickyNote, Wand2 } from 'lucide-react';
import { setUi, useKite, type SidebarView } from '../../store';
import { useGlider } from '../../motion';
import { HistoryView } from './HistoryView';
import { ArchiveView } from './ArchiveView';
import { DownloadsView } from './DownloadsView';
import { NotesView } from './NotesView';
import { BoostsView } from './BoostsView';

const VIEWS: { id: SidebarView; label: string; icon: React.ReactNode }[] = [
  { id: 'tabs', label: 'Tabs', icon: <PanelsTopLeft size={16} /> },
  { id: 'downloads', label: 'Downloads', icon: <Download size={16} /> },
  { id: 'history', label: 'History', icon: <History size={16} /> },
  { id: 'archive', label: 'Archive', icon: <Archive size={16} /> },
  { id: 'notes', label: 'Notes', icon: <StickyNote size={16} /> },
  { id: 'boosts', label: 'Boosts', icon: <Wand2 size={16} /> },
];

/** The pointer within this many px of the sidebar's outer edge calls the rail. */
const CALL_WITHIN = 14;
/** It stays while the pointer is within this many px of it. */
const STAY_AROUND = 36;
/** …and for this long after the pointer has gone. */
const HIDE_AFTER = 420;

export function Rail() {
  const view = useKite((st) => st.ui.sidebarView);
  const side = useKite((st) => st.s.settings.sidebarSide);
  const strip = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);
  const shownNow = useRef(false);
  shownNow.current = shown;
  // The open view's mark slides from icon to icon.
  const mark = useGlider(strip, '.rail-btn[data-on]', [view]);

  useEffect(() => {
    const sidebar = strip.current?.closest<HTMLElement>('.sidebar');
    if (!sidebar) return;
    let timer: number | undefined;
    const show = () => {
      window.clearTimeout(timer);
      timer = undefined;
      if (!shownNow.current) setShown(true);
    };
    const hideSoon = (after = HIDE_AFTER) => {
      if (!shownNow.current || timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        setShown(false);
      }, after);
    };
    /** How far the pointer is in from the sidebar's outer edge. */
    const inFromEdge = (x: number) => {
      const box = sidebar.getBoundingClientRect();
      return side === 'left' ? x - box.left : box.right - x;
    };
    const move = (e: PointerEvent) => {
      // A tab being dragged, or the sidebar being resized, is not a call for the rail.
      if (document.body.classList.contains('dragging') || document.body.classList.contains('resizing')) return;
      if (inFromEdge(e.clientX) <= CALL_WITHIN) return show();
      const rail = strip.current?.getBoundingClientRect();
      const around = !!rail && shownNow.current && e.clientX >= rail.left - STAY_AROUND && e.clientX <= rail.right + STAY_AROUND && e.clientY >= rail.top - STAY_AROUND && e.clientY <= rail.bottom + STAY_AROUND;
      if (around) show();
      else hideSoon();
    };
    // Out of the window through the outer edge (an overshoot) still calls it, and it waits a
    // little longer for the pointer to come back; out any other way lets it go.
    const leave = (e: PointerEvent) => {
      const box = sidebar.getBoundingClientRect();
      const overshoot = !e.relatedTarget && inFromEdge(e.clientX) <= CALL_WITHIN && e.clientY > box.top + 4 && e.clientY < box.bottom - 4;
      if (!overshoot) return hideSoon();
      show();
      setTimeout(() => hideSoon(HIDE_AFTER * 4), 0);
    };
    sidebar.addEventListener('pointermove', move);
    sidebar.addEventListener('pointerleave', leave);
    return () => {
      window.clearTimeout(timer);
      sidebar.removeEventListener('pointermove', move);
      sidebar.removeEventListener('pointerleave', leave);
    };
  }, [side]);

  // Downloads: the string under the icon while a file is coming in; a dot when one failed.
  const downloads = useKite((st) => st.ui.downloads);
  const coming = downloads.filter((d) => d.state === 'progressing');
  const known = coming.filter((d) => d.total > 0);
  const p = known.length ? known.reduce((a, d) => a + d.received, 0) / known.reduce((a, d) => a + d.total, 0) : null;
  const failed = !coming.length && downloads.some((d) => d.state === 'failed');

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
    <nav className="sb-rail no-drag" ref={strip} role="tablist" aria-label="Sidebar views" aria-orientation="vertical" data-testid="rail" data-shown={shown || undefined}>
      <div className="glider" ref={mark as React.RefObject<HTMLDivElement>} aria-hidden="true" />
      {VIEWS.map((v, i) => {
        const on = view === v.id;
        const busy = v.id === 'downloads' && coming.length > 0;
        const alert = v.id === 'downloads' && failed;
        const title = busy ? `${v.label}: ${coming.length} coming in` : alert ? `${v.label}: needs a look` : v.label;
        return (
          <button key={v.id} role="tab" className="rail-btn" aria-selected={on} aria-controls="sb-view" aria-label={title} tabIndex={on ? 0 : -1} data-on={on || undefined} data-busy={busy || undefined} data-testid={`rail-${v.id}`} onClick={(e) => { pick(v.id); /* A mouse click leaves no focus (and no keyboard ring) behind. */ if (e.detail > 0) e.currentTarget.blur(); }} onKeyDown={(e) => onKey(e, i)}>
            {v.icon}
            {busy && (p === null ? <span className="thread" data-busy aria-hidden="true" /> : <span className="thread" style={{ ['--p' as string]: p }} aria-hidden="true" />)}
            {alert && <span className="rail-dot" aria-hidden="true" />}
            {/* Its name, beside it at once: no waiting for the system's tooltip. */}
            <span className="rail-tip" aria-hidden="true">{title}</span>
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
      {view === 'history' ? <HistoryView /> : view === 'archive' ? <ArchiveView /> : view === 'downloads' ? <DownloadsView /> : view === 'notes' ? <NotesView /> : <BoostsView />}
    </div>
  );
}
