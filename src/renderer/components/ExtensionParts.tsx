import { useState } from 'react';
// Small pieces of the extension screens: the icon tile, what an extension can do, and the review before one is added.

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
  return (
    <div className="ext-review" data-testid="ext-review">
      <h3 className="ext-ask"><ExtIcon name={preview.name} icon={preview.icon} size="md" /> Add “{preview.name}”?</h3>
      <p className="muted">Version {preview.version} · Manifest V{preview.manifestVersion}{preview.description ? ` · ${preview.description}` : ''}</p>
      <ExtensionAccess info={preview} heading="It will be able to" />
      <p className="notice">Only add extensions you trust. One that can read every website can see what you type there, passwords included.</p>
      <div className="ext-review-actions">
        <button className="btn" data-testid="ext-cancel" onClick={onCancel}>Cancel</button>
        <button className="btn primary" data-testid="ext-install" disabled={busy} onClick={onInstall}>Add extension</button>
      </div>
    </div>
  );
}

export function ExtensionError({ text }: { text: string }) {
  return (
    <p className="notice danger" role="alert" data-testid="ext-error">
      <AlertTriangle size={14} aria-hidden="true" /> {text}
    </p>
  );
}
