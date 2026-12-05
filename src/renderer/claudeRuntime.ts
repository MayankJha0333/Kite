// Keeps Claude's tools and the UI in step: the main process is told which tabs Claude's Space holds,
// and asks here to load or close one of them.

import type { ClaudeRequest } from '@shared/claude';
import { claudeView } from '@shared/claude';
import * as ops from '@shared/ops';
import { inClaudeSpace } from '@shared/spaces';
import { bridge, now } from './platform';
import { act, getS, markLoaded, unload, useKite } from './store';

export function startClaude() {
  let sent = '';
  const sync = () => {
    const view = claudeView(getS());
    const json = JSON.stringify(view);
    if (json === sent) return;
    sent = json;
    bridge.setClaudeSpace(view);
  };
  sync();
  useKite.subscribe((st, prev) => {
    if (st.s !== prev.s) sync();
  });
  bridge.onClaudeRequest(handleClaudeRequest);
}

/** Only a tab in Claude's Space is touched, whatever was asked. Closing leaves the person's own selection alone. */
export function handleClaudeRequest(req: ClaudeRequest) {
  if (!inClaudeSpace(getS(), req.tabId)) return;
  if (req.kind === 'wake') markLoaded(req.tabId);
  else {
    act((d) => ops.closeItem(d, req.tabId, now()));
    unload(req.tabId);
  }
}
