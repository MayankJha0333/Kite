// "Add to Kite", offered over a Chrome Web Store extension page. It is Kite's own bar, not part of the page.

import { useEffect, useRef, useState } from 'react';
import { Puzzle, X } from 'lucide-react';
import * as ops from '@shared/ops';
import { storeDetailId } from '@shared/storeUrl';
import { bridge } from '../platform';
import { setUi, useKite } from '../store';
import { useExtensionInstall, useExtensions } from '../extensions';
import { ExtensionError, ExtensionReview, VerdictChip } from './ExtensionParts';

export function StoreBar() {
  const url = useKite((st) => ops.activeTab(st.s)?.url ?? '');
  const id = storeDetailId(url);
  return id ? <StoreBarFor key={id} url={url} id={id} /> : null;
}

function StoreBarFor({ url, id }: { url: string; id: string }) {
  const list = useExtensions();
  const install = useExtensionInstall();
  const [closed, setClosed] = useState(false);
  const { preview, cancel } = install;
  // Leaving the page drops a review nobody answered.
  const waiting = useRef(preview);
  waiting.current = preview;
  useEffect(() => () => { if (waiting.current) bridge.extensionCancel(waiting.current.token); }, []);
  if (closed || !list) return null;
  const have = list.find((x) => x.storeId === id);
  const added = !!have;
  const verdict = have?.verdict ?? preview?.verdict;
  return (
    <div className="ext-bar" data-testid="store-bar" role="region" aria-label="Add this extension to Kite">
      <div className="ext-bar-line">
        <Puzzle size={16} aria-hidden="true" />
        <span className="ext-bar-text">{added ? 'This extension is added to Kite' : 'Add this extension to Kite'}</span>
        <VerdictChip verdict={verdict} />
        {added ? (
          <>
            <span className="chip" data-testid="store-bar-added">Already added</span>
            <button className="btn small" data-testid="store-bar-open" onClick={() => setUi({ panel: 'extensions' })}>Open in Extensions</button>
          </>
        ) : (
          <button className="btn small primary" data-testid="store-bar-add" disabled={install.busy || !!preview} onClick={() => void install.offer(() => bridge.extensionFromStore(url))}>{install.busy && !preview ? 'Getting…' : 'Add to Kite'}</button>
        )}
        <button className="icon-btn small" aria-label="Hide this bar" title="Hide" data-testid="store-bar-close" onClick={() => { cancel(); setClosed(true); }}><X size={14} /></button>
      </div>
      {install.error && <ExtensionError text={install.error} onRetry={install.retry} />}
      {preview && <ExtensionReview preview={preview} busy={install.busy} onCancel={cancel} onInstall={() => void install.install()} />}
    </div>
  );
}
