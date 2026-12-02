// One installed extension as a card: on/off, what it is, what's waiting for a yes, and what to do with it.

import { useState } from 'react';
import { AlertTriangle, Info, Settings2, Trash2 } from 'lucide-react';
import { SOURCE_LABEL, agoText, type ExtensionInfo } from '@shared/extensions';
import { bridge } from '../platform';
import { toast } from '../store';
import { Toggle } from './Sheet';
import { ExtIcon } from './ExtensionParts';

/** The lines a newer version asks for on top of what it already may do. */
const wants = (p: NonNullable<ExtensionInfo['pendingUpdate']>) => [...p.access, ...(p.sites.length ? [`Read and change pages on ${p.sites.join(', ')}`] : [])];

function UpdateStrip({ x, update }: { x: ExtensionInfo; update: NonNullable<ExtensionInfo['pendingUpdate']> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const allow = async () => {
    setBusy(true);
    const r = await bridge.extensionAcceptUpdate(x.id);
    setBusy(false);
    if (r.error) setError(r.error);
    else toast(`“${x.name}” updated to ${update.version}`);
  };
  return (
    <div className="ext-update" data-testid="ext-update" role="group" aria-label={`Update for ${x.name}`}>
      <b className="ext-update-title">Needs your OK</b>
      <p>Version {update.version} wants to:</p>
      <ul data-testid="ext-update-asks">{wants(update).map((a) => <li key={a}>{a}</li>)}</ul>
      {error && <p className="ext-problem" role="alert">{error}</p>}
      <div className="ext-update-actions">
        <button className="btn small" data-testid="ext-update-dismiss" onClick={() => bridge.extensionDismissUpdate(x.id)}>Not now</button>
        <button className="btn small primary" data-testid="ext-update-allow" disabled={busy} onClick={() => void allow()}>Allow update</button>
      </div>
    </div>
  );
}

export function ExtensionCard({ x, onDetails }: { x: ExtensionInfo; onDetails: () => void }) {
  const [removing, setRemoving] = useState(false);
  return (
    <article className="ext-card" data-testid={`ext-${x.id}`} data-enabled={x.enabled || undefined} data-pending={!!x.pendingUpdate || undefined}>
      <div className="ext-card-head">
        <ExtIcon name={x.name} icon={x.icon} size="lg" />
        <div className="ext-card-title">
          <h3 data-testid="ext-name">{x.name} <span className="muted">{x.version}</span></h3>
          <span className="chip" data-testid="ext-source">{SOURCE_LABEL[x.source]}</span>
        </div>
        <Toggle checked={x.enabled} onChange={(v) => void bridge.extensionEnable(x.id, v)} testId="ext-toggle" label={`${x.name} on`} />
      </div>
      <p className="ext-card-desc">{x.description || (x.sites[0] === 'All websites' ? 'Runs on all websites' : `Runs on ${x.sites.length} site${x.sites.length === 1 ? '' : 's'}`)}</p>
      {x.updatedAt && <p className="ext-card-meta" data-testid="ext-updated">Updated {agoText(x.updatedAt, Date.now())}</p>}
      {x.error && <p className="ext-problem" data-testid="ext-problem"><AlertTriangle size={12} aria-hidden="true" /> Couldn’t start: {x.error}</p>}
      {!x.error && x.limits.length > 0 && <p className="ext-limit-note" title={x.limits.join('\n')}><Info size={12} aria-hidden="true" /> {x.limits.length} thing{x.limits.length === 1 ? '' : 's'} may not work in Kite</p>}
      {x.pendingUpdate && <UpdateStrip x={x} update={x.pendingUpdate} />}
      <div className="ext-card-foot">
        <button className="btn small" data-testid="ext-details" onClick={onDetails}>Details</button>
        {x.enabled && x.hasOptions && <button className="btn small" data-testid="ext-options" onClick={() => void bridge.extensionOpen(x.id, 'options')}><Settings2 size={12} /> Options</button>}
        <button className="btn small ghost danger" data-testid="ext-remove" aria-label={`Remove ${x.name}`} onClick={() => setRemoving(true)}><Trash2 size={12} /> Remove</button>
      </div>
      {removing && (
        <div className="ext-confirm" role="alertdialog" aria-label={`Remove ${x.name}?`}>
          <span className="muted">Remove “{x.name}” and everything it has saved?</span>
          <button className="btn small" autoFocus onClick={() => setRemoving(false)}>Keep</button>
          <button className="btn small danger" data-testid="ext-remove-confirm" onClick={async () => { await bridge.extensionRemove(x.id); toast(`“${x.name}” removed, with its data`); }}>Remove</button>
        </div>
      )}
    </article>
  );
}
