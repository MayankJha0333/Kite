// Finds out when a newer Kite exists. The question goes to GitHub's public list of
// releases (see shared/updates.ts); it is asked a little after launch and then once a day,
// only while "Check for updates" is on in Settings. "Check now" asks whatever the setting is.

import { UPDATE_CHECK_EVERY_MS, type UpdateInfo } from '@shared/updates';
import { bridge } from './platform';
import { getS, setUi } from './store';

/** Wait for the window to settle before asking: nothing about launch should depend on the network. */
const FIRST_CHECK_AFTER_MS = 30_000;

export function openUpdate(u: UpdateInfo) {
  bridge.openUpdate(u.downloadUrl ?? u.pageUrl);
}

export const restartToUpdate = () => bridge.restartToUpdate();

/** The main process downloads what it finds; the sidebar shows it once it is ready. A failed check says nothing: there is another one tomorrow. */
async function checkQuietly() {
  if (!getS()?.settings.checkForUpdates) return;
  await bridge.checkForUpdate().catch(() => null);
}

export function watchUpdates() {
  void bridge.updateStatus().then((update) => setUi({ update }), () => undefined);
  bridge.onUpdateStatus((update) => setUi({ update }));
  setTimeout(() => void checkQuietly(), FIRST_CHECK_AFTER_MS);
  setInterval(() => void checkQuietly(), UPDATE_CHECK_EVERY_MS);
}

/** Settings → "Check now": what was found, as a sentence to show beside the button. */
export async function checkForUpdateNow(): Promise<{ text: string; update: UpdateInfo | null }> {
  const found = await bridge.checkForUpdate().catch(() => ({ error: 'Couldn’t check for updates.' }) as const);
  if (found.error !== undefined) return { text: found.error, update: null };
  if (!found.value) return { text: 'Kite is up to date.', update: null };
  return { text: found.value.inPlace ? `Kite ${found.value.version} is available. Downloading it now.` : `Kite ${found.value.version} is available.`, update: found.value };
}
