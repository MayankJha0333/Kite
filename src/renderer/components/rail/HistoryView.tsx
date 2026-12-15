// History in the sidebar, picked from the rail: this Space's latest pages, newest first and
// grouped by day, with a search. Open a page again or forget one; the full History page has
// the rest (every Space, clearing a stretch of time).

import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { countHistory, deleteHistoryEntry, groupHistory, spaceHistory } from '@shared/history';
import { displayUrl } from '@shared/url';
import { act, setUi, useKite } from '../../store';
import { openUrl } from '../../commands';
import { now } from '../../platform';
import { SearchField } from '../Sheet';
import { SiteIcon } from '../SiteIcon';
import { OpenFullPage, SideEmpty, SideLabel, SideView } from './SideView';

/** The sidebar shows the latest few; the full page has them all. */
const LIMIT = 60;

export function HistoryView() {
  const all = useKite((st) => st.s.history);
  const spaceId = useKite((st) => st.s.activeSpaceId);
  const history = useMemo(() => spaceHistory(all, spaceId), [all, spaceId]);
  const [q, setQ] = useState('');
  const total = useMemo(() => countHistory(history, q), [history, q]);
  const groups = useMemo(() => groupHistory(history, now(), q, LIMIT), [history, q]);

  return (
    <SideView
      title="History"
      testId="side-history"
      tools={<SearchField placeholder="Search history" value={q} testId="side-history-search" onChange={setQ} />}
      footer={
        <>
          {history.length > 0 && <span className="sbv-count" data-testid="side-history-count">{q ? `${total.toLocaleString()} ${total === 1 ? 'match' : 'matches'}` : `${total.toLocaleString()} ${total === 1 ? 'page' : 'pages'}`}</span>}
          <OpenFullPage panel="history" testId="side-history-open" />
        </>
      }
    >
      {groups.length === 0 && <SideEmpty testId="side-history-empty">{q ? `Nothing in your history matches “${q.trim()}”.` : 'Pages you visit are listed here, newest first. Nothing yet.'}</SideEmpty>}
      {groups.map((g) => (
        <section key={g.day} className="list-group" data-testid="side-history-group">
          <SideLabel>{g.label}</SideLabel>
          {g.items.map((h) => (
            <div key={`${h.spaceId ?? ''}|${h.url}`} className="list-row" data-testid="side-history-row" data-url={h.url}>
              <button
                className="list-row-main"
                data-testid="side-history-open-row"
                title={`${h.url}\nOpen in a new tab (⌘-click: in the background)`}
                onClick={(e) => {
                  const background = e.metaKey || e.ctrlKey;
                  openUrl(h.url, background ? 'background' : 'new');
                  if (!background) setUi({ sidebarView: 'tabs' });
                }}
              >
                <SiteIcon url={h.url} title={h.title} size={16} />
                <span className="list-row-text">
                  <span className="list-row-title">{h.title || displayUrl(h.url)}</span>
                  <span className="list-row-meta">{displayUrl(h.url)}</span>
                </span>
              </button>
              <span className="list-row-actions">
                <button
                  className="icon-btn small"
                  aria-label="Remove from history"
                  title="Remove from history"
                  data-testid="side-history-delete"
                  onClick={(e) => {
                    const row = e.currentTarget.closest('.list-row');
                    const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('.list-row-main');
                    act((d) => deleteHistoryEntry(d, h.url, spaceId));
                    requestAnimationFrame(() => (next ?? document.querySelector<HTMLElement>('[data-testid="side-history"] .search-field input'))?.focus());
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
