// What the first minute needs outside any one component: starting the first run on a new
// profile, bringing it back after a side trip to an import, and counting command-bar
// uses until the start page stops hinting at it. Started once from boot.ts.

import { BAR_HINT_USES } from '@shared/home';
import { firstRunDue, type WelcomeStep } from '@shared/welcome';
import { act, getS, setUi, toast, useKite } from '../../store';
import { playSound } from '../../sound';

/** The first run was opened by Kite itself at launch (not from the command bar): it may make its entrance. */
let atLaunch = false;
/** Where to pick the first run up again once the Arc import closes. */
let resume: null | { step: WelcomeStep; items: number; panel: 'import' | 'import-browser' } = null;
/** The step the first run opens on next (the first, unless it is coming back from the import). */
let opensOn: WelcomeStep = 'hello';

/** True once, for the first run that Kite opened at launch. */
export function takeEntrance(): boolean {
  const v = atLaunch;
  atLaunch = false;
  return v;
}

/** The step to open on; asking resets it to the first. */
export function takeOpeningStep(): WelcomeStep {
  const v = opensOn;
  opensOn = 'hello';
  return v;
}

/** Leave the first run for an import (Arc's, or another browser's); it comes back when the import closes. */
export function leaveForImport(step: WelcomeStep, panel: 'import' | 'import-browser' = 'import'): void {
  resume = { step, items: Object.keys(useKite.getState().s.items).length, panel };
  setUi({ panel });
}

/** A focus timer that ran out rings and stops, whichever page is showing (its countdown is saved with the widget). */
function ringFinishedTimers(): void {
  const done = getS().home.widgets.filter((w) => w.kind === 'timer' && typeof w.data.endAt === 'number' && w.data.endAt <= Date.now());
  if (!done.length) return;
  act((d) => {
    for (const w of d.home.widgets) if (done.some((x) => x.id === w.id)) w.data = { ...w.data, endAt: null, pausedLeft: null };
  });
  playSound('done', true);
  toast('Time’s up. Take a break.');
}

export function watchHome(): void {
  window.setInterval(ringFinishedTimers, 1000);
  const start = useKite.getState();
  if (firstRunDue(start.s.home, location.search, navigator.webdriver === true)) {
    // Seen from the moment it is on screen: quitting halfway still counts, so it never comes back by itself.
    start.act((d) => void (d.home.firstRunSeen = true));
    atLaunch = true;
    setUi({ panel: 'welcome' });
  }
  useKite.subscribe((st, prev) => {
    // The command bar opened: one more use, until the start page's hint has done its job.
    if (st.ui.commandBar && !prev.ui.commandBar && st.s.home.barUses < BAR_HINT_USES) queueMicrotask(() => act((d) => void (d.home.barUses = Math.min(BAR_HINT_USES, d.home.barUses + 1))));
    if (!resume || st.ui.panel === prev.ui.panel) return;
    if (prev.ui.panel === resume.panel && st.ui.panel === null) {
      // With their Arc sidebar brought in, the next thing to see is the sidebar itself; otherwise back where they were.
      const imported = Object.keys(st.s.items).length > resume.items;
      opensOn = imported && resume.step === 'hello' ? 'sidebar' : resume.step;
      resume = null;
      queueMicrotask(() => setUi({ panel: 'welcome' }));
    } else if (st.ui.panel !== resume.panel) {
      resume = null; // they went somewhere else from the import
    }
  });
}
