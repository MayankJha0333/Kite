// Handles links that arrive from pages (new tab, background tab, peek)
// and from other apps (link routing is added by the routing feature).

import type { OpenRequest } from '@shared/ipc';
import { openUrl } from './commands';
import { claudeSpace, inClaudeSpace } from '@shared/spaces';
import { routeFor } from '@shared/routing';
import { getS, markLoaded, toast } from './store';

export function handleOpenRequest(req: OpenRequest) {
  // Pages may only open web links; the main process also sends an extension's own pages (chrome.tabs.create).
  // A saved page (file:) is only ever opened by Kite itself, in a Little window; the main process checks it.
  if (!/^(https?|chrome-extension):\/\//i.test(req.url) && !(req.disposition === 'little' && /^file:\/\//i.test(req.url))) return;
  // Claude's Space: a tab Claude's tools asked for, or a link one of its pages opened, goes there in the
  // background and never to the Space or tab the person is looking at.
  const claude = claudeSpace(getS())?.id;
  if (claude && (req.spaceId === claude || (req.sourceTabId && inClaudeSpace(getS(), req.sourceTabId)))) {
    const id = openUrl(req.url, 'background', { spaceId: claude, sourceTabId: req.sourceTabId });
    if (id) markLoaded(id);
    return;
  }
  switch (req.disposition) {
    case 'background-tab':
      openUrl(req.url, 'background', { sourceTabId: req.sourceTabId });
      break;
    case 'peek':
      openUrl(req.url, 'peek', { sourceTabId: req.sourceTabId });
      break;
    case 'little':
      openUrl(req.url, 'little');
      break;
    default:
      openUrl(req.url, 'new', { sourceTabId: req.sourceTabId });
  }
}

/** A link arrived from another app (Kite is the default browser). */
export function handleExternalUrl(url: string) {
  const s = getS();
  const { target } = routeFor(s, url);
  if (target.type === 'little') {
    openUrl(url, 'little');
    return;
  }
  if (target.type === 'space') {
    const sp = s.spaces.find((x) => x.id === target.spaceId);
    openUrl(url, 'new', { spaceId: target.spaceId });
    if (sp && sp.id !== s.activeSpaceId) toast(`Opened in ${sp.icon} ${sp.name}`);
    return;
  }
  openUrl(url, 'new');
}

/** A saved page was opened with Kite from Finder: a tab, unless a routing rule sends it to a Little window. */
export function handleOpenedFile(url: string) {
  const { target, rule } = routeFor(getS(), url);
  openUrl(url, rule && target.type === 'little' ? 'little' : 'new');
}
