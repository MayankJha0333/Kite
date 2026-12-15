// The sidebar's Notes view (picked from the rail): every note in this Space, the one you
// edited last first. Search them, open one, or start a new one.

import { useMemo, useState } from 'react';
import { Plus, StickyNote } from 'lucide-react';
import { noteText } from '@shared/notes';
import * as ops from '@shared/ops';
import { flatAll } from '@shared/tree';
import type { NoteItem } from '@shared/types';
import { setUi, useKite } from '../../store';
import { actions, selectItem } from '../../commands';
import { now } from '../../platform';
import { SearchField } from '../Sheet';
import { SideEmpty, SideView } from './SideView';

/** "Today, 5:14 PM", "Yesterday", or "12 Dec" (with the year once it is not this one). */
function whenText(t: number, at: number): string {
  const d = new Date(t);
  const today = new Date(at).setHours(0, 0, 0, 0);
  if (t >= today) return `Today, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  if (t >= today - 24 * 60 * 60 * 1000) return 'Yesterday';
  return d.toLocaleDateString(undefined, d.getFullYear() === new Date(at).getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

export function NotesView() {
  const items = useKite((st) => st.s.items);
  const spaces = useKite((st) => st.s.spaces);
  const spaceId = useKite((st) => st.s.activeSpaceId);
  const activeId = useKite((st) => ops.activeItemId(st.s) ?? null);
  const [q, setQ] = useState('');

  const notes = useMemo(() => {
    const s = useKite.getState().s;
    return flatAll(s, spaceId)
      .map((id) => items[id])
      .filter((it): it is NoteItem => it?.kind === 'note')
      .sort((a, b) => b.updatedAt - a.updatedAt);
    // `spaces` is read so the list follows notes moved, pinned or archived.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, spaces, spaceId]);

  const word = q.trim().toLowerCase();
  const shown = useMemo(() => (word ? notes.filter((n) => n.title.toLowerCase().includes(word) || noteText(n.html).toLowerCase().includes(word)) : notes), [notes, word]);
  const at = now();

  return (
    <SideView
      title="Notes"
      testId="side-notes"
      actions={
        <button className="icon-btn small" aria-label="New note" title="New note" data-testid="side-notes-new" onClick={() => { actions.newNote(); setUi({ sidebarView: 'tabs' }); }}>
          <Plus size={14} />
        </button>
      }
      tools={notes.length > 0 ? <SearchField placeholder="Search notes" value={q} testId="side-notes-search" onChange={setQ} /> : undefined}
      footer={notes.length > 0 ? <span className="sbv-count" data-testid="side-notes-count">{notes.length.toLocaleString()} {notes.length === 1 ? 'note' : 'notes'}</span> : undefined}
    >
      {notes.length === 0 && <SideEmpty testId="side-notes-empty">Notes you write in this Space are listed here. Nothing yet.</SideEmpty>}
      {notes.length > 0 && shown.length === 0 && <SideEmpty testId="side-notes-nomatch">No note matches “{q.trim()}”.</SideEmpty>}
      {shown.map((n) => (
        <div key={n.id} className="list-row" data-testid="side-note-row" data-on={n.id === activeId || undefined}>
          <button className="list-row-main" title={n.title} aria-current={n.id === activeId ? 'page' : undefined} onClick={() => selectItem(n.id)}>
            <StickyNote size={16} />
            <span className="list-row-text">
              <span className="list-row-title">{n.title}</span>
              <span className="list-row-meta">{whenText(n.updatedAt, at)}</span>
            </span>
          </button>
        </div>
      ))}
    </SideView>
  );
}
