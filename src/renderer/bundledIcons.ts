// The icons Kite ships for the most popular sites (see scripts/site-icons.txt), so a site in that
// set shows its real icon at first paint, offline, instead of a letter while the network is asked.
// The manifest says which sites have one; the files are served from the app, not inlined into the code.

import type { IconTone } from '@shared/iconTone';
import { SITE_ICONS, type SiteIconHost } from '@shared/siteIconManifest';
import { hostOf } from '@shared/url';

const files = import.meta.glob<string>('./assets/site-icons/*.png', { eager: true, query: '?url', import: 'default' });

const bySite = new Map<string, string>();
const toneOfSrc = new Map<string, IconTone>();
for (const host of Object.keys(SITE_ICONS) as SiteIconHost[]) {
  const src = files[`./assets/site-icons/${host}.png`];
  if (!src) continue;
  bySite.set(host, src);
  toneOfSrc.set(src, SITE_ICONS[host]);
}

/** The shipped icon for a page's site (www. ignored; a subdomain has its own entry or none), if there is one. */
export function bundledIcon(url: string): string | undefined {
  return bySite.get(hostOf(url));
}

/** The tone of a shipped icon (see iconTone.ts): measured when the icon was fetched, so it is known at first paint. */
export function bundledTone(src: string): IconTone | undefined {
  return toneOfSrc.get(src);
}
