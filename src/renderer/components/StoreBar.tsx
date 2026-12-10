// "Add to Kite", offered over a Chrome Web Store extension page. It is Kite's own quiet bar, not part of
// the page, and only a fallback: when the store's own "Add to Chrome" button works (see storePage), the
// bar stays away so there are not two buttons for one job.

import { useEffect, useRef, useState } from 'react';
import { Check, Puzzle, X } from 'lucide-react';
import * as ops from '@shared/ops';
import { storeDetailId } from '@shared/storeUrl';
import { bridge } from '../platform';
import { setUi, useKite } from '../store';
import { showExtensionPopup, useExtensionInstall, useExtensions } from '../extensions';
import { useStorePage } from '../storePage';
import { ExtensionError, ExtensionReview } from './ExtensionParts';
import { usePopoverExit } from './usePopoverExit';

/** How long the store's own button has to show itself before the bar offers help. */
const GRACE_MS = 1200;

export function StoreBar() {
  const url = useKite((st) => ops.activeTab(st.s)?.url ?? '');
  const tab = useKite((st) => ops.activeItemId(st.s) ?? '');
  const id = storeDetailId(url);
  const install = useExtensionInstall();
  const engaged = useStorePage(install.offer);
  const { preview } = install;
  // Leaving the page drops a review nobody answered.
  const waiting = useRef(preview);
  waiting.current = preview;
  useEffect(() => () => { if (waiting.current) bridge.extensionCancel(waiting.current.token); }, []);
  return (
    <>
      {id && !engaged.has(tab) && <StoreBarFor key={id} url={url} id={id} install={install} />}
      {preview && <ExtensionReview preview={preview} busy={install.busy} onCancel={install.cancel} onInstall={() => void install.install()} />}
    </>
  );
}

function StoreBarFor({ url, id, install }: { url: string; id: string; install: ReturnType<typeof useExtensionInstall> }) {
  const list = useExtensions();
  const [closed, setClosed] = useState(false);
  const exit = usePopoverExit();
  const [late, setLate] = useState(false);
  const have = list?.find((x) => x.storeId === id);
  // Added: the Add button is gone, so the keyboard moves to Manage instead of falling to the page.
  const added = !!have;
  const wasAdded = useRef(added);
  useEffect(() => {
    if (added && !wasAdded.current && (!document.activeElement || document.activeElement === document.body)) document.querySelector<HTMLElement>('[data-testid="store-bar-open"]')?.focus({ preventScroll: true });
    wasAdded.current = added;
  }, [added]);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), GRACE_MS);
    return () => clearTimeout(t);
  }, []);
  if (closed || !list || !late) return null;
  const { preview, cancel } = install;
  return (
    <div className="ext-bar" {...exit.props} data-testid="store-bar" role="region" aria-label="Add this extension to Kite">
      <div className="ext-bar-line">
        {have ? <Check size={14} aria-hidden="true" /> : <Puzzle size={14} aria-hidden="true" />}
        <span className="ext-bar-text" data-testid={have ? 'store-bar-added' : undefined}>{have ? 'Added to Kite' : 'Add this extension to Kite'}</span>
        {have ? (
          <>
            {have.enabled && have.hasPopup && <button className="btn small ghost" data-testid="store-bar-popup" onClick={(e) => showExtensionPopup(have, e.currentTarget)}>Open</button>}
            <button className="btn small ghost" data-testid="store-bar-open" onClick={() => setUi({ panel: 'extensions' })}>Manage</button>
          </>
        ) : (
          <button className="btn small primary" data-testid="store-bar-add" disabled={install.busy || !!preview} onClick={() => void install.offer(() => bridge.extensionFromStore(url), () => undefined)}>{install.busy && !preview ? 'Getting…' : 'Add to Kite'}</button>
        )}
        <button className="icon-btn small" aria-label="Hide this bar" title="Hide" data-testid="store-bar-close" onClick={() => { cancel(); exit.leave(() => setClosed(true)); }}><X size={14} /></button>
      </div>
      {install.error && <ExtensionError text={install.error} onRetry={install.retry} />}
    </div>
  );
}
