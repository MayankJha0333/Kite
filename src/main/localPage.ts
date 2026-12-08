import { existsSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A saved web page on this Mac: the only kind of local file Kite opens. */
export const isHtmlFile = (p: string) => /^\.(html?|xhtml)$/i.test(extname(p)) && existsSync(p);

/** A file: address of such a page. */
export function isLocalPage(url: string): boolean {
  if (!/^file:\/\//i.test(url)) return false;
  try {
    return isHtmlFile(fileURLToPath(url));
  } catch {
    return false;
  }
}
