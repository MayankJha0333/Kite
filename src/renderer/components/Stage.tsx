import { flatVisible, locate } from '@shared/tree';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ID, Item, SplitOrientation } from '@shared/types';
import * as ops from '@shared/ops';
import { act, markLoaded, setUi, toast, useKite } from '../store';
import { openUrl, splitWithCmd } from '../commands';
import { MAX_PANES, addToSplit, createSplit, movePane } from '@shared/split';
import { now } from '../platform';
import { PageThread, WebSurface } from './WebSurface';
import { setupPage, usePolicySync } from '../pageSetup';
import { FindBar } from './FindBar';
import { StoreBar } from './StoreBar';
import { SplitChrome, splitRects, paneStyle } from './SplitView';
// Loaded on first use: the editor and Settings are large and most sessions never open them.
const loadNoteEditor = () => import('./NoteEditor').then((m) => ({ default: m.NoteEditor }));
const NoteEditor = lazy(loadNoteEditor);
const SettingsPanel = lazy(() => import('./Settings').then((m) => ({ default: m.SettingsPanel })));
import { Peek } from './Peek';
import { DropZone, onStageDrop, useDnd } from '../dnd';
import { partitionForTab } from '@shared/profiles';
import { inClaudeSpace } from '@shared/spaces';
import { LoadError } from './LoadError';
import { StartPage } from './StartPage';
import { isNewTabUrl, sourceTarget } from '@shared/url';
import { extensionUrlOwner } from '@shared/extensions';
import { extensionPageOf, stoppedExtensionOf, useExtensionPages } from '../extensions';
import { ExtensionNotice } from './ExtensionNotice';
import { SourceView } from './SourceView';
import { PanelGuard } from './Panels';
import { LIBRARY, LibraryPage, OVER_SETTINGS, isLibrary, useExit } from './Sheet';
import { motionScale, SPRING_VARS } from '../theme';
import { reduceMotion } from '../flip';
import { surface } from '../surfaces';
import { HistoryPage } from './HistoryPage';
import { ArchivePage } from './ArchivePage';
import { DownloadsPanel } from './Downloads';
import { ExtensionsPanel } from './Extensions';
import { ExtensionSidePanel } from './ExtensionSidePanel';

// Settings' and the editor's code are fetched when the window is idle, so the first open fades in once, not after a blank wait.
setTimeout(() => {
  void import('./Settings');
  void loadNoteEditor();
}, 1500);

type Rect = { left: number; top: number; width: number; height: number };
const FULL: Rect = { left: 0, top: 0, width: 100, height: 100 };

/* ---- what changes on screen -------------------------------------------------
   Tabs are cards in a stack. A new tab is dealt onto the top from below while the page you
   leave sinks back; closing one drops the top card away and the one beneath comes forward;
   switching between tabs comes up from below or down from above, as their rows lie in the
   sidebar. A pane added to (or closed in) a Split View slides in from (out to) its side. Only
   the last change is ever drawn: changing again mid-way drops the page before. */

type Side = 'left' | 'right' | 'up' | 'down';
/** `deal`: a tab that did not exist; `reveal`: the one under a closed tab; `below` / `above`: by its row in the sidebar; `fade`: no order to go by. */
type Enter = 'deal' | 'reveal' | 'below' | 'above' | 'fade' | Side;
/** `under`: still while the next page fades in over it; `out`: fades away; `sink`: goes back under a dealt card; `shut`: closed, drops away; a side: the closed pane slides off. */
type Exit = 'under' | 'out' | 'sink' | 'shut' | Side;
/** A page as it was on screen: where it lay. `from`: where its own movement had got to when it was told to leave. */
type Shot = { id: ID; rect: Rect; inSplit: boolean };
type Leaving = Shot & { exit: Exit; from?: React.CSSProperties };
/** `at`: the selected item; `bare`: a note or the start page, card-colored, with no page slot; `items`: what existed. */
type Shown = { shots: Shot[]; bare: boolean; at: ID | null; items: Record<ID, Item> };
/** `held`: the keyboard was in a page that left. */
type Swap = { key: string; leaving: Leaving[]; enter: Partial<Record<ID, Enter>>; ms: number; held: boolean };

/** Each change's length in ms at Calm and 1× (page.css): --t-key, --t-move, --t-settle, and a pane's --spring-firm-dur. */
const SWITCH_MS = 150;
const DEAL_MS = 280;
const SHUT_MS = 240;
const PANE_MS = 250;

const sideOf = (r: Rect): Side => (r.width < 100 ? (r.left + r.width / 2 < 50 ? 'left' : 'right') : r.top + r.height / 2 < 50 ? 'up' : 'down');

/** Which way the sidebar says you went: down its list or up it. Unknown across Spaces and into closed folders. */
function wayTo(from: ID | null, to: ID | null): 'below' | 'above' | 'fade' {
  const { s } = useKite.getState();
  const order = flatVisible(s, s.activeSpaceId, true);
  const a = from ? order.indexOf(from) : -1;
  const b = to ? order.indexOf(to) : -1;
  return a < 0 || b < 0 ? 'fade' : b > a ? 'below' : 'above';
}

/** Where a page that is still moving has got to, so its way out starts there and not from rest. */
function whereNow(id: ID): React.CSSProperties | undefined {
  const el = document.querySelector(`[data-testid="slot-${id}"]`);
  if (!el?.getAnimations().length) return undefined;
  const { transform, opacity } = getComputedStyle(el);
  return { '--from-transform': transform, '--from-opacity': opacity } as React.CSSProperties;
}

function planSwap(key: string, was: Shown, now: Shown): Swap {
  const stays = new Set(now.shots.map((x) => x.id));
  const stood = new Set(was.shots.map((x) => x.id));
  const gone = was.shots.filter((x) => !stays.has(x.id));
  const { s, ui } = useKite.getState();
  // Still a tab with its page: otherwise it was closed or archived (a pinned one, closed, has its page let go).
  const kept = (id: ID) => s.items[id]?.kind === 'tab' && ui.loaded.includes(id);
  const enter: Swap['enter'] = {};
  // A page common to both means panes came or went; none means another tab altogether.
  const panes = now.shots.some((x) => stood.has(x.id));
  let leaving: Leaving[];
  let ms: number;
  if (panes) {
    ms = PANE_MS;
    for (const x of now.shots) if (!stood.has(x.id)) enter[x.id] = sideOf(x.rect);
    leaving = gone.map((x) => ({ ...x, exit: sideOf(x.rect) }));
  } else {
    const dealt = now.shots.some((x) => !was.items[x.id]);
    const closed = !dealt && gone.some((x) => !kept(x.id));
    ms = dealt ? DEAL_MS : closed ? SHUT_MS : SWITCH_MS;
    // Otherwise come in only over something: a page left underneath, or the card's own color as a note or the start page showed it.
    const how = dealt ? 'deal' : closed ? 'reveal' : gone.length || was.bare ? wayTo(was.at, now.at) : undefined;
    if (how) for (const x of now.shots) enter[x.id] = how;
    // With nothing arriving over it (the start page took over), the page fades away instead.
    const covered = now.shots.length > 0 || key.startsWith('note:');
    leaving = gone.map((x) => ({ ...x, exit: closed ? 'shut' : dealt ? 'sink' : covered ? 'under' : 'out', from: whereNow(x.id) }));
  }
  // A closed or archived tab that was making sound goes at once: kept, it could be popped out into a floating video
  // on its way.
  leaving = leaving.filter((x) => !ui.playing[x.id] || kept(x.id));
  const focused = document.activeElement?.closest('.surface-slot')?.getAttribute('data-testid');
  return { key, leaving, enter, ms, held: gone.some((x) => focused === `slot-${x.id}`) };
}

function useSlotMotion(key: string, shown: Shown): Swap {
  const scale = useKite((st) => motionScale(st.s.settings));
  const [swap, setSwap] = useState<Swap>(() => ({ key, leaving: [], enter: {}, ms: 0, held: false }));
  const last = useRef(shown);
  // Planned in the same pass that changes the page, so the one being left is never hidden for a frame.
  const next = swap.key === key ? swap : planSwap(key, last.current, shown);
  if (next !== swap) setSwap(next);
  useLayoutEffect(() => {
    last.current = shown;
  });
  useEffect(() => {
    if (!next.leaving.length && !Object.keys(next.enter).length) return;
    // A little over the animation's own time, so its last frame is drawn before the marks go.
    const t = setTimeout(() => setSwap((s) => ({ ...s, leaving: [], enter: {}, held: false })), next.ms * scale + 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next.key]);
  return next;
}

export function Stage() {
  const activeId = useKite((st) => ops.activeItemId(st.s));
  const active = useKite((st) => (activeId ? st.s.items[activeId] : null));
  const loadedRaw = useKite((st) => st.ui.loaded);
  const items = useKite((st) => st.s.items);
  const loaded = useMemo(() => loadedRaw.filter((id) => items[id]?.kind === 'tab'), [loadedRaw, items]);
  // While Settings plays its exit animation it is still drawn (ui.leaving), then goes. It also
  // stays under a sheet opened from one of its rows (Link routing, Boosts), as a window under a pane.
  const settingsPage = useKite((st) => {
    const open = st.ui.panel ? st.ui.panel : st.ui.leaving ? st.ui.leaving.panel : null;
    return open === 'settings' || open === 'shortcuts' || (st.ui.under !== undefined && open !== null && OVER_SETTINGS.includes(open));
  });
  // The Library (History, Downloads, Archive, Extensions) is a page too; it also stays drawn while it leaves.
  const libraryPanel = useKite((st) => {
    const open = st.ui.panel ?? st.ui.leaving?.panel ?? null;
    return open && LIBRARY.includes(open) ? open : null;
  });
  const libraryLeaving = useKite((st) => st.ui.panel === null && isLibrary(st.ui.leaving?.panel));
  // `under` outlives a sheet that was left some other way than closePanel (a shortcut that opens History over it).
  const under = useKite((st) => st.ui.under !== undefined && !(st.ui.panel !== null && OVER_SETTINGS.includes(st.ui.panel)));
  useEffect(() => {
    if (under) setUi({ under: undefined });
  }, [under]);
  // Going to another tab (or a new one) leaves Settings, like leaving a page. Switching
  // Space keeps it open, so each Space can be styled from Settings.
  const spaceId = useKite((st) => st.s.activeSpaceId);
  const panel = useKite((st) => st.ui.panel);
  const last = useRef({ activeId, spaceId });
  useEffect(() => {
    const before = last.current;
    last.current = { activeId, spaceId };
    if (before.activeId === activeId || before.spaceId !== spaceId) return;
    // Only the panel that was open *in this render* counts: this effect can run a beat
    // late, after a ⌘, that just opened Settings, and must not close that one.
    if (panel === 'settings' || panel === 'shortcuts' || isLibrary(panel)) setUi({ panel: null, panelArg: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, spaceId]);

  const rects = useMemo<Record<ID, Rect>>(() => {
    if (!active) return {};
    if (active.kind === 'tab') return { [active.id]: FULL };
    if (active.kind === 'split') return splitRects(active);
    return {};
  }, [active]);

  const shown: Shown = {
    shots: Object.entries(rects).map(([id, rect]) => ({ id, rect, inSplit: active?.kind === 'split' })),
    bare: !active || active.kind === 'note',
    at: activeId,
    items,
  };
  const swap = useSlotMotion(`${active?.kind === 'note' ? `note:${active.id}` : ''}|${Object.keys(rects).sort().join(' ')}`, shown);
  const leaving = new Map(swap.leaving.map((x) => [x.id, x]));

  // The keyboard was in the page that left: it goes to the new one at once.
  useEffect(() => {
    if (swap.held) surface(active?.kind === 'split' ? active.panes[active.focused] : active?.id)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swap.key]);

  // Pages that should be on screen must be mounted even if not yet in the loaded list,
  // and a page closed a moment ago stays mounted until it has gone from view.
  // Each keeps its place among them: `loaded` puts the tab you open last, and React moves an
  // element it reorders. A moved <webview> starts over, so the tab you came back to lost its Back history.
  const order = useRef<ID[]>([]);
  const mounted = useMemo(() => {
    const closing = new Set(swap.leaving.map((x) => x.id));
    const want = new Set([...loaded, ...Object.keys(rects), ...closing].filter((id) => items[id]?.kind === 'tab' || closing.has(id)));
    const kept = order.current.filter((id) => want.has(id));
    for (const id of want) if (!kept.includes(id)) kept.push(id);
    order.current = kept;
    return kept;
  }, [loaded, rects, items, swap]);

  return (
    <main className="stage" data-testid="stage">
      <DropZone zone={{ type: 'stage' }} className="card" testId="page-card" data-split={active?.kind === 'split' || undefined}>
        {mounted.map((id) => (
          <SurfaceSlot
            key={id}
            id={id}
            rect={rects[id]}
            inSplit={active?.kind === 'split' && active.panes.includes(id)}
            focusedInSplit={active?.kind === 'split' && active.panes[active.focused] === id}
            enter={swap.enter[id]}
            leaving={rects[id] ? undefined : leaving.get(id)}
          />
        ))}
        {active?.kind === 'split' && <SplitChrome split={active} enter={swap.enter} />}
        <DropHint active={active} />
        {active?.kind === 'note' && (
          <Suspense fallback={<div className="lazy-wait" aria-busy="true" />}>
            <NoteEditor key={active.id} note={active} />
          </Suspense>
        )}
        {!active && <StartPage />}
        <StoreBar />
        <FindBar />
        {settingsPage && (
          <PanelGuard key="settings">
            <Suspense fallback={<div className="lazy-wait kite-page" aria-busy="true" />}>
              <SettingsPanel />
            </Suspense>
          </PanelGuard>
        )}
        {libraryPanel && (
          <PanelGuard key="library">
            <LibraryPage panel={libraryPanel} leaving={libraryLeaving}>
              {libraryPanel === 'history' ? <HistoryPage /> : libraryPanel === 'downloads' ? <DownloadsPanel /> : libraryPanel === 'archive' ? <ArchivePage /> : <ExtensionsPanel />}
            </LibraryPage>
          </PanelGuard>
        )}
      </DropZone>
      <ExtensionSidePanel />
      <Peek />
    </main>
  );
}

/** Where a tab dragged over the page will land: which part of the card, and how the split is made. */
type Place = { rect: Rect; orientation: SplitOrientation; index: number };

/** The part of the page under the pointer (x, y from 0 to 1 across the card) that a dropped tab would take. */
function placeFor(active: Item | null, dragId: ID, x: number, y: number): Place | null {
  if (!active || active.id === dragId) return null;
  if (active.kind === 'tab') {
    // One page showing: the nearest edge decides. Left or right splits side by side, top or bottom stacks.
    const dx = x - 0.5;
    const dy = y - 0.5;
    const row = Math.abs(dx) >= Math.abs(dy);
    const first = row ? dx < 0 : dy < 0;
    const rect = row ? { left: first ? 0 : 50, top: 0, width: 50, height: 100 } : { left: 0, top: first ? 0 : 50, width: 100, height: 50 };
    return { rect, orientation: row ? 'row' : 'column', index: first ? 0 : 1 };
  }
  if (active.kind !== 'split' || active.panes.length >= MAX_PANES || active.panes.includes(dragId)) return null;
  // Already a split: the tab goes between the panes nearest the pointer, and every pane ends up the same size.
  const along = active.orientation === 'row' ? x : y;
  let start = 0;
  let index = 0;
  active.sizes.forEach((size) => {
    if (along > start + size / 2) index++;
    start += size;
  });
  const share = 100 / (active.panes.length + 1);
  const rect = active.orientation === 'row' ? { left: index * share, top: 0, width: share, height: 100 } : { left: 0, top: index * share, width: 100, height: share };
  return { rect, orientation: active.orientation, index };
}

/** What the hint is showing right now; the drop reads it (the drop itself arrives through dnd.tsx). */
let aim: Place | null = null;

/** A tab dropped on the page joins what is showing, in the place the hint showed. */
function dropOnPage(tabId: ID, place: Place | null) {
  const s = useKite.getState().s;
  if (s.items[tabId]?.kind !== 'tab') return;
  const activeId = ops.activeItemId(s);
  const active = activeId ? s.items[activeId] : null;
  if (!place || !active) return splitWithCmd(tabId);
  const done = act((d) => {
    if (active.kind === 'tab') {
      const splitId = createSplit(d, [active.id, tabId], now(), place.orientation);
      if (!splitId) return null;
      if (place.index === 0) movePane(d, splitId, 1, 0);
      ops.select(d, tabId, now());
      return splitId;
    }
    if (active.kind === 'split' && addToSplit(d, active.id, tabId, place.index)) {
      ops.select(d, tabId, now());
      return active.id;
    }
    return null;
  });
  if (!done) return toast('Can’t add that tab to this Split View');
  const split = useKite.getState().s.items[done];
  if (split?.kind === 'split') split.panes.forEach(markLoaded);
}

/** How long the hint takes to glide to another part of the page (--t-pop). */
const HINT_MS = 180;

/** Glides `el` from where it was drawn to where it now lies; `stretch` carries its size across too. */
function glide(el: HTMLElement | null, from: DOMRect | undefined, ms: number, stretch: boolean) {
  if (!el || !from) return;
  el.getAnimations().forEach((a) => a.cancel());
  const to = el.getBoundingClientRect();
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const size = stretch ? ` scale(${from.width / to.width}, ${from.height / to.height})` : '';
  el.animate([{ transform: `translate(${dx}px, ${dy}px)${size}` }, { transform: 'none' }], { duration: ms, easing: SPRING_VARS['--spring-firm'] });
}

/** While a tab is dragged over the page: a neutral wash over the part of the page it will take. */
function DropHint({ active }: { active: Item | null }) {
  const dragId = useDnd((st) => (st.target?.type === 'stage' ? st.dragging : null));
  const dragged = useKite((st) => (dragId ? st.s.items[dragId] : null));
  const [place, setPlace] = useState<Place | null>(null);
  const ref = useRef({ active, place });
  ref.current = { active, place };
  const on = dragged?.kind === 'tab';
  const wash = useRef<HTMLDivElement | null>(null);
  const label = useRef<HTMLDivElement | null>(null);
  // Where the two were drawn just before the target changed (mid-glide counts).
  const from = useRef<{ wash?: DOMRect; label?: DOMRect }>({});
  const scale = useKite((st) => motionScale(st.s.settings));
  useLayoutEffect(() => {
    if (reduceMotion()) return;
    glide(wash.current, from.current.wash, HINT_MS * scale, true);
    // The words only travel: stretched with the wash they would smear.
    glide(label.current, from.current.label, HINT_MS * scale, false);
    from.current = {};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);

  useEffect(() => {
    onStageDrop((id) => {
      const p = aim;
      aim = null;
      dropOnPage(id, p);
    });
  }, []);

  useEffect(() => {
    aim = null;
    setPlace(null);
    if (!on || !dragId) return;
    const move = (e: PointerEvent) => {
      const card = document.querySelector('.stage > .card')?.getBoundingClientRect();
      if (!card) return;
      const next = placeFor(ref.current.active, dragId, (e.clientX - card.left) / card.width, (e.clientY - card.top) / card.height);
      aim = next;
      const was = ref.current.place;
      if (next?.index === was?.index && next?.orientation === was?.orientation && !next === !was) return;
      from.current = { wash: wash.current?.getBoundingClientRect(), label: label.current?.getBoundingClientRect() };
      setPlace(next);
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, [on, dragId]);

  if (!on || !place) return null;
  const r = place.rect;
  const at = { left: `${r.left}%`, top: `${r.top}%`, width: `${r.width}%`, height: `${r.height}%` };
  return (
    <>
      <div ref={wash} className="drop-hint" data-testid="drop-hint" aria-hidden="true" style={at} />
      <div ref={label} className="drop-label" aria-hidden="true" style={at}>
        <span>Open here</span>
      </div>
    </>
  );
}

function SurfaceSlot({ id, rect, focusedInSplit, inSplit, enter, leaving }: { id: ID; rect?: Rect; focusedInSplit: boolean; inSplit: boolean; enter?: Enter; leaving?: Leaving }) {
  const live = useKite((st) => st.s.items[id]) as Extract<Item, { kind: 'tab' }> | undefined;
  // A tab moved into (or out of) an isolated Space reloads with that Space's cookie jar.
  const livePartition = useKite((st) => partitionForTab(st.s, id));
  // A Space that is always dark (or light) shows its pages that way; 'system' leaves them following the system.
  const liveScheme = useKite((st) => {
    const mode = st.s.spaces.find((sp) => sp.id === locate(st.s, id)?.spaceId)?.theme.mode;
    return mode === 'dark' || mode === 'light' ? mode : null;
  });
  // A page on its way out keeps what it had: a closed tab has no item left, and another cookie jar would reload it.
  const kept = useRef({ item: live!, partition: livePartition, scheme: liveScheme });
  if (!leaving && live) kept.current = { item: live, partition: livePartition, scheme: liveScheme };
  const { item, partition, scheme } = kept.current;
  usePolicySync(id, false);
  const error = useKite((st) => st.ui.loadError[id]);
  const loading = useKite((st) => !!st.ui.loading[id]);
  const visible = !!rect;
  const drawn = visible || !!leaving;
  // The failed page's message fades out when the page is tried again.
  const [errorDrawn] = useExit(!!error);
  const lastError = useRef(error);
  if (error) lastError.current = error;
  // Claude's tabs stay drawn while nobody sees them (see .surface-slot[data-claude] in page.css).
  const claude = useKite((st) => inClaudeSpace(st.s, id));
  const pages = useExtensionPages();
  const ext = extensionPageOf(pages, item.url, item.extension);
  // Its extension is not running: still loading (a page opened now would be turned away), off, removed or failed. The page waits, never shown as a blank.
  const stopped = stoppedExtensionOf(pages, item);
  // Remember which extension a page belongs to, so the tab can still name it once it is off or gone.
  const who = ext?.who;
  const known = item.extension;
  useEffect(() => {
    if (!who || (known?.id === who.id && known.name === who.name && known.icon === who.icon && known.storeId === who.storeId && !known.popup)) return;
    act((d) => ops.updateTab(d, id, { extension: { ...who } }, now()));
  }, [id, who, known]);
  const at = rect ? { rect, inSplit } : leaving;
  const style = at
    ? at.inSplit
      ? paneStyle(at.rect)
      : { left: `${at.rect.left}%`, top: `calc(${at.rect.top}% + var(--page-top, 0px))`, width: `${at.rect.width}%`, height: `calc(${at.rect.height}% - var(--page-top, 0px))` }
    : undefined;
  const drawnStyle = leaving?.from ? { ...style, ...leaving.from } : style;
  const surfaceEl = (
      <WebSurface
        key={partition}
        partition={partition}
        scheme={scheme}
        snapshots={!claude}
        id={id}
        initialUrl={item.url}
        visible={visible}
        onFail={(err) => setUi((u) => (u.loadError[id] === err || (!err && !u.loadError[id]) ? {} : { loadError: { ...u.loadError, [id]: err ?? undefined } }))}
        onNavigate={(url) => act((d) => ops.updateTab(d, id, { url }, now()))}
        onTitle={(title) => !extensionUrlOwner(item.url) && act((d) => ops.updateTab(d, id, { title }, now()))}
        onFavicon={(favicon) => !extensionUrlOwner(item.url) && act((d) => ops.updateTab(d, id, { favicon }, now()))}
        onLoading={(l) => setUi((u) => ({ loading: { ...u.loading, [id]: l } }))}
        onNav={(back, forward) => setUi((u) => ({ nav: { ...u.nav, [id]: { back, forward } } }))}
        onLink={(decision, url) => openUrl(url, decision, { sourceTabId: id })}
        onOpen={(url, background) => /^https?:\/\//i.test(url) && openUrl(url, background ? 'background' : 'new', { sourceTabId: id })}
        onReady={(handle, url) => {
          setupPage(id, handle, url, false);
          if (useKite.getState().ui.muted[id]) handle.setMuted(true);
        }}
        onMedia={(playing) => setUi((u) => ({ playing: { ...u.playing, [id]: playing } }))}
        onFound={(active, total) => setUi({ findResult: { active, total } })}
        onZoom={(percent) => setUi((u) => ({ zoom: { ...u.zoom, [id]: percent } }))}
        onFocus={() => {
          const sp = ops.activeItemId(useKite.getState().s);
          const it = sp ? useKite.getState().s.items[sp] : null;
          if (it?.kind === 'split' && it.panes.includes(id) && it.panes[it.focused] !== id) act((d) => ops.select(d, id, now()));
        }}
      />
  );
  return (
    <div
      className="surface-slot"
      data-visible={visible || undefined}
      data-enter={enter}
      data-leaving={leaving?.exit}
      data-claude={(claude && !drawn) || undefined}
      {...(leaving || (claude && !visible) ? ({ inert: '' } as object) : {})}
      data-focused={focusedInSplit || undefined}
      data-split={at?.inSplit || undefined}
      style={drawnStyle}
      data-testid={`slot-${id}`}
    >
      {isNewTabUrl(item.url) ? (
        drawn && <StartPage tabId={id} />
      ) : sourceTarget(item.url) ? (
        drawn && <SourceView url={sourceTarget(item.url)!} partition={partition} />
      ) : (
        <>
          {/* Each page has its own string, so each pane of a Split View shows its own load. */}
          <PageThread loading={loading && visible} />
          {stopped ? stopped.state === 'starting' ? null : <ExtensionNotice id={id} stopped={stopped} /> : surfaceEl}
        </>
      )}
      {errorDrawn && drawn && lastError.current && <LoadError id={id} error={lastError.current} leaving={!error} />}
    </div>
  );
}

