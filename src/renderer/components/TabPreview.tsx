// The card a tab row shows when the pointer rests on it: the last picture of its page (when
// there is one), its title and its site. One card for the whole list: once it is up it moves
// to the next row and swaps what it says, without arriving again.
//
// It only ever looks: no pointer events, no focus, hidden from assistive technology (the row
// already says all of this).

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { displayTitle } from '@shared/ops';
import { displayUrl, hostOf } from '@shared/url';
import type { ID } from '@shared/types';
import { useKite } from '../store';
import { snapshotCache } from '../pageSnapshot';
import { now } from '../platform';
import { tabNotes } from './ItemRow';

/** How long the pointer rests on a row before the first card. */
const REST_MS = 450;
/** How long the card waits for the pointer to come back after it leaves a row. */
const LINGER_MS = 100;
/** The pointer off the rows for longer than this, and the next card waits again. */
const WARM_MS = 300;
/** A card that is leaving is gone by now even where its transition does not run. */
const GONE_MS = 400;
/** The room between the sidebar and the card, and between the card and the window's edge. */
const GAP = 8;

const ROWS = '.sidebar .row[data-kind="tab"][data-flip]';

interface Shown {
  id: ID;
  leaving: boolean;
}

export function TabPreview() {
  const on = useKite((st) => st.s.settings.tabPreviews);
  return on ? <Watch /> : null;
}

/** Watches the pointer over the rows and says which tab's card is wanted. */
function Watch() {
  const [shown, setShown] = useState<Shown | null>(null);
  const hideNow = useRef<() => void>(() => {});
  // Anything opening over the window (from the menu bar too, which sends no key press here) sends the card away.
  const covered = useKite((st) => !!(st.ui.commandBar || st.ui.panel || st.ui.menu) || (st.s.settings.sidebarCollapsed && !st.ui.sidebarPeek));

  useEffect(() => {
    let over: HTMLElement | null = null;
    /** A row whose card was sent away (clicked, typed over): quiet until the pointer has left it. */
    let dismissed: string | null = null;
    let up = false;
    let leftAt = -Infinity;
    let wait: number | undefined;
    let linger: number | undefined;
    const clear = () => {
      window.clearTimeout(wait);
      window.clearTimeout(linger);
    };
    const show = (row: HTMLElement) => {
      up = true;
      setShown({ id: row.dataset.flip!, leaving: false });
    };
    const leave = () => {
      up = false;
      setShown((s) => s && { ...s, leaving: true });
    };
    const hide = () => {
      clear();
      dismissed = over?.dataset.flip ?? null;
      leftAt = -Infinity;
      if (up) leave();
    };
    hideNow.current = hide;
    const enter = (row: HTMLElement | null) => {
      if (row === over) return;
      const was = over;
      over = row;
      clear();
      if (!row) {
        dismissed = null;
        if (was) leftAt = performance.now();
        if (up) linger = window.setTimeout(leave, LINGER_MS);
        return;
      }
      if (row.dataset.flip === dismissed) return;
      dismissed = null;
      // Still up, or only just off the rows: the next one is shown at once.
      if (up || performance.now() - leftAt < WARM_MS) show(row);
      else wait = window.setTimeout(() => show(row), REST_MS);
    };
    const pointerOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || document.body.classList.contains('dragging')) return;
      enter(e.target instanceof Element ? e.target.closest<HTMLElement>(ROWS) : null);
    };
    const pointerOut = (e: PointerEvent) => !e.relatedTarget && enter(null); // out of the window
    // The window losing the keyboard, not a field inside it (which this capturing listener hears too).
    const away = (e: Event) => e.target === window && hide();
    const events = ['pointerdown', 'keydown', 'contextmenu', 'wheel', 'scroll'];
    document.addEventListener('pointerover', pointerOver);
    document.addEventListener('pointerout', pointerOut);
    events.forEach((type) => window.addEventListener(type, hide, true));
    window.addEventListener('blur', away);
    return () => {
      clear();
      document.removeEventListener('pointerover', pointerOver);
      document.removeEventListener('pointerout', pointerOut);
      events.forEach((type) => window.removeEventListener(type, hide, true));
      window.removeEventListener('blur', away);
    };
  }, []);

  useEffect(() => {
    if (covered) hideNow.current();
  }, [covered]);

  useEffect(() => {
    if (!shown?.leaving) return;
    const t = window.setTimeout(() => setShown(null), GONE_MS);
    return () => window.clearTimeout(t);
  }, [shown]);

  const app = document.querySelector<HTMLElement>('.app');
  return shown && app ? createPortal(<Card {...shown} app={app} onGone={() => setShown(null)} />, app) : null;
}

/** Lies beside the sidebar, on the page's side, level with its row. */
function Card({ id, leaving, app, onGone }: Shown & { app: HTMLElement; onGone: () => void }) {
  const tab = useKite((st) => st.s.items[id]);
  const asleep = useKite((st) => !st.ui.loaded.includes(id) && st.s.activeBySpace[st.s.activeSpaceId] !== id);
  const side = useKite((st) => st.s.settings.sidebarSide);
  const place = useRef<HTMLDivElement>(null);
  const url = tab?.kind === 'tab' ? tab.url : '';
  const picture = url ? snapshotCache.get(id, url, now()) : null;

  useLayoutEffect(() => {
    const el = place.current;
    const row = app.querySelector<HTMLElement>(`.sidebar .row[data-flip="${CSS.escape(id)}"]`);
    const sidebar = app.querySelector<HTMLElement>('.sidebar');
    // A card on its way out stays where it is.
    if (leaving || !el || !row || !sidebar) return;
    const frame = app.getBoundingClientRect();
    const bar = sidebar.getBoundingClientRect();
    const x = side === 'left' ? bar.right - frame.left + GAP : bar.left - frame.left - el.offsetWidth - GAP;
    const y = Math.max(GAP, Math.min(row.getBoundingClientRect().top - frame.top, frame.height - el.offsetHeight - GAP));
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    if (el.dataset.placed === undefined) {
      // The first place is taken at once; only later moves travel.
      void el.offsetWidth;
      el.dataset.placed = '';
    }
  });

  if (tab?.kind !== 'tab') return null;
  const home = hostOf(tab.url);
  const awayFromHome = !!tab.homeUrl && hostOf(tab.homeUrl) !== '' && tab.url !== tab.homeUrl;
  return (
    <div className="tab-preview" ref={place} aria-hidden="true">
      <div className="tab-preview-card" data-testid="tab-preview" data-leaving={leaving || undefined} data-side={side} onTransitionEnd={(e) => leaving && e.target === e.currentTarget && onGone()}>
        {picture && <img className="tab-preview-picture" src={picture} alt="" draggable={false} />}
        <span className="tab-preview-title">{displayTitle(tab)}</span>
        <span className="tab-preview-host">{home || displayUrl(tab.url)}</span>
        {tabNotes(awayFromHome, asleep).map((note) => (
          <span key={note} className="tab-preview-note">{note}</span>
        ))}
      </div>
    </div>
  );
}
