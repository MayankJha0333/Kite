// What the screens that deal with extensions share: the installed list, and the install flow (ask, review, confirm).

import { useEffect, useRef, useState } from 'react';
import * as ops from '@shared/ops';
import { locate } from '@shared/tree';
import type { ExtensionInfo, ExtensionPreview } from '@shared/extensions';
import type { Result } from '@shared/ipc';
import { bridge, now } from './platform';
import { act, getS, markLoaded, setUi, toast } from './store';
import { surface } from './surfaces';

/** The installed extensions, kept current; null until the first answer. */
export function useExtensions(): ExtensionInfo[] | null {
  const [list, setList] = useState<ExtensionInfo[] | null>(null);
  useEffect(() => {
    void bridge.extensions().then(setList);
    return bridge.onExtensions(setList);
  }, []);
  return list;
}

/** Nothing is installed until the review is agreed to: `offer` fetches one, `install` confirms it. */
export function useExtensionInstall(onInstalled?: () => void) {
  const [preview, setPreview] = useState<ExtensionPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const last = useRef<(() => Promise<Result<ExtensionPreview | null>>) | null>(null);

  const offer = async (get: () => Promise<Result<ExtensionPreview | null>>) => {
    last.current = get;
    setBusy(true);
    setError('');
    const r = await get().catch((e: Error) => ({ error: e.message }) as Result<ExtensionPreview | null>);
    setBusy(false);
    if (r.error) return setError(r.error);
    if (r.value) setPreview(r.value);
  };
  const cancel = () => {
    if (preview) bridge.extensionCancel(preview.token);
    setPreview(null);
  };
  const install = async () => {
    if (!preview) return;
    setBusy(true);
    const r = await bridge.extensionConfirm(preview.token);
    setBusy(false);
    setPreview(null);
    if (r.error) return setError(r.error);
    onInstalled?.();
    toast(`“${preview.name}” installed`);
  };
  /** Ask again the way the last ask was made (a failed install starts over from a fresh review). */
  const retry = () => last.current && void offer(last.current);
  return { preview, error, busy, offer, cancel, install, retry, clearError: () => setError('') };
}

/** The same page of the same extension, ignoring what follows ? or #. */
const pageKey = (url: string) => url.replace(/[?#].*$/, '');

/**
 * An extension's popup or options page, as a tab: right after the current one, with the
 * extension's name and icon. If that page is already open, that tab is shown and reloaded.
 * Without an address for it (the extension isn't running) the old small window is used.
 */
export async function openExtensionPage(x: ExtensionInfo, which: 'popup' | 'options') {
  const url = await bridge.extensionPageUrl(x.id, which);
  if (!url) return void bridge.extensionOpen(x.id, which);
  setUi({ panel: null, panelArg: undefined });
  const s = getS();
  const open = Object.values(s.items).find((it) => it.kind === 'tab' && pageKey(it.url) === pageKey(url));
  if (open) {
    act((d) => ops.select(d, open.id, now()));
    markLoaded(open.id);
    // Like a popup opened again: it starts fresh, for the site you are on now.
    return surface(open.id)?.reload();
  }
  const at = ops.activeItemId(s);
  const loc = at ? locate(s, at) : null;
  const beside = loc && loc.list === 'today' ? { list: 'today' as const, spaceId: loc.spaceId ?? undefined, parentId: loc.parentId, index: loc.index + 1 } : {};
  const id = act((d) => {
    const tab = ops.newTab(d, { url, title: x.name, now: now(), ...beside });
    if (x.icon) ops.updateTab(d, tab, { favicon: x.icon }, now());
    return tab;
  });
  markLoaded(id);
}

