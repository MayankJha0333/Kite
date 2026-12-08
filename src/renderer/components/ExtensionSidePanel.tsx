// An extension's side panel (chrome.sidePanel): the extension's page, docked at the right of the page card.
// One at a time; the close button, Escape from the header, or the extension being turned off closes it.

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { partitionForTab } from '@shared/profiles';
import * as ops from '@shared/ops';
import { setUi, useKite } from '../store';
import { isElectron } from '../platform';
import { useExtensions } from '../extensions';
import { ExtIcon } from './ExtensionParts';

export function ExtensionSidePanel() {
  const panel = useKite((st) => st.ui.sidePanel);
  const list = useExtensions();
  // Its jar is the one the page on screen uses, so the extension sees that page's tabs.
  const partition = useKite((st) => {
    const id = ops.activeItemId(st.s);
    return partitionForTab(st.s, id ?? '');
  });
  const x = list?.find((e) => e.id === panel?.extensionId);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLElement>(null);
  // Closing plays the exit (--t-exit) before the panel leaves the state.
  const [leaving, setLeaving] = useState(false);
  const shown = !!panel && !!x?.enabled;
  // Opening it puts the keyboard on its header; closing it puts the keyboard back on the puzzle.
  useEffect(() => {
    if (!shown) return;
    closeBtn.current?.focus({ preventScroll: true });
    return () => {
      const at = document.activeElement;
      if (!at || at === document.body) document.querySelector<HTMLElement>('[data-testid="btn-extensions"]')?.focus({ preventScroll: true });
    };
  }, [shown]);
  const gone = !!panel && !!list && !x?.enabled;
  useEffect(() => {
    if (gone) setUi({ sidePanel: null });
  }, [gone]);
  // A panel opened while another is leaving is a new one: it stays.
  useEffect(() => setLeaving(false), [panel]);
  useEffect(() => {
    if (!leaving) return;
    const ms = box.current ? parseFloat(getComputedStyle(box.current).animationDuration) * 1000 : 0;
    const t = setTimeout(() => {
      setLeaving(false);
      setUi({ sidePanel: null });
    }, ms > 0 ? ms : 0);
    return () => clearTimeout(t);
  }, [leaving]);
  if (!panel || !x?.enabled) return null;
  const close = () => setLeaving(true);
  return (
    <aside ref={box} className="ext-panel" data-leaving={leaving || undefined} data-testid="ext-side-panel" aria-label={`${x.name} side panel`}>
      <header className="ext-panel-head" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
        <ExtIcon name={x.name} icon={x.icon} size="sm" />
        <span className="ext-panel-title">{x.name}</span>
        <button ref={closeBtn} className="icon-btn small" aria-label="Close side panel" title="Close" data-testid="ext-side-panel-close" onClick={close}>
          <X size={14} />
        </button>
      </header>
      {isElectron ? (
        // The tag is created by hand: React would pass `partition` as a property, which a webview ignores after it starts.
        <PanelPage key={`${panel.url}|${partition}`} url={panel.url} partition={partition} />
      ) : (
        <div className="ext-panel-fake muted">{panel.url}</div>
      )}
    </aside>
  );
}

function PanelPage({ url, partition }: { url: string; partition: string }) {
  return (
    <div
      className="ext-panel-page"
      data-testid="ext-side-panel-page"
      ref={(el) => {
        if (!el || el.firstChild) return;
        const wv = document.createElement('webview');
        wv.setAttribute('partition', partition);
        wv.setAttribute('src', url);
        wv.dataset.sidePanel = 'true';
        el.appendChild(wv);
      }}
    />
  );
}
