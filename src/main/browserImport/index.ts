// The "Import from another browser" IPC: find browsers, read what needs no secrets, then the secrets and extensions.
// Every argument is checked here; the UI is never trusted to name a path.

import type { IpcMainInvokeEvent, Session } from 'electron';
import { browserById, IMPORT_KINDS, type BrowserData, type BrowserInfo, type ImportExtensionsResult, type ImportKind, type ImportSecretsResult } from '../../shared/browserImport';
import { isKitePartition } from '../../shared/profiles';
import type { Extensions } from '../extensions';
import type { Vault } from '../passwords/vault';
import { installExtensions } from './extensions';
import { findProfiles, importRoot, isProfileDir, profileFolder, readProfile, storeExtensionIds } from './profiles';
import { importSecrets } from './secrets';

type Handle = (channel: string, fn: (e: IpcMainInvokeEvent, ...args: never[]) => unknown) => void;

export interface BrowserImportDeps {
  vault: () => Vault | null;
  extensions: () => Pick<Extensions, 'list' | 'previewStore' | 'confirm'>;
  jar: (partition: string) => Session;
}

function target(browser: unknown, profileDir: unknown): { b: BrowserInfo; profileDir: string } {
  const b = browserById(browser);
  if (!b || !isProfileDir(profileDir)) throw new Error('Unknown browser or profile.');
  return { b, profileDir };
}

const kindsOf = (x: unknown): ImportKind[] => (Array.isArray(x) ? IMPORT_KINDS.filter((k) => x.includes(k)) : []);

export function setupBrowserImport(handle: Handle, deps: BrowserImportDeps) {
  handle('import:find', () => findProfiles());
  handle('import:read', (_e, browser: unknown, profileDir: unknown, kinds: unknown): BrowserData => {
    const t = target(browser, profileDir);
    return readProfile(importRoot(), t.b, t.profileDir, kindsOf(kinds));
  });
  handle('import:secrets', async (_e, browser: unknown, profileDir: unknown, want: unknown, partition: unknown): Promise<ImportSecretsResult> => {
    const t = target(browser, profileDir);
    if (!isKitePartition(partition)) throw new Error('Unknown cookie jar.');
    const w = (want ?? {}) as { passwords?: unknown; cookies?: unknown };
    const vault = deps.vault();
    return importSecrets({
      root: importRoot(),
      browser: t.b,
      profileDir: t.profileDir,
      want: { passwords: w.passwords === true && !!vault, cookies: w.cookies === true },
      importRows: (rows) => vault!.importRows(rows),
      jar: deps.jar(partition),
    });
  });
  handle('import:extensions', (_e, browser: unknown, profileDir: unknown): Promise<ImportExtensionsResult> => {
    const t = target(browser, profileDir);
    return installExtensions(storeExtensionIds(profileFolder(importRoot(), t.b, t.profileDir)), deps.extensions());
  });
}
