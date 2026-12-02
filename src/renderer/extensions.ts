// What the screens that deal with extensions share: the installed list, and the install flow (ask, review, confirm).

import { useEffect, useState } from 'react';
import type { ExtensionInfo, ExtensionPreview } from '@shared/extensions';
import type { Result } from '@shared/ipc';
import { bridge } from './platform';
import { toast } from './store';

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

  const offer = async (get: () => Promise<Result<ExtensionPreview | null>>) => {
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
  return { preview, error, busy, offer, cancel, install, clearError: () => setError('') };
}
