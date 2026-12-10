// The small popover that adds or edits a Favorite, anchored to the tile it belongs to.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ID } from '@shared/types';
import { usePopoverExit } from '../usePopoverExit';

export interface ShortcutDraft {
  id?: ID;
  name: string;
  url: string;
}

interface Props {
  draft: ShortcutDraft;
  anchor: HTMLElement | null;
  onChange: (draft: ShortcutDraft) => void;
  onSave: () => void;
  onClose: () => void;
  /** Closes without taking focus back, for a click that landed somewhere else. */
  onDismiss: () => void;
  onRemove?: () => void;
  /** The address is not one: say so under the field. */
  addressError?: boolean;
}

const WIDTH = 296;

export function ShortcutPopover({ draft, anchor, onChange, onSave, onClose, onDismiss, onRemove, addressError }: Props) {
  const box = useRef<HTMLFormElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; ox: number } | null>(null);
  // Cancel and a click elsewhere fade it out; Esc, Save and Remove take it away at once.
  const exit = usePopoverExit();

  // It hangs under its tile, centred on it, and stays inside the page column.
  useLayoutEffect(() => {
    const parent = box.current?.offsetParent as HTMLElement | null;
    if (!anchor || !parent) return;
    const a = anchor.getBoundingClientRect();
    const p = parent.getBoundingClientRect();
    const left = Math.max(0, Math.min(p.width - WIDTH, a.left + a.width / 2 - p.left - WIDTH / 2));
    // It grows from the thing that opened it, which is not always its own middle (Add sits at the header's end).
    setAt({ left, top: a.bottom - p.top + 6, ox: a.left + a.width / 2 - p.left - left });
  }, [anchor]);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !anchor?.contains(t)) exit.leave(onDismiss);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, onDismiss, exit.leave]);

  return (
    <form
      ref={box}
      className="shortcut-pop"
      role="dialog"
      aria-label={draft.id ? 'Edit site' : 'Add a site'}
      data-testid="shortcut-editor"
      {...exit.props}
      style={at ? { left: at.left, top: at.top, width: WIDTH, transformOrigin: `${at.ox}px 0` } : { width: WIDTH }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!exit.leaving) onSave();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <label className="shortcut-pop-field">
        <span>Address</span>
        <input className="input" placeholder="example.com" autoFocus autoComplete="off" spellCheck={false} value={draft.url} data-testid="shortcut-url" aria-invalid={addressError || undefined} aria-describedby={addressError ? 'shortcut-url-error' : undefined} onChange={(e) => onChange({ ...draft, url: e.target.value })} />
        {addressError && (
          <p className="shortcut-pop-error" id="shortcut-url-error" role="alert" data-testid="shortcut-error">
            Type a web address, like example.com
          </p>
        )}
      </label>
      <label className="shortcut-pop-field">
        <span>Name</span>
        <input className="input" placeholder="Optional" autoComplete="off" value={draft.name} data-testid="shortcut-name" onChange={(e) => onChange({ ...draft, name: e.target.value })} />
      </label>
      <div className="shortcut-pop-actions">
        {onRemove && (
          <button type="button" className="btn danger" data-testid="shortcut-remove-btn" onClick={onRemove}>
            Remove
          </button>
        )}
        <span className="shortcut-pop-gap" />
        <button type="button" className="btn" onClick={() => exit.leave(onClose)}>
          Cancel
        </button>
        <button className="btn primary" data-testid="shortcut-save" disabled={!draft.url.trim()}>
          {draft.id ? 'Save' : 'Add'}
        </button>
      </div>
    </form>
  );
}
