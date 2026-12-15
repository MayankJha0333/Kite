// The Archive in the sidebar, picked from the rail: tabs that were cleared or went unused,
// newest first and grouped by day, with a search. Click one to bring it back to Today, or
// delete it; the full Archive page clears the lot.

import { useMemo, useState } from 'react';
import { StickyNote, X } from 'lucide-react';
import { archiveAfterFor, deleteArchived, groupArchive, restoreArchived } from '@shared/archive';
import { displayUrl } from '@shared/url';
import { act, setUi, useKite } from '../../store';
import { selectItem, undoable } from '../../commands';
import { now } from '../../platform';
import { SearchField } from '../Sheet';
import { SiteIcon } from '../SiteIcon';
import { OpenFullPage, SideEmpty, SideLabel, SideView } from './SideView';

export function ArchiveView() {
  const archive = useKite((st) => st.s.archive);
  const auto = useKite((st) => archiveAfterFor(st.s, st.s.activeSpaceId) !== null);
  const [q, setQ] = useState('');
  const groups = useMemo(() => groupArchive(archive, now(), q), [archive, q]);

  return (
    <SideView
      title="Archive"
      testId="side-archive"
      tools={<SearchField placeholder="Search the Archive" value={q} testId="side-archive-search" onChange={setQ} />}
      footer={
        <>
          {archive.length > 0 && <span className="sbv-count" data-testid="side-archive-count">{archive.length.toLocaleString()} {archive.length === 1 ? 'item' : 'items'}</span>}
          <OpenFullPage panel="archive" testId="side-archive-open" />
        </>
      }
    >
      {groups.length === 0 && <SideEmpty testId="side-archive-empty">{q ? `Nothing in the Archive matches “${q.trim()}”.` : auto ? 'Tabs you clear, or stop using, move here. Nothing yet.' : 'Tabs you clear from Today move here. Nothing yet.'}</SideEmpty>}
      {groups.map((g) => (
        <section key={g.label} className="list-group">
          <SideLabel>{g.label}</SideLabel>
          {g.items.map((e) => (
            <div key={e.id} className="list-row" data-testid="side-archive-row" data-title={e.title}>
              <button
                className="list-row-main"
                data-testid="side-archive-restore"
                title="Bring back to Today"
                onClick={() => {
                  const id = act((d) => restoreArchived(d, e.id, now()));
                  if (id) selectItem(id);
                  setUi({ sidebarView: 'tabs' });
                }}
              >
                {e.kind === 'note' ? <StickyNote size={16} /> : <SiteIcon url={e.url} title={e.title} size={16} />}
                <span className="list-row-text">
                  <span className="list-row-title">{e.title || displayUrl(e.url)}</span>
                  <span className="list-row-meta">{e.kind === 'note' ? 'Note' : displayUrl(e.url)}</span>
                </span>
              </button>
              <span className="list-row-actions">
                <button
                  className="icon-btn small"
                  aria-label="Delete from Archive"
                  title="Delete from Archive"
                  data-testid="side-archive-delete"
                  onClick={(ev) => {
                    const row = ev.currentTarget.closest('.list-row');
                    const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('.list-row-main');
                    undoable(e.kind === 'note' ? 'Deleted the note' : 'Removed from the Archive', (d) => deleteArchived(d, e.id));
                    requestAnimationFrame(() => (next ?? document.querySelector<HTMLElement>('[data-testid="side-archive"] .search-field input'))?.focus());
                  }}
                >
                  <X size={14} />
                </button>
              </span>
            </div>
          ))}
        </section>
      ))}
    </SideView>
  );
}
