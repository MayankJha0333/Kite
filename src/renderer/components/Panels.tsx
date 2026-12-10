import { Component, useEffect, useState, type ReactNode } from 'react';
import { setUi, toast, useKite, type Panel } from '../store';
import { DOCKED, PanelSlot, exitMs, isSheet } from './Sheet';
import { SpaceEditor } from './Spaces';
import { ArchivePage } from './ArchivePage';
import { HistoryPage } from './HistoryPage';
import { BoostEditor, BoostsList } from './Boosts';
import { RoutingPanel } from './Routing';
import { ImportArc } from './ImportArc';
import { ImportBrowser } from './ImportBrowser';
import { DownloadsPanel } from './Downloads';
import { ExtensionsPanel } from './Extensions';
import { Welcome } from './Welcome';
import { Customize } from './Customize';

type Shown = { panel: NonNullable<Panel>; arg?: string };
type Ghost = Shown & { handover: boolean };
const keyOf = (x: Shown | null) => (x ? `${x.panel}:${x.arg ?? ''}` : null);

/** Side sheets (Archive, Boosts, Space editor…). A panel that breaks closes itself with a
 *  message instead of taking the whole window (and your pages) down.
 *
 *  Every way out of a sheet is a change of `ui.panel`, and the exit is drawn from here: the sheet
 *  that was open stays on screen as a ghost and fades while the next thing arrives. When the
 *  next thing is another sheet (Boosts list to editor) the window's dim never lets go: the new
 *  sheet holds it and the old one fades with none of its own. Settings is a page, not a sheet
 *  (see Stage). */
export function Panels() {
  const panel = useKite((st) => (isSheet(st.ui.panel) ? st.ui.panel : null));
  const arg = useKite((st) => (isSheet(st.ui.panel) ? st.ui.panelArg : undefined));
  const cur: Shown | null = panel ? { panel, arg } : null;
  const [seen, setSeen] = useState<Shown | null>(cur);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  // Worked out while rendering, so the exit starts in the same frame as the change.
  if (keyOf(cur) !== keyOf(seen)) {
    setSeen(cur);
    if (seen) setGhost(exitMs() ? { ...seen, handover: !!cur && !DOCKED.includes(cur.panel) && !DOCKED.includes(seen.panel) } : null);
    // Opened again while it was still leaving: the same sheet turns round, it does not start over.
    else if (ghost && keyOf(ghost) === keyOf(cur)) setGhost(null);
  }
  useEffect(() => {
    if (!ghost) return;
    const t = window.setTimeout(() => setGhost((g) => (g === ghost ? null : g)), exitMs() + 40);
    return () => window.clearTimeout(t);
  }, [ghost]);
  const handover = !!ghost?.handover && !!cur;
  const slot = (shown: Shown, leaving: boolean, hand: boolean) => (
    <PanelGuard key={keyOf(shown)!}>
      <PanelSlot.Provider value={{ ghost: leaving, handover: hand }}>
        <PanelSwitch panel={shown.panel} arg={shown.arg} />
      </PanelSlot.Provider>
    </PanelGuard>
  );
  return (
    <div className="panel-host">
      {ghost && slot(ghost, true, ghost.handover)}
      {cur && slot(cur, false, handover)}
    </div>
  );
}

export class PanelGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown) {
    console.error('Kite panel failed:', err);
    setUi({ panel: null, panelArg: undefined });
    toast('That panel hit a problem and was closed. Your tabs are safe.');
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function PanelSwitch({ panel, arg }: { panel: Panel; arg?: string }) {
  if (panel === 'space' && arg) return <SpaceEditor id={arg} />;
  if (panel === 'archive') return <ArchivePage />;
  if (panel === 'history') return <HistoryPage />;
  if (panel === 'boost' && arg) return <BoostEditor key={arg} id={arg} />;
  if (panel === 'boosts') return <BoostsList />;
  if (panel === 'routing') return <RoutingPanel />;
  if (panel === 'import') return <ImportArc />;
  if (panel === 'import-browser') return <ImportBrowser />;
  // Settings is a page inside the page area (see Stage), not a sheet.
  if (panel === 'downloads') return <DownloadsPanel />;
  if (panel === 'extensions') return <ExtensionsPanel />;
  if (panel === 'welcome') return <Welcome />;
  if (panel === 'customize') return <Customize />;
  return null;
}
