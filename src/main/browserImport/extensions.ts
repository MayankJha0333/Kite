// Reinstalls the other browser's Web Store extensions through Kite's own install path (preview, then confirm).

import type { ImportExtensionsResult } from '../../shared/browserImport';
import type { Extensions } from '../extensions';

export async function installExtensions(ids: readonly string[], ext: Pick<Extensions, 'list' | 'previewStore' | 'confirm'>): Promise<ImportExtensionsResult> {
  const have = new Set(ext.list().map((e) => e.storeId));
  const result = { installed: 0, failed: 0 };
  // One at a time: each install unpacks to disk and loads into every cookie jar.
  for (const id of ids) {
    if (have.has(id)) continue;
    try {
      await ext.confirm((await ext.previewStore(id)).token);
      result.installed++;
    } catch {
      result.failed++;
    }
  }
  return result;
}
