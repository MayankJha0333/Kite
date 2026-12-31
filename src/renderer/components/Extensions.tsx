// The Extensions page: the Chrome extensions that run inside Kite, as cards, with what each may do.

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ExternalLink, FileArchive, FolderOpen, RefreshCw, Settings2, Store } from 'lucide-react';
import { SOURCE_LABEL, agoText, storeListingUrl, updateSummaryText, type ExtensionInfo, type ExtensionShortcut, type UpdateSummary } from '@shared/extensions';
import type { Result } from '@shared/ipc';
import { shortcutFromEvent } from '@shared/shortcuts';
import { bridge, isMac } from '../platform';
import { toast } from '../store';
import { openUrl } from '../commands';
import { openExtensionPage, showExtensionPopup, useExtensionInstall, useExtensions } from '../extensions';
import { LibraryPane, closePanel } from './Sheet';
import { ExtIcon, ExtensionAccess, ExtensionError, ExtensionReview, ExtensionSkeleton } from './ExtensionParts';
import { ExtensionCard } from './ExtensionCard';
import { Caps } from './Settings';

const STORE_HOME = 'https://chromewebstore.google.com/';

/** Open a page in a new tab and step out of the Extensions page so it is seen. */
function visit(url: string) {
  openUrl(url, 'new');
  closePanel();
}

function Details({ x, onBack }: { x: ExtensionInfo; onBack: () => void }) {
  return (
    <div className="ext-details" data-testid="ext-details-view" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onBack(); } }}>
      <button className="btn small ghost" data-testid="ext-details-back" onClick={onBack}><ArrowLeft size={12} /> All extensions</button>
      <div className="ext-details-head">
        <ExtIcon name={x.name} icon={x.icon} size="lg" />
        <div>
          <h3 className="ext-ask">{x.name} <span className="muted">{x.version}</span></h3>
          <p className="muted">{SOURCE_LABEL[x.source]}{x.updatedAt ? ` · Updated ${agoText(x.updatedAt, Date.now())}` : ` · Added ${agoText(x.installedAt, Date.now())}`}</p>
        </div>
      </div>
      {x.error && <p className="notice danger" role="note" data-testid="ext-details-error"><AlertTriangle size={14} aria-hidden="true" /> <span>Couldn’t start: {x.error}</span></p>}
      {x.description && <p className="ext-details-desc">{x.description}</p>}
      <ExtensionAccess info={x} />
      {!!x.shortcuts?.length && (
        <div className="ext-shortcuts" data-testid="ext-shortcuts">
          <h4 className="section-label">Keyboard shortcuts</h4>
          {x.shortcuts.map((c) => <ShortcutRow key={c.name} id={x.id} command={c} />)}
        </div>
      )}
      <div className="ext-details-actions">
        {x.enabled && x.hasPopup && <button className="btn small" data-testid="ext-details-open" onClick={(e) => showExtensionPopup(x, e.currentTarget)}><ExternalLink size={12} /> Open</button>}
        {x.enabled && x.hasOptions && <button className="btn small" data-testid="ext-details-options" onClick={() => openExtensionPage(x, 'options')}><Settings2 size={12} /> Options</button>}
        {x.storeId && <button className="btn small" data-testid="ext-store-page" onClick={() => visit(storeListingUrl(x.storeId!))}><Store size={12} /> View in Chrome Web Store</button>}
      </div>
    </div>
  );
}

function ShortcutRow({ id, command }: { id: string; command: ExtensionShortcut }) {
  const [rec, setRec] = useState(false);
  const label = command.description || command.name;
  const set = async (keys: string) => {
    setRec(false);
    const r = await bridge.extensionSetShortcut(id, command.name, keys).catch((e: Error): Result<true> => ({ error: e.message }));
    if (r.error) toast(r.error);
  };
  return (
    <div className="key-row" data-testid={`ext-key-${command.name}`}>
      <span className="key-label">{label}</span>
      <span className="key-caps"><Caps combo={command.keys} /></span>
      <button
        className="btn small key-btn"
        aria-label={rec ? `Press the new keys for ${label}` : `Record a shortcut for ${label}`}
        data-recording={rec ? 'true' : undefined}
        onClick={() => setRec(!rec)}
        onBlur={() => setRec(false)}
        onKeyDown={(e) => {
          if (!rec) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') return setRec(false);
          if (e.key === 'Backspace' || e.key === 'Delete') return void set('');
          const keys = shortcutFromEvent(e, isMac);
          if (keys) void set(keys);
        }}
      >
        {rec ? 'Press keys…' : 'Record'}
      </button>
    </div>
  );
}

/** The extensions that just arrived (not there when the list was first shown), for a moment. */
function useFresh(list: ExtensionInfo[] | null): ReadonlySet<string> {
  const known = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!list) return;
    const had = known.current;
    known.current = new Set(list.map((x) => x.id));
    if (!had) return;
    const added = list.filter((x) => !had.has(x.id)).map((x) => x.id);
    if (!added.length) return;
    setFresh(new Set(added));
    requestAnimationFrame(() => document.querySelector(`[data-testid="ext-${added[0]}"]`)?.scrollIntoView({ block: 'nearest' }));
    const t = setTimeout(() => setFresh(new Set()), 2600);
    return () => clearTimeout(t);
  }, [list]);
  return fresh;
}

export function ExtensionsPanel() {
  const loaded = useExtensions();
  const list = loaded ?? [];
  const install = useExtensionInstall(() => setStore(''));
  const [store, setStore] = useState('');
  // Where the last ask came from: an error for a typed link belongs under the field, one for a picked file at the top.
  const [askedBy, setAskedBy] = useState<'link' | 'pick'>('pick');
  const [detail, setDetail] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const shown = list.find((x) => x.id === detail);
  const fresh = useFresh(loaded);
  // Details takes the keyboard to its Back button; Back returns it to the card's Details button.
  const cameFrom = useRef<string | null>(null);
  const shownId = shown?.id;
  useEffect(() => {
    if (shownId) document.querySelector<HTMLElement>('[data-testid="ext-details-back"]')?.focus();
    else if (cameFrom.current) {
      document.querySelector<HTMLElement>(`[data-testid="ext-${cameFrom.current}"] [data-testid="ext-details"]`)?.focus();
      cameFrom.current = null;
    }
  }, [shownId]);

  const checkUpdates = async () => {
    setChecking(true);
    const r = await bridge.extensionCheckUpdates().catch((e: Error): Result<UpdateSummary> => ({ error: e.message }));
    setChecking(false);
    toast(r.value ? updateSummaryText(r.value) : r.error ?? 'Couldn’t check for updates');
  };

  return (
    <LibraryPane listKey={shown?.id ?? ''} title="Extensions" subtitle="Chrome extensions that run inside Kite." testId="extensions" stats={list.length > 0 && !shown ? [{ label: 'On', value: String(list.filter((x) => x.enabled).length) }, { label: 'Off', value: String(list.filter((x) => !x.enabled).length) }, { label: 'Need a look', value: String(list.filter((x) => x.error).length) }] : undefined}>
      {install.preview && <ExtensionReview preview={install.preview} busy={install.busy} onCancel={install.cancel} onInstall={() => void install.install()} />}
      {shown ? (
        <Details x={shown} onBack={() => { cameFrom.current = shown.id; setDetail(null); }} />
      ) : (
        <>
          <div className="ext-toolbar">
            {list.length > 0 && (
              <>
                <button className="btn" data-testid="ext-browse-store" onClick={() => visit(STORE_HOME)}><Store size={14} /> Chrome Web Store</button>
                <button className="btn ghost" disabled={checking} data-testid="ext-check-updates" onClick={() => void checkUpdates()}><RefreshCw size={14} /> {checking ? 'Checking…' : 'Check for updates'}</button>
              </>
            )}
            <span className="ext-toolbar-gap" />
            <button className="btn ghost" disabled={install.busy} data-testid="ext-add-folder" onClick={() => { setAskedBy('pick'); void install.offer(() => bridge.extensionPick('folder')); }}><FolderOpen size={14} /> Load unpacked</button>
            <button className="btn ghost" disabled={install.busy} data-testid="ext-add-file" onClick={() => { setAskedBy('pick'); void install.offer(() => bridge.extensionPick('file')); }}><FileArchive size={14} /> Add from file</button>
          </div>
          {install.error && askedBy === 'pick' && <ExtensionError text={install.error} onRetry={install.retry} />}

          {!loaded ? (
            <ExtensionSkeleton />
          ) : list.length === 0 ? (
            <div className="empty" data-testid="ext-empty">
              <p>No extensions yet. Find one in the Chrome Web Store and press “Add to Kite”.</p>
              <button className="btn primary" data-testid="ext-open-store" onClick={() => visit(STORE_HOME)}><Store size={14} /> Open the Chrome Web Store</button>
            </div>
          ) : (
            <div className="ext-grid" data-testid="ext-grid">
              {list.map((x) => <ExtensionCard key={x.id} x={x} fresh={fresh.has(x.id)} onDetails={() => setDetail(x.id)} />)}
            </div>
          )}

          <section className="ext-add" aria-label="Add with a link">
            <h4 className="section-label">Or add with a link</h4>
            <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (store.trim()) { setAskedBy('link'); void install.offer(() => bridge.extensionFromStore(store.trim())); } }}>
              <input className="input" placeholder="Chrome Web Store link or extension ID" aria-label="Chrome Web Store link or extension ID" value={store} data-testid="ext-store-input" aria-invalid={askedBy === 'link' && !!install.error} aria-describedby="ext-store-error" onChange={(e) => { setStore(e.target.value); install.clearError(); }} onKeyDown={(e) => { if (e.key === 'Escape' && store) { e.stopPropagation(); setStore(''); install.clearError(); } }} />
              <button className={list.length ? 'btn primary' : 'btn'} disabled={install.busy || !store.trim()} data-testid="ext-store-add">{install.busy ? 'Getting…' : 'Add'}</button>
            </form>
            {install.error && askedBy === 'link' && <p className="ext-problem" id="ext-store-error" role="alert" data-testid="ext-store-error">{install.error}</p>}
          </section>

        </>
      )}
    </LibraryPane>
  );
}
