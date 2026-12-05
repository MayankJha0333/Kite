// The Arc state in reference/*.png, as Kite state. Built by Kite's own Arc importer from hand-written Arc data
// (no personal data), then given the one-Space dark theme and the open "Example Domain" tab.
import { importArc, type ArcData, type ArcNode } from '../../../src/shared/arcImport';
import { createInitialState } from '../../../src/shared/defaults';
import { presetPatch } from '../../../src/shared/spaceTheme';
import type { AppState } from '../../../src/shared/types';

export function seedState(exampleUrl: string): AppState {
  const tab = (title: string, url: string): ArcNode => ({ kind: 'tab', title, url });
  const data: ArcData = {
    spaces: [
      {
        arcId: 'space-1',
        name: 'Space 1',
        icon: '✦',
        // Sampled from the reference sidebar (top-left / bottom-right): a dark purple.
        colors: ['#0d0e21', '#1a0a1d'],
        pinned: [
          {
            kind: 'folder',
            title: 'Arc Basics',
            children: [
              tab('Getting Started', 'https://arc.net/welcome-to-arc'),
              tab('Arc Resources', 'https://resources.arc.net/'),
              tab('Import Logins & Bookmarks', 'https://resources.arc.net/hc/en-us/articles/19335089616791'),
              tab('Try Arc Max', 'https://arc.net/max/tutorial'),
              tab('The Browser Company', 'https://www.youtube.com/@TheBrowserCompany/videos'),
              { kind: 'split', title: 'Split view', orientation: 'row', children: [tab('Keeping Tabs', 'https://browsercompany.substack.com/archive'), tab('Arc', 'https://arc.net/')] },
            ],
          },
        ],
        today: [tab('Example Domain', exampleUrl), tab('Settings - Search engine', 'https://arc.net/settings/search')],
      },
    ],
    favorites: [],
    skipped: [],
  };
  const s = createInitialState();
  s.spaces = [];
  s.activeBySpace = {};
  importArc(s, data, { now: 1_700_000_000_000, tidy: false });
  const sp = s.spaces[0];
  // The Space has no custom theme in Arc, so it wears Arc's default dark theme.
  sp.theme = { ...sp.theme, ...presetPatch('kite') };
  s.activeSpaceId = sp.id;
  s.activeBySpace[sp.id] = sp.today[0];
  s.settings.sidebarCollapsed = false;
  s.settings.archiveAfterMs = null; // the frozen clock would otherwise auto-archive the second Today tab
  return s;
}
