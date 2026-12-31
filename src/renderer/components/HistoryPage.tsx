// History: every page you visited, newest first, grouped by day. Search it, open
// a page again, forget one entry, or clear a stretch of time. Each Space keeps its own
// history: the page shows this Space's, and with more than one Space, all of them on request.

import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { clearHistorySince, countHistory, deleteHistoryEntry, groupHistory, spaceHistory, startOfDay } from '@shared/history';
import { activeSpace } from '@shared/tree';
import { displayUrl } from '@shared/url';
import { HOUR, DAY } from '@shared/defaults';
import { act, toast, useKite } from '../store';
import { openUrl, undoable } from '../commands';
import { now } from '../platform';
import { LibraryPane, SearchField, Segmented, closePanel } from './Sheet';
import { SiteIcon } from './SiteIcon';

const PAGE = 150;
const CLEAR_CHOICES: { label: string; done: string; ms: number | null }[] = [
  { label: 'Last hour', done: 'Cleared the last hour of history', ms: HOUR },
  { label: 'Today', done: 'Cleared today’s history', ms: DAY },
  { label: 'Last 7 days', done: 'Cleared the last 7 days of history', ms: 7 * DAY },
  { label: 'Everything', done: 'Cleared all history', ms: null },
];

const timeOf = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function HistoryPage() {
  const all = useKite((st) => st.s.history);
  const spaceId = useKite((st) => st.s.activeSpaceId);
  const spaceName = useKite((st) => activeSpace(st.s).name);
  const spaces = useKite((st) => st.s.spaces);
  const [scope, setScope] = useState<'space' | 'all'>('space');
  const mine = scope === 'space' || spaces.length < 2;
  // What clearing and removing reach: this Space's history (and what belongs to none), or every Space's.
  const only = mine ? spaceId : undefined;
  const history = useMemo(() => (mine ? spaceHistory(all, spaceId) : all), [all, mine, spaceId]);
  const nameOf = (id: string | undefined) => (id ? spaces.find((x) => x.id === id)?.name : undefined);
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [clearing, setClearing] = useState(false);
  const total = useMemo(() => countHistory(history, q), [history, q]);
  const groups = useMemo(() => groupHistory(history, now(), q, limit), [history, q, limit]);
  const shown = groups.reduce((n, g) => n + g.items.length, 0);
  const stats = useMemo(() => {
    const t = now();
    const day = startOfDay(t);
    const count = (since: number) => history.filter((h) => h.lastVisitAt >= since).length.toLocaleString();
    return [
      { label: 'Today', value: count(day) },
      { label: 'Last 7 days', value: count(t - 7 * DAY) },
      { label: 'All time', value: history.length.toLocaleString() },
    ];
  }, [history]);

  const clear = (c: (typeof CLEAR_CHOICES)[number]) => {
    // "Today" is since midnight, not the last 24 hours.
    const ms = c.ms === DAY ? now() - startOfDay(now()) : c.ms;
    let n = 0;
    undoable(c.done, (d) => void (n = clearHistorySince(d, now(), ms, only)));
    setClearing(false);
    if (!n) toast('Nothing to clear');
  };

  return (
    <LibraryPane
      title="History"
      subtitle={mine && spaces.length > 1 ? `Pages you’ve visited in “${spaceName}”, newest first. Nothing here leaves this computer.` : 'Pages you’ve visited, newest first. Nothing here leaves this computer.'}
      testId="history-page"
      listKey={`${q}|${scope}|${limit}`}
      stats={history.length > 0 ? stats : undefined}
      actions={
        spaces.length > 1 && (
          <Segmented
            testId="history-scope"
            label="Whose history"
            value={scope}
            onChange={(v) => { setScope(v); setLimit(PAGE); }}
            options={[{ value: 'space', label: 'This Space' }, { value: 'all', label: 'All Spaces' }]}
          />
        )
      }
      tools={<SearchField autoFocus placeholder="Search history" value={q} testId="history-search" onChange={(v) => { setQ(v); setLimit(PAGE); }} />}
      footer={
        <>
          {history.length > 0 &&
            (clearing ? (
              <span className="inline-form" data-testid="history-clear-choices">
                <span className="muted">Clear</span>
                {CLEAR_CHOICES.map((c) => (
                  <button key={c.label} className={`btn small${c.ms === null ? ' danger' : ''}`} data-testid={`history-clear-${c.ms ?? 'all'}`} onClick={() => clear(c)}>
                    {c.label}
                  </button>
                ))}
                <button className="btn small ghost" onClick={() => setClearing(false)}>Cancel</button>
              </span>
            ) : (
              <button className="btn danger ghost" data-testid="history-clear" onClick={() => setClearing(true)}>Clear history…</button>
            ))}
          <span className="spacer" />
          {history.length > 0 && <span className="muted" data-testid="history-count">{q ? `${total.toLocaleString()} ${total === 1 ? 'page matches' : 'pages match'}` : `${total.toLocaleString()} ${total === 1 ? 'page' : 'pages'}`}</span>}
        </>
      }
    >
      {groups.length === 0 && (
        <div className="empty" data-field data-testid="history-empty">
          <div className="contour-field" aria-hidden="true" />
          <p>{q ? `Nothing in your history matches “${q.trim()}”. Try another word, or part of the address.` : 'Pages you visit are listed here, newest first. Nothing yet.'}</p>
        </div>
      )}
      {groups.map((g) => (
        <section key={g.day} className="list-group" data-move={`day-${g.day}`} data-testid="history-group">
          <h3 className="section-label arch-day">{g.label}</h3>
          {g.items.map((h) => (
            <div key={`${h.spaceId ?? ''}|${h.url}`} data-move={`${h.spaceId ?? ''}|${h.url}`} className="list-row" data-testid="history-row" data-url={h.url}>
              <button
                className="list-row-main"
                data-testid="history-open"
                title={`${h.url}\nOpen in a new tab (⌘-click: in the background)`}
                onClick={(e) => {
                  openUrl(h.url, e.metaKey || e.ctrlKey ? 'background' : 'new');
                  if (!(e.metaKey || e.ctrlKey)) closePanel();
                }}
              >
                <SiteIcon url={h.url} title={h.title} size={16} />
                <span className="list-row-text">
                  <span className="list-row-title">{h.title || displayUrl(h.url)}</span>
                  <span className="list-row-meta">
                    {displayUrl(h.url)}
                    {h.visits > 1 ? ` · ${h.visits} visits` : ''}
                    {!mine && nameOf(h.spaceId) ? ` · ${nameOf(h.spaceId)}` : ''}
                  </span>
                </span>
                <span className="list-row-aside">{timeOf(h.lastVisitAt)}</span>
              </button>
              <span className="list-row-actions">
                <button className="icon-btn small" aria-label="Remove from history" title="Remove from history" data-testid="history-delete" onClick={(e) => {
                  const row = e.currentTarget.closest('.list-row');
                  const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('.list-row-main');
                  act((d) => deleteHistoryEntry(d, h.url, mine ? spaceId : h.spaceId));
                  requestAnimationFrame(() => (next ?? document.querySelector<HTMLElement>('.lib-pane .search-field input'))?.focus());
                }}>
                  <X size={14} />
                </button>
              </span>
            </div>
          ))}
        </section>
      ))}
      {shown < total && (
        <div className="list-more">
          <button className="btn small" data-testid="history-more" onClick={() => setLimit((n) => n + PAGE)}>
            Show {Math.min(PAGE, total - shown)} more
          </button>
        </div>
      )}
    </LibraryPane>
  );
}
