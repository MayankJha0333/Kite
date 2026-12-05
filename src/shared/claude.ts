// What Kite's UI and its main process tell each other about Claude's Space (Settings › Claude).

import { claudeSpace } from './spaces';
import type { AppState, ID } from './types';

/** The tabs Claude may use: everything in Claude's Space and nothing else. Pushed whenever it changes; null = no such Space. */
export type ClaudeSpaceView = { spaceId: ID; tabs: { tabId: ID; url: string; title: string }[] } | null;

export type ClaudeStatus =
  | { state: 'off' }
  | {
      state: 'on';
      /** Where Claude Code connects. */
      url: string;
      /** The one command that adds Kite to Claude Code, when Kite could not run it. */
      addCommand: string;
      /** 'added' = Kite ran it; 'found' = Claude Code is installed but it is not added yet; 'missing' = Claude Code was not found. */
      cli: 'added' | 'found' | 'missing';
      /** When Claude last ran a tool (null = never since Kite started). */
      lastCallAt: number | null;
    };

export type ClaudeAction = 'setup' | 'rotate' | 'off';

/** The main process asks the UI to do something to a tab in Claude's Space (opening one is an OpenRequest with a spaceId). */
export interface ClaudeRequest {
  kind: 'close' | 'wake';
  tabId: ID;
}

/** The tabs in Claude's Space (inside folders and splits too), as Claude's tools may use them. */
export function claudeView(s: AppState): ClaudeSpaceView {
  const sp = claudeSpace(s);
  if (!sp) return null;
  const tabs: NonNullable<ClaudeSpaceView>['tabs'] = [];
  const seen = new Set<ID>();
  const walk = (ids: ID[]) => {
    for (const id of ids) {
      const it = s.items[id];
      if (!it || seen.has(id)) continue;
      seen.add(id);
      if (it.kind === 'tab') tabs.push({ tabId: id, url: it.url, title: it.title });
      else if (it.kind === 'folder') walk(it.children);
      else if (it.kind === 'split') walk(it.panes);
    }
  };
  walk([...sp.pinned, ...sp.today]);
  return { spaceId: sp.id, tabs };
}
