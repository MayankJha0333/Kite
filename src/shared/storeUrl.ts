// Is this address the page of one extension in the Chrome Web Store? Pure, so the
// bar that offers "Add to Kite" can be trusted never to show on a lookalike.

const ID = /^[a-p]{32}$/;

/** https://chromewebstore.google.com/detail/<name>/<id> and the older https://chrome.google.com/webstore/detail/<name>/<id>. */
const PATHS: Record<string, string> = {
  'chromewebstore.google.com': 'detail',
  'chrome.google.com': 'webstore/detail',
};

/** The extension id when `url` is exactly one of those pages; '' for anything else. */
export function storeDetailId(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return '';
  }
  const base = PATHS[u.hostname];
  if (u.protocol !== 'https:' || !base || u.port || u.username || u.password) return '';
  const parts = u.pathname.split('/').filter(Boolean);
  const head = base.split('/');
  const rest = parts.slice(head.length);
  if (!head.every((h, i) => parts[i] === h) || rest.length < 1 || rest.length > 2) return '';
  return ID.test(rest[rest.length - 1]) ? rest[rest.length - 1] : '';
}
