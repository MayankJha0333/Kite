// Small pieces of the extension screens: the icon tile, the verdict, what an extension can do, and the review before one is added.

import { useState } from 'react';
import { AlertTriangle, Ban, CircleAlert, CircleCheck } from 'lucide-react';
import { VERDICT_LABEL, type ExtensionPreview, type ExtensionSummary, type ExtensionVerdict } from '@shared/extensions';

const VERDICT_ICON = { works: CircleCheck, partial: CircleAlert, 'wont-work': Ban } as const;

/** Works / Partly works / Won't work in Kite: the reason is on hover. Nothing when the manifest wasn't readable. */
export function VerdictChip({ verdict }: { verdict?: ExtensionVerdict }) {
  if (!verdict) return null;
  const Icon = VERDICT_ICON[verdict.level];
  return (
    <span className="verdict-chip" data-level={verdict.level} data-testid="ext-verdict" title={verdict.reason}>
      <Icon size={12} aria-hidden="true" /> {VERDICT_LABEL[verdict.level]}
    </span>
  );
}

/** The verdict in full, with its reason: the first thing the review and Details say. */
export function VerdictCallout({ verdict }: { verdict?: ExtensionVerdict }) {
  if (!verdict) return null;
  const Icon = VERDICT_ICON[verdict.level];
  return (
    <div className="verdict-callout" data-level={verdict.level} data-testid="ext-verdict-callout" role={verdict.level === 'wont-work' ? 'alert' : 'note'}>
      <Icon size={16} aria-hidden="true" />
      <div>
        <b>{VERDICT_LABEL[verdict.level]}</b>
        <p>{verdict.reason}</p>
      </div>
    </div>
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
          <h4 className="section-label">May not fully work in Kite</h4>
          <ul className="ext-limits" data-testid="ext-limits">{info.limits.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** The question asked before anything is installed: what it will be able to do, in full. */
export function ExtensionReview({ preview, busy, onCancel, onInstall }: { preview: ExtensionPreview; busy: boolean; onCancel: () => void; onInstall: () => void }) {
  const futile = preview.verdict?.level === 'wont-work';
  return (
    <div className="ext-review" data-testid="ext-review">
      <h3 className="ext-ask"><ExtIcon name={preview.name} icon={preview.icon} size="md" /> Add “{preview.name}”?</h3>
      <p className="muted">Version {preview.version} · Manifest V{preview.manifestVersion}{preview.description ? ` · ${preview.description}` : ''}</p>
      <VerdictCallout verdict={preview.verdict} />
      <ExtensionAccess info={preview} heading="It will be able to" />
      <p className="notice">Only add extensions you trust. One that can read every website can see what you type there, passwords included.</p>
      <div className="ext-review-actions">
        {/* One primary button: for an extension that won't work, the primary one is the way out. */}
        <button className={`btn${futile ? ' primary' : ''}`} data-testid="ext-cancel" onClick={onCancel}>Cancel</button>
        <button className={`btn${futile ? '' : ' primary'}`} data-testid="ext-install" disabled={busy} onClick={onInstall}>{futile ? 'Add anyway' : busy ? 'Adding…' : 'Add extension'}</button>
      </div>
    </div>
  );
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
