// What the Downloads button says while files come down and as they finish, wherever the
// button is: on the rail, or at the sidebar's foot while the rail is out of sight. One ring
// for everything on its way; it closes and draws a check (or shows a still mark for a
// failure) when the last one ends, then the button is itself again.

import { Download } from 'lucide-react';
import { create } from 'zustand';
import type { DownloadEntry } from '@shared/downloads';
import { setUi, useKite } from '../../store';

export type DownloadPhase = 'idle' | 'busy' | 'done' | 'failed';

/** How long the check, or the failure's mark, stays before the button is itself again. */
const HOLD_MS = 1600;

/** `p` is the share of everything on its way that has arrived; null when no size is known. */
export const useDownloadStatus = create<{ phase: DownloadPhase; p: number | null }>(() => ({ phase: 'idle', p: null }));

/** The downloads of this run: from the first one coming in until none is. A finished one still counts, so the ring never goes back. */
const batch = new Set<string>();
let hold: ReturnType<typeof setTimeout> | undefined;

function follow(list: readonly DownloadEntry[]) {
  const live = list.filter((d) => d.state === 'progressing');
  if (live.length) {
    clearTimeout(hold);
    live.forEach((d) => batch.add(d.id));
    const counted = list.filter((d) => batch.has(d.id) && (d.state === 'progressing' || d.state === 'completed') && d.total > 0);
    const known = live.some((d) => d.total > 0);
    const p = known ? Math.min(1, counted.reduce((n, d) => n + d.received, 0) / counted.reduce((n, d) => n + d.total, 0)) : null;
    useDownloadStatus.setState({ phase: 'busy', p });
    return;
  }
  if (!batch.size) return;
  const ended = list.filter((d) => batch.has(d.id));
  batch.clear();
  // Paused or called off, nothing has finished and nothing has gone wrong: there is nothing to say.
  const paused = ended.some((d) => d.state === 'paused');
  const phase: DownloadPhase = paused ? 'idle' : ended.some((d) => d.state === 'failed') ? 'failed' : ended.some((d) => d.state === 'completed') ? 'done' : 'idle';
  useDownloadStatus.setState((s) => ({ phase, p: phase === 'done' ? 1 : s.p }));
  if (phase !== 'idle') hold = setTimeout(() => useDownloadStatus.setState({ phase: 'idle', p: null }), HOLD_MS);
}

follow(useKite.getState().ui.downloads);
useKite.subscribe((st, prev) => st.ui.downloads !== prev.ui.downloads && follow(st.ui.downloads));

/** The Downloads icon, with the string curled round it while there is something to say. */
export function DownloadFace() {
  const { phase, p } = useDownloadStatus();
  const unknown = phase === 'busy' && p === null;
  return (
    <span className="dl-face" data-phase={phase} data-testid="dl-face" aria-hidden="true">
      <Download size={16} />
      {phase !== 'idle' && (
        <svg className="dl-progress" viewBox="0 0 26 26" data-unknown={unknown || undefined}>
          <circle className="dl-progress-track" cx="13" cy="13" r="12" />
          {/* Unknown size: a quarter of it, going round. */}
          <circle className="dl-progress-done" cx="13" cy="13" r="12" pathLength={1} strokeDasharray="1 1" strokeDashoffset={unknown ? 0.75 : 1 - (p ?? 0)} data-ambient={unknown || undefined} />
        </svg>
      )}
      {(phase === 'done' || phase === 'failed') && (
        <svg className="dl-mark" viewBox="0 0 26 26">
          {phase === 'done' ? <path d="M8.5 13.5 11.7 16.7 17.8 9.8" pathLength={1} /> : <path d="M13 8v6.5M13 17.6v.2" />}
        </svg>
      )}
    </span>
  );
}

/** The ring's home while the rail is out of sight: at the foot of whatever the sidebar shows, only while there is something to say. */
export function DownloadStatus() {
  const phase = useDownloadStatus((s) => s.phase);
  if (phase === 'idle') return null;
  const label = phase === 'busy' ? 'Downloads: coming in' : phase === 'done' ? 'Downloads: finished' : 'Downloads: needs a look';
  return (
    <button className="icon-btn dl-home" data-dl={phase} data-testid="dl-home" aria-label={label} title={label} onClick={() => setUi({ sidebarView: 'downloads' })}>
      <DownloadFace />
    </button>
  );
}
