// One installed extension as a card: on/off, what it is, what's waiting for a yes, and what to do with it.

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink, Settings2, Trash2 } from 'lucide-react';
import { SOURCE_LABEL, agoText, type ExtensionInfo } from '@shared/extensions';
import { bridge } from '../platform';
import { toast } from '../store';
import { Toggle, useExit } from './Sheet';
import { openExtensionPage, showExtensionPopup } from '../extensions';
import { ExtIcon, VerdictChip } from './ExtensionParts';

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

export function ExtensionCard({ x, onDetails, fresh }: { x: ExtensionInfo; onDetails: () => void; fresh?: boolean }) {
  const [removing, setRemoving] = useState(false);
  const [confirmDrawn, confirmLeaving] = useExit(removing);
  // The keyboard keeps its place: Keep takes focus when the question opens, the trash button gets it back when it closes.
  const keepRef = useRef<HTMLButtonElement>(null);
  const trashRef = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (was.current !== removing) (removing ? keepRef : trashRef).current?.focus();
    was.current = removing;
  }, [removing]);
  return (
    <article className="ext-card" data-testid={`ext-${x.id}`} data-enabled={x.enabled || undefined} data-pending={!!x.pendingUpdate || undefined} data-verdict={x.verdict?.level} data-fresh={fresh || undefined}>
      <div className="ext-card-head">
        <ExtIcon name={x.name} icon={x.icon} size="lg" />
        <div className="ext-card-title">
          <h3 data-testid="ext-name">{x.name} <span className="muted">{x.version}</span></h3>
          <p className="ext-card-meta"><span data-testid="ext-source">{SOURCE_LABEL[x.source]}</span>{x.updatedAt && <span data-testid="ext-updated">Updated {agoText(x.updatedAt, Date.now())}</span>}</p>
        </div>
        <Toggle checked={x.enabled} onChange={(v) => void bridge.extensionEnable(x.id, v)} testId="ext-toggle" label={`${x.name} on`} />
      </div>
      <p className="ext-card-desc">{x.description || (x.sites[0] === 'All websites' ? 'Runs on all websites' : `Runs on ${x.sites.length} site${x.sites.length === 1 ? '' : 's'}`)}</p>
      {x.error ? (
        <p className="ext-problem" data-testid="ext-problem" title={x.error}><AlertTriangle size={12} aria-hidden="true" /> Couldn’t start. Details has the reason.</p>
      ) : (
        x.verdict && x.verdict.level !== 'works' && <div className="ext-card-status"><VerdictChip verdict={x.verdict} /></div>
      )}
      {x.pendingUpdate && <UpdateStrip x={x} update={x.pendingUpdate} />}
      <div className="ext-swap">
        {confirmDrawn && (
          <div className="ext-confirm" data-leaving={confirmLeaving || undefined} role="alertdialog" aria-label={`Remove ${x.name}?`} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setRemoving(false); } }}>
            <span className="muted">Remove “{x.name}” and everything it has saved?</span>
            <button ref={keepRef} className="btn small" onClick={() => setRemoving(false)}>Keep</button>
            <button className="btn small danger" data-testid="ext-remove-confirm" onClick={async () => { await bridge.extensionRemove(x.id); toast(`“${x.name}” removed, with its data`); }}>Remove</button>
          </div>
        )}
        {!removing && (
          <div className="ext-card-foot">
            <button className="btn small ghost" data-testid="ext-details" onClick={onDetails}>Details</button>
            {x.enabled && x.hasPopup && <button className="btn small ghost" data-testid="ext-open" onClick={(e) => showExtensionPopup(x, e.currentTarget)}><ExternalLink size={12} /> Open</button>}
            {x.enabled && x.hasOptions && <button className="btn small ghost" data-testid="ext-options" onClick={() => openExtensionPage(x, 'options')}><Settings2 size={12} /> Options</button>}
            <button ref={trashRef} className="icon-btn small ext-remove" data-testid="ext-remove" aria-label={`Remove ${x.name}`} title="Remove" onClick={() => setRemoving(true)}><Trash2 size={13} /></button>
          </div>
        )}
      </div>
    </article>
  );
}
