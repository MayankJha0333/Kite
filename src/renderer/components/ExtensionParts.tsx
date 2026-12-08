// Small pieces of the extension screens: the icon tile, the verdict, what an extension can do, and the review before one is added.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Ban, CircleAlert, CircleCheck } from 'lucide-react';
import { VERDICT_LABEL, type ExtensionPreview, type ExtensionSummary, type ExtensionVerdict } from '@shared/extensions';

const VERDICT_ICON = { works: CircleCheck, partial: CircleAlert, 'wont-work': Ban } as const;

/** Works / Partly works / Won't work in Kite: the reason is on hover. Nothing when the manifest wasn't readable. */
export function VerdictChip({ verdict }: { verdict?: ExtensionVerdict }) {
  if (!verdict) return null;
  const Icon = VERDICT_ICON[verdict.level];
  return (
    <span className="verdict-chip" data-level={verdict.level} data-testid="ext-verdict" title={verdict.reason} role="img" aria-label={`${VERDICT_LABEL[verdict.level]}: ${verdict.reason}`}>
      <Icon size={12} aria-hidden="true" /> {VERDICT_LABEL[verdict.level]}
    </span>
  );
}

/** The verdict as one quiet line with its reason. Nothing when it works: that is the expected case. */
export function VerdictCallout({ verdict }: { verdict?: ExtensionVerdict }) {
  if (!verdict || verdict.level === 'works') return null;
  const Icon = VERDICT_ICON[verdict.level];
  return (
    <p className="verdict-line" data-level={verdict.level} data-testid="ext-verdict-callout" role="note">
      <Icon size={14} aria-hidden="true" />
      <span><b>{VERDICT_LABEL[verdict.level]}.</b> {verdict.reason}</span>
    </p>
  );
}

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

/** What it can do, where, and what may not work, in plain words. */
export function ExtensionAccess({ info, heading = 'It can' }: { info: Pick<ExtensionSummary, 'access' | 'sites' | 'limits'>; heading?: string }) {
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
      {info.limits.length > 0 && (
        <div>
          <h4 className="section-label">Not available in Kite</h4>
          <ul className="ext-limits" data-testid="ext-limits">{info.limits.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      )}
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
  const level = preview.verdict?.level;
  const futile = level === 'wont-work';
  const keep = useRef({ busy, onCancel, onInstall, futile });
  keep.current = { busy, onCancel, onInstall, futile };

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // The default button is the one Return presses: Cancel for an extension that won't work, Add for the rest.
    ref.current?.querySelector<HTMLElement>(keep.current.futile ? '[data-testid="ext-cancel"]' : '[data-testid="ext-install"]')?.focus();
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
        if (keep.current.futile) keep.current.onCancel();
        else if (!keep.current.busy) keep.current.onInstall();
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
        <VerdictCallout verdict={preview.verdict} />
        <details className="disclosure ext-dialog-details" data-testid="ext-dialog-details">
          <summary>Details</summary>
          <p className="muted ext-dialog-meta">Version {preview.version} · Manifest V{preview.manifestVersion}{preview.description ? ` · ${preview.description}` : ''}</p>
          <ExtensionAccess info={preview} heading="It will be able to" />
          <p className="muted ext-dialog-trust">Only add extensions you trust. One that can read every website can see what you type there, passwords included.</p>
        </details>
        <div className="ext-dialog-actions">
          {futile ? (
            <>
              <button className="btn" data-testid="ext-install" disabled={busy} onClick={onInstall}>Add anyway</button>
              <button className="btn primary" data-testid="ext-cancel" onClick={onCancel}>Cancel</button>
            </>
          ) : (
            <>
              <button className="btn" data-testid="ext-cancel" onClick={onCancel}>Cancel</button>
              <button className="btn primary" data-testid="ext-install" disabled={busy} onClick={onInstall}>{busy ? 'Adding…' : 'Add extension'}</button>
            </>
          )}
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
