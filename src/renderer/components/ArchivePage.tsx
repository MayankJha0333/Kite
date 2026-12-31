// The Archive: tabs that were cleared or went unused, newest first, grouped by day.
// Click one to bring it back; delete one, or clear the lot.

import { useMemo, useState } from 'react';
import { X, StickyNote } from 'lucide-react';
import { groupArchive, restoreArchived, deleteArchived, clearArchive, archiveAfterFor } from '@shared/archive';
import { ARCHIVE_CHOICES } from '@shared/defaults';
import { displayUrl } from '@shared/url';
import { act, useKite } from '../store';
import { selectItem, undoable } from '../commands';
import { now } from '../platform';
import { LibraryPane, SearchField, closePanel } from './Sheet';
import { SiteIcon } from './SiteIcon';
import { themeVars } from '../theme';
import { useSystemDark } from '../systemDark';

/** "12 hours", for the sentences below; null when auto-archive is off for this Space. */
function afterText(ms: number | null): string | null {
  if (ms === null) return null;
  return ARCHIVE_CHOICES.find((x) => x.ms === ms)?.label ?? `${Math.round(ms / 60000)} minutes`;
}

const WHY = { auto: 'auto-archived', cleared: 'cleared', manual: 'archived' } as const;
const timeOf = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function ArchivePage() {
  const archive = useKite((st) => st.s.archive);
  const after = useKite((st) => afterText(archiveAfterFor(st.s, st.s.activeSpaceId)));
  const spaces = useKite((st) => st.s.spaces);
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState(false);
  const groups = useMemo(() => groupArchive(archive, now(), q), [archive, q]);
  const spaceName = (id: string) => spaces.find((x) => x.id === id);
  // Each Space's own accent, for the stripe on the tabs that came from it.
  const settings = useKite((st) => st.s.settings);
  const systemDark = useSystemDark();
  const accents = useMemo(() => new Map(spaces.map((x) => [x.id, themeVars(x.theme, settings, systemDark)['--accent']])), [spaces, settings, systemDark]);
  const stats = useMemo(() => {
    const day = new Date(now()).setHours(0, 0, 0, 0);
    const notes = archive.filter((e) => e.kind === 'note').length;
    return [
      { label: 'Tidied today', value: archive.filter((e) => e.archivedAt >= day).length.toLocaleString() },
      { label: 'Tabs', value: (archive.length - notes).toLocaleString() },
      { label: 'Notes', value: notes.toLocaleString() },
    ];
  }, [archive]);

  return (
    <LibraryPane
      title="Archive"
      subtitle={
        <>
          {after ? `Unpinned tabs you haven’t used for ${after} move here by themselves.` : 'Auto-archive is off for this Space.'}{' '}
          <button className="link" data-testid="archive-settings" onClick={() => closePanel({ panel: 'settings', panelArg: 'tabs' })}>Change</button>
        </>
      }
      testId="archive-page"
      listKey={q}
      stats={archive.length > 0 ? stats : undefined}
      tools={<SearchField autoFocus placeholder="Search the Archive" value={q} testId="archive-search" onChange={setQ} />}
      footer={
        <>
          {archive.length > 0 &&
            (confirm ? (
              <span className="inline-form">
                <span className="muted">Delete everything in the Archive?</span>
                <button className="btn small danger" data-testid="archive-clear-confirm" onClick={() => { undoable(`Cleared the Archive (${archive.length.toLocaleString()} ${archive.length === 1 ? 'item' : 'items'})`, clearArchive); setConfirm(false); }}>Clear Archive</button>
                <button className="btn small ghost" onClick={() => setConfirm(false)}>Cancel</button>
              </span>
            ) : (
              <button className="btn danger ghost" data-testid="archive-clear" onClick={() => setConfirm(true)}>Clear Archive…</button>
            ))}
          <span className="spacer" />
          {archive.length > 0 && <span className="muted" data-testid="archive-count">{archive.length.toLocaleString()} {archive.length === 1 ? 'item' : 'items'}</span>}
        </>
      }
    >
      {groups.length === 0 && (
        <div className="empty" data-field data-testid="archive-empty">
          <div className="contour-field" aria-hidden="true" />
          <p>{q ? `Nothing in the Archive matches “${q.trim()}”. Try another word, or part of the address.` : after ? `Tabs you clear, or haven’t used for ${after}, move here. Nothing yet.` : 'Tabs you clear from Today move here. Nothing yet.'}</p>
        </div>
      )}
      {groups.map((g) => (
        <section key={g.label} className="list-group" data-move={`day-${g.label}`}>
          <h3 className="section-label arch-day">{g.label}</h3>
          {g.items.map((e) => {
            const sp = spaceName(e.spaceId);
            return (
              // --c: the Space it came from, for the stripe down the row's edge.
              <div key={e.id} data-move={e.id} className="list-row" data-testid="archive-row" data-title={e.title} style={{ ['--c' as string]: accents.get(e.spaceId) ?? 'var(--ink-4)' }}>
                <button
                  className="list-row-main"
                  data-testid="archive-restore"
                  title="Bring back to Today"
                  onClick={() => {
                    const id = act((d) => restoreArchived(d, e.id, now()));
                    if (id) selectItem(id);
                    closePanel();
                  }}
                >
                  <span className="arch-glyph">{e.kind === 'note' ? <StickyNote size={16} /> : <SiteIcon url={e.url} title={e.title} size={16} />}</span>
                  <span className="list-row-text">
                    <span className="list-row-title">{e.title || displayUrl(e.url)}</span>
                    <span className="list-row-meta">
                      {e.kind === 'note' ? 'Note' : displayUrl(e.url)} · {sp ? `${sp.icon} ${sp.name}` : 'Deleted Space'} · {WHY[e.reason] ?? 'archived'}
                    </span>
                  </span>
                  <span className="list-row-aside">{timeOf(e.archivedAt)}</span>
                </button>
                <span className="list-row-actions">
                  <button className="icon-btn small" aria-label="Delete from Archive" title="Delete from Archive" data-testid="archive-delete" onClick={(ev) => {
                  const row = ev.currentTarget.closest('.list-row');
                  const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('.list-row-main');
                  undoable(e.kind === 'note' ? 'Deleted the note' : 'Removed from the Archive', (d) => deleteArchived(d, e.id));
                  requestAnimationFrame(() => (next ?? document.querySelector<HTMLElement>('.lib-pane .search-field input'))?.focus());
                }}>
                    <X size={14} />
                  </button>
                </span>
              </div>
            );
          })}
        </section>
      ))}
    </LibraryPane>
  );
}
