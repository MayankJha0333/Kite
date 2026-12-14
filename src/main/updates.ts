// Asks GitHub whether a newer Kite has been released (see shared/updates.ts for what is
// sent: nothing but the request itself).
//
// On a packaged Mac Kite also installs the update itself: Electron's autoUpdater (Squirrel.Mac)
// fetches it through update.electronjs.org, which serves this repo's releases. Squirrel only
// accepts a build signed by the same certificate as the running one (see scripts/sign-mac.cjs),
// so a build from anywhere else is refused. Any failure falls back to the installer.

import { app, autoUpdater, session } from 'electron';
import { RELEASES_API, RELEASES_REPO, pickUpdate, type UpdateInfo } from '../shared/updates';
import type { Result } from '../shared/ipc';

/** Tests point both hosts at a local server. It is ignored outside test runs. */
const testServer = process.env.KITE_TEST ? process.env.KITE_TEST_UPDATE_SERVER : undefined;

/** Only a packaged Mac app can swap itself; tests only when they bring their own server. */
export const canUpdateInPlace = () => process.platform === 'darwin' && app.isPackaged && (!process.env.KITE_TEST || !!testServer);

/** A jar of its own, kept in memory: the request never carries a site's cookies. */
const updateSession = () => session.fromPartition('kite-updates', { cache: false });

/** The newer release, null when Kite is up to date, or why the question could not be asked. */
export async function checkForUpdate(): Promise<Result<UpdateInfo | null>> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 10_000);
  try {
    const res = await updateSession().fetch(testServer ? `${testServer}/repos/${RELEASES_REPO}/releases/latest` : RELEASES_API, {
      signal: stop.signal,
      credentials: 'omit',
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'Kite-update-check' },
    });
    // No release has been published yet: that is "up to date", not a problem.
    if (res.status === 404) return { value: null };
    if (!res.ok) return { error: res.status === 403 || res.status === 429 ? 'GitHub is limiting requests right now. Try again in a while.' : `GitHub answered with an error (${res.status}).` };
    const text = await res.text();
    if (text.length > 2_000_000) return { error: 'The answer from GitHub was not a release.' };
    const update = pickUpdate(JSON.parse(text), app.getVersion(), process.platform, process.arch);
    return { value: update && canUpdateInPlace() ? { ...update, inPlace: true } : update };
  } catch {
    return { error: 'Couldn’t reach GitHub. Check your connection and try again.' };
  } finally {
    clearTimeout(timer);
  }
}

let listening = false;
let pending: { version: string; done: Promise<void> } | null = null;

/** Downloads the update with Squirrel. Asking again for the same version shares the first attempt; a failed one can be retried. */
export function downloadInPlace(update: UpdateInfo): Promise<void> {
  if (pending?.version === update.version) return pending.done;
  const done = new Promise<void>((resolve, reject) => {
    // An 'error' with no listener would crash the main process.
    if (!listening) {
      listening = true;
      autoUpdater.on('error', () => undefined);
    }
    const settle = (finish: () => void) => {
      autoUpdater.off('update-downloaded', onDownloaded);
      autoUpdater.off('error', onError);
      autoUpdater.off('update-not-available', onNone);
      finish();
    };
    const onDownloaded = () => settle(resolve);
    const onError = (e: Error) => settle(() => reject(e));
    const onNone = () => settle(() => reject(new Error('The update service has no newer Kite for this build.')));
    try {
      const feed = `${testServer ?? 'https://update.electronjs.org'}/${RELEASES_REPO}/${process.platform}-${process.arch}/${app.getVersion()}`;
      autoUpdater.setFeedURL({ url: feed });
    } catch (e) {
      return reject(e);
    }
    autoUpdater.on('update-downloaded', onDownloaded);
    autoUpdater.on('error', onError);
    autoUpdater.on('update-not-available', onNone);
    autoUpdater.checkForUpdates();
  });
  const attempt = { version: update.version, done };
  pending = attempt;
  done.catch(() => {
    if (pending === attempt) pending = null;
  });
  return done;
}

/** Quits Kite and starts the downloaded version. */
export const restartToUpdate = () => autoUpdater.quitAndInstall();
