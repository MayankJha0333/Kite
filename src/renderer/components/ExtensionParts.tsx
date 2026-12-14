import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';
import type { ExtensionPreview, ExtensionSummary } from '@shared/extensions';

/** A letter on a tile, until extensions carry their own icon. */
export function ExtIcon({ name, icon, size = 'md' }: { name: string; icon?: string; size?: 'sm' | 'md' | 'lg' }) {
  const [broken, setBroken] = useState(false);
  if (icon && !broken) return <img className="ext-icon" data-size={size} data-img src={icon} alt="" draggable={false} onError={() => setBroken(true)} />;
  return (
    <span className="ext-icon" data-size={size} aria-hidden="true">
      {(Array.from(name.trim())[0] ?? '?').toUpperCase()}
    </span>
  );
}

export function ExtensionAccess({ info, heading = 'It can' }: { info: Pick<ExtensionSummary, 'access' | 'sites'>; heading?: string }) {
  const named = info.sites.length > 0 && info.sites[0] !== 'All websites';
  return (
    <div className="ext-cols">
      <div>
        <h4 className="section-label">{heading}</h4>
        <ul data-testid="ext-access">
          {info.access.length ? info.access.map((a) => <li key={a}>{a}</li>) : <li>Nothing beyond its own pages</li>}
        </ul>
        {named && <p className="muted ext-sites" data-testid="ext-sites">On: {info.sites.join(', ')}</p>}
      </div>
    </div>
  );
}

/** One line, plain words, for what an extension can reach: the first thing Chrome asks about. */
export function accessSummary(info: Pick<ExtensionSummary, 'access' | 'sites'>): string {
  const all = info.sites[0] === 'All websites';
  if (all) return 'Read and change pages on all websites';
  if (info.sites.length === 1) return `Read and change pages on ${info.sites[0]}`;
  if (info.sites.length > 1) return `Read and change pages on ${info.sites.length} websites`;
  const own = info.access[0];
  return own ?? 'Needs no access to your browsing';
}

const FOCUSABLE = 'button:not(:disabled), summary, a[href], input:not(:disabled)';

/**
 * The question asked before anything is installed, as a small dialog: what it is, what it can reach in
 * one line, the full list under Details. Esc cancels, Enter adds, Tab stays inside.
 */
export function ExtensionReview({ preview, busy, onCancel, onInstall }: { preview: ExtensionPreview; busy: boolean; onCancel: () => void; onInstall: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const keep = useRef({ busy, onCancel, onInstall });
  keep.current = { busy, onCancel, onInstall };

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('[data-testid="ext-install"]')?.focus();
    // Capture phase on the window: this dialog answers first, so Esc does not also close the sheet behind it.
    const key = (e: KeyboardEvent) => {
      const dialog = ref.current;
      if (!dialog) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!keep.current.busy) keep.current.onCancel();
      } else if (e.key === 'Enter' && !(e.target as HTMLElement).closest('button, summary, a')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!keep.current.busy) keep.current.onInstall();
      } else if (e.key === 'Tab') {
        const stops = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
        if (!stops.length) return e.preventDefault();
        const at = document.activeElement;
        const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
        if (at === edge || !dialog.contains(at)) {
          e.preventDefault();
          (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
        }
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      if (before?.isConnected && before !== document.body && !(before as HTMLButtonElement).disabled) before.focus({ preventScroll: true });
      // Asked from the store bar, whose button was disabled while the question was open: its bar is the next stop.
      else requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) document.querySelector<HTMLElement>('[data-testid="store-bar-open"], [data-testid="store-bar-add"]')?.focus({ preventScroll: true });
      });
    };
  }, []);

  const dialog = (
    <div className="ext-dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <section ref={ref} className="ext-dialog" role="dialog" aria-modal="true" aria-labelledby="ext-dialog-title" data-testid="ext-review">
        <div className="ext-dialog-head">
          <ExtIcon name={preview.name} icon={preview.icon} size="lg" />
          <div className="ext-dialog-title">
            <h3 id="ext-dialog-title">Add “{preview.name}”?</h3>
            <p className="muted" data-testid="ext-summary">{accessSummary(preview)}</p>
          </div>
        </div>
        <details className="disclosure ext-dialog-details" data-testid="ext-dialog-details">
          <summary>Details</summary>
          <p className="muted ext-dialog-meta">Version {preview.version} · Manifest V{preview.manifestVersion}{preview.description ? ` · ${preview.description}` : ''}</p>
          <ExtensionAccess info={preview} heading="It will be able to" />
          <p className="muted ext-dialog-trust">Only add extensions you trust. One that can read every website can see what you type there, passwords included.</p>
        </details>
        <div className="ext-dialog-actions">
          <button className="btn" data-testid="ext-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn primary" data-testid="ext-install" disabled={busy} onClick={onInstall}>{busy ? 'Adding…' : 'Add extension'}</button>
        </div>
      </section>
    </div>
  );
  // Over everything in the window, wherever it was asked from.
  const root = document.querySelector('.app');
  return root ? createPortal(dialog, root) : dialog;
}

/** A failed install or lookup, where it happened, with a way to try again. */
export function ExtensionError({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="notice danger ext-error" role="alert" data-testid="ext-error">
      <AlertTriangle size={14} aria-hidden="true" />
      <span className="ext-error-text">{text}</span>
      {onRetry && <button className="btn small" data-testid="ext-retry" onClick={onRetry}>Try again</button>}
    </div>
  );
}

/** Stand-in cards while the installed list is on its way. */
export function ExtensionSkeleton() {
  return (
    <div className="ext-grid" data-testid="ext-loading" aria-busy="true" aria-label="Loading extensions">
      {[0, 1, 2].map((i) => (
        <div className="ext-card ext-skeleton" key={i} aria-hidden="true">
          <div className="ext-card-head"><span className="ext-icon" data-size="lg" /><span className="ext-skeleton-line" style={{ width: '55%' }} /></div>
          <span className="ext-skeleton-line" />
          <span className="ext-skeleton-line" style={{ width: '70%' }} />
        </div>
      ))}
    </div>
  );
}
