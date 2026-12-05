// The Chrome Web Store page's own "Add to Chrome" button, answered by Kite. The page's preload
// (main/pagePreload) relays what the store asks (sendToHost); this answers it with Kite's own review.

import { useEffect, useRef, useState } from 'react';
import { storeListingUrl, type ExtensionPreview } from '@shared/extensions';
import type { Result } from '@shared/ipc';
import { bridge } from './platform';
import { setUi } from './store';
import { useExtensions } from './extensions';

const STORE_ORIGIN = 'https://chromewebstore.google.com';
const ID = /^[a-p]{32}$/;

interface Guest extends HTMLElement {
  getURL(): string;
  send(channel: string, ...args: unknown[]): void;
}

/** The store's own webview: only a page on the store's origin is ever answered. */
function storeGuest(target: EventTarget | null): Guest | null {
  const wv = target as Guest | null;
  if (!wv || wv.tagName !== 'WEBVIEW') return null;
  try {
    return new URL(wv.getURL()).origin === STORE_ORIGIN ? wv : null;
  } catch {
    return null;
  }
}

/**
 * Listens for the store page's requests. `offer` is the install flow's (see useExtensionInstall).
 * Returns the tabs whose store page is using its own button, so Kite's bar can stay out of its way.
 */
export function useStorePage(offer: (get: () => Promise<Result<ExtensionPreview | null>>, onSettled: (outcome: string) => void) => unknown): ReadonlySet<string> {
  const [engaged, setEngaged] = useState<ReadonlySet<string>>(new Set());
  const list = useExtensions();
  const offerRef = useRef(offer);
  offerRef.current = offer;
  const installed = useRef<string[]>([]);
  installed.current = (list ?? []).flatMap((x) => (x.storeId ? [x.storeId] : []));

  // The installed list goes to every store page, so its button says "added" by itself.
  useEffect(() => {
    for (const wv of document.querySelectorAll<Guest>('webview')) storeGuest(wv)?.send('kite:store', { type: 'state', installed: installed.current });
  }, [list]);

  useEffect(() => {
    const tabOf = (wv: Guest) => wv.dataset.tab ?? '';
    const onMessage = (e: Event) => {
      const m = e as Event & { channel?: string; args?: { type?: string; id?: string; n?: number }[] };
      if (m.channel !== 'kite:store') return;
      const wv = storeGuest(e.target);
      const msg = m.args?.[0];
      if (!wv || !msg) return;
      const answer = (more: Record<string, unknown>) => wv.send('kite:store', { n: msg.n, ...more });
      if (msg.type === 'hello') wv.send('kite:store', { type: 'state', installed: installed.current });
      else if (msg.type === 'engaged') setEngaged((s) => (s.has(tabOf(wv)) ? s : new Set(s).add(tabOf(wv))));
      else if (msg.type === 'remove') {
        // Removing is done where the card is: its page asks for a yes there.
        setUi({ panel: 'extensions' });
        answer({ type: 'result' });
      } else if (msg.type === 'install' && msg.id && ID.test(msg.id)) {
        void offerRef.current(
          () => bridge.extensionFromStore(storeListingUrl(msg.id!)),
          async (outcome) => {
            // The page asks "is it installed?" right after: tell it first.
            const now = await bridge.extensions().catch(() => []);
            wv.send('kite:store', { type: 'state', installed: now.flatMap((x) => (x.storeId ? [x.storeId] : [])) });
            answer({ type: 'result', result: outcome === '' ? '' : outcome === 'user_cancelled' ? outcome : 'unknown_error', error: outcome && outcome !== 'user_cancelled' ? outcome : undefined });
          },
        );
      }
    };
    // A page leaving or reloading starts over: its button is not trusted until it asks again.
    const onNavigate = (e: Event) => {
      const nav = e as Event & { isMainFrame?: boolean; isInPlace?: boolean };
      const wv = e.target as Guest | null;
      if (nav.isMainFrame && !nav.isInPlace && wv?.tagName === 'WEBVIEW') setEngaged((s) => (s.has(tabOf(wv)) ? new Set([...s].filter((t) => t !== tabOf(wv))) : s));
    };
    window.addEventListener('ipc-message', onMessage, true);
    window.addEventListener('did-start-navigation', onNavigate, true);
    return () => {
      window.removeEventListener('ipc-message', onMessage, true);
      window.removeEventListener('did-start-navigation', onNavigate, true);
    };
  }, []);

  return engaged;
}
