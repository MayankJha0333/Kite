import type { ID, Space, TabItem } from '@shared/types';
import { Info, Search, ShieldCheck, SlidersHorizontal, Wand2 } from 'lucide-react';
import { boostsFor } from '@shared/boosts';
import * as ops from '@shared/ops';
import { displayUrl, hostOf, isNewTabUrl } from '@shared/url';
import { extensionPageOf, useExtensionPages } from '../extensions';
import { activeSpace, isBlankTab } from '@shared/tree';
import { ARCHIVE_CHOICES, defaultSettings } from '@shared/defaults';
import { act, setUi, useKite } from '../store';
import { actions, focusStartPage, newTabHooks, selectItem } from '../commands';
import { desktopChrome, isMac } from '../platform';
import { ItemRow, TreeEntry } from './ItemRow';
import { Favorites } from './Favorites';
import { NewSpaceButton, SpaceBar, SpaceHeader, useSpaceSwipe } from './Spaces';
import { useEffect, useRef, useState } from 'react';
import { lastInputWasPointer, reduceMotion, useFlip, useFold } from '../flip';
import { motionScale } from '../theme';
import { formatShortcut } from '@shared/shortcuts';
import { openMenu } from './ContextMenu';
import { useExit } from './Sheet';
import { TabPreview } from './TabPreview';
import { DropZone } from '../dnd';
import { SecurityIcon, SiteInfo, useSecurity } from './SiteInfo';
import { Rail, RailView } from './rail/Rail';
import { DownloadStatus } from './rail/downloadStatus';
import { UpdateBanner } from './UpdateBanner';
import { ExtensionsButtons } from './ExtensionsMenu';
import { SFSymbol } from './SFSymbol';

/**
 * The one-line hints in the empty Pinned and Today areas show until that area has been
 * used once, and never again. That memory is about this person's first minutes, not about
 * their tabs, so it is kept beside the saved state rather than in it.
 */
const TAUGHT_KEY = 'kite-taught';

function readTaught(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(TAUGHT_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function useTaught(area: 'pinned' | 'today', used: boolean): boolean {
  const [taught, setTaught] = useState(() => !!readTaught()[area]);
  useEffect(() => {
    if (!used || taught) return;
    setTaught(true);
    try {
      localStorage.setItem(TAUGHT_KEY, JSON.stringify({ ...readTaught(), [area]: true }));
    } catch {
      /* no storage: the hint comes back next launch, nothing worse */
    }
  }, [used, taught, area]);
  return taught || used;
}

/** "after 12 hours", from the Space's own auto-archive time or the one in Settings; empty when tabs are never archived. */
function tidiesAfter(ms: number | null): string {
  if (ms === null) return '';
  const known = ARCHIVE_CHOICES.find((c) => c.ms === ms);
  if (known) return ` and tidy themselves after ${known.label}`;
  const hours = Math.max(1, Math.round(ms / 3_600_000));
  return ` and tidy themselves after ${hours} hour${hours === 1 ? '' : 's'}`;
}

/** The Pinned section. Folding it plays the same fold as a folder's rows; a fold that keeps the tab you are on shows it under the header. */
function PinnedSection({ space, peek, taught }: { space: Space; peek: ID | null; taught: boolean }) {
  const { ref, drawn, folding } = useFold<HTMLElement>(!space.pinnedCollapsed);
  return (
    <div className="sb-pinned">
      <section ref={ref} className="sb-section" aria-label="Pinned" data-testid="pinned-list" role="tree" data-collapsed={space.pinnedCollapsed || undefined} data-leaving={folding || undefined} aria-hidden={folding || undefined} {...(folding ? { inert: '' } : {})}>
        {drawn && space.pinned.map((id) => <ItemRow key={id} id={id} list="pinned" depth={0} />)}
        {!space.pinnedCollapsed && (
          <DropZone zone={{ type: 'end', list: 'pinned', spaceId: space.id }} className="list-end" testId="pinned-end" data-empty={space.pinned.length === 0 || undefined}>
            {/* Never pinned anything: say how. After that an empty Pinned area takes no room, and a drop slot shows only mid-drag. */}
            {space.pinned.length === 0 && !taught && <p className="hint" data-flip="hint-pinned" data-testid="hint-pinned">Drag a tab here to pin it</p>}
            {space.pinned.length === 0 && taught && <span className="pin-slot">Drop here to pin</span>}
          </DropZone>
        )}
      </section>
      {space.pinnedCollapsed && peek && (
        <div className="folder-peek" data-testid="pinned-peek">
          <ItemRow id={peek} list="pinned" depth={0} last />
        </div>
      )}
    </div>
  );
}

export function Sidebar() {
  // With nothing open, the empty page's big search box is the one place to start:
  // the sidebar doesn't show a second, smaller one.
  const showUrl = useKite((st) => st.s.settings.showUrlBar && !!ops.activeItemId(st.s));
  const space = useKite((st) => activeSpace(st.s));
  const shortcuts = useKite((st) => st.s.settings.shortcuts);
  const width = useKite((st) => st.s.settings.sidebarWidth);
  // Room for the window buttons (macOS), which sit in the sidebar's corner on either side. None in full screen.
  const fullscreen = useKite((st) => st.ui.fullscreen);
  const needsLightsGap = desktopChrome && isMac && !fullscreen;
  const onWheel = useSpaceSwipe();
  const spaceIndex = useKite((st) => st.s.spaces.findIndex((x) => x.id === st.s.activeSpaceId));
  // Arc: a collapsed Pinned section still shows the pinned tab you are on (the folder it sits in, if any).
  const pinnedPeek = useKite((st) => {
    const sp = activeSpace(st.s);
    if (!sp.pinnedCollapsed) return null;
    const a = st.s.activeBySpace[sp.id];
    return a ? ops.pinnedRootOf(st.s, sp.id, a) : null;
  });
  // Rows glide to their new place when the tree changes (see flip.ts): render on every
  // change to items or Favorites, so the measurement runs after each commit.
  const items = useKite((st) => st.s.items);
  useKite((st) => activeSpace(st.s).favorites);
  const activeId = useKite((st) => st.s.activeBySpace[st.s.activeSpaceId] ?? null);
  // "New Tab" is one thing in the sidebar. The empty tab it opens has no row of its own in
  // Today: while it is the tab on screen, the "New Tab" row is the selected row, and a row
  // appears only once a page has loaded in it.
  const blankId = space.today.find((id) => isBlankTab(items[id])) ?? null;
  const onBlank = blankId !== null && activeId === blankId;
  const today = space.today.filter((id) => id !== blankId);
  const openNewTab = () => {
    if (blankId === null || onBlank || newTabHooks.page()) return actions.newTabPage();
    selectItem(blankId);
    requestAnimationFrame(focusStartPage);
  };
  const archiveAfter = useKite((st) => (space.archiveAfterMs === undefined ? st.s.settings.archiveAfterMs : space.archiveAfterMs));
  const pinnedTaught = useTaught('pinned', useKite((st) => st.s.spaces.some((sp) => sp.pinned.length > 0)));
  const todayTaught = useTaught('today', useKite((st) => st.s.history.length > 0 || st.s.archive.length > 0 || st.s.spaces.some((sp) => sp.today.some((id) => !isBlankTab(st.s.items[id])))));
  // The footer's sliders button is the front door to how Kite looks; it stays lit while
  // Customize, or the Settings it leads to, is open.
  const customizing = useKite((st) => st.ui.panel === 'customize');
  const inSettings = useKite((st) => st.ui.panel === 'settings' || st.ui.panel === 'shortcuts');
  // Tab lands on the open tab's row. With none in the lists (a Favorite is open, or the blank page), it lands on the first row instead.
  const treeEntry = useKite((st) => {
    const sp = activeSpace(st.s);
    const a = st.s.activeBySpace[sp.id] ?? null;
    const inTree = (ids: ID[]): boolean => ids.some((id) => {
      const it = st.s.items[id];
      return id === a || (it?.kind === 'folder' && inTree(it.children));
    });
    const rows = sp.today.filter((id) => !isBlankTab(st.s.items[id]));
    if (a && (inTree(sp.pinned) || rows.includes(a))) return null;
    return (sp.pinnedCollapsed ? null : sp.pinned[0]) ?? rows[0] ?? null;
  });
  // The rail's choice: your tabs, or one tool in their place.
  const view = useKite((st) => st.ui.sidebarView);
  const scroll = useRef<HTMLDivElement>(null);
  // The floating sidebar keeps its sheet while it slides away again.
  const collapsed = useKite((st) => st.s.settings.sidebarCollapsed);
  const floating = useKite((st) => st.ui.sidebarPeek) && collapsed;
  const [stillDrawn] = useExit(floating);
  const unpeeking = collapsed && !floating && stillDrawn;
  // A Space switched from the keyboard changes the window's colour at once, so the new ink never shows on the old shell.
  // Marked as the change is made, not after drawing it: the first thing to measure the new list (a row, the Space mark) would
  // already have started the colour's transition.
  useEffect(
    () =>
      useKite.subscribe((st, prev) => {
        if (st.s.activeSpaceId === prev.s.activeSpaceId || lastInputWasPointer()) return;
        const app = document.querySelector('.app');
        app?.setAttribute('data-instant', '');
        requestAnimationFrame(() => requestAnimationFrame(() => app?.removeAttribute('data-instant')));
      }),
    [],
  );
  useFlip(scroll, space.id);
  // The lists slide in from the new Space's side, for the keyboard too (sooner done). Remembered until the next
  // change, so a render while they slide does not cut the slide short.
  const slide = useRef({ index: spaceIndex, dir: 'none', by: 'pointer' });
  if (spaceIndex !== slide.current.index) slide.current = { index: spaceIndex, dir: spaceIndex > slide.current.index ? 'next' : 'prev', by: lastInputWasPointer() ? 'pointer' : 'key' };
  // Coming back from a tool, the list fades in; a Space's slide is over by then.
  const away = useRef(false);
  if (view !== 'tabs') {
    away.current = true;
    slide.current.dir = 'none';
  }

  return (
    <aside className="sidebar" data-testid="sidebar" aria-label="Sidebar" data-unpeek={unpeeking || undefined} style={{ width }}>
      <div className="sb-top drag" data-lights={needsLightsGap || undefined}>
        <div className="sb-top-btns no-drag">
          <IconBtn label="Toggle sidebar" testId="btn-toggle-sidebar" releaseFocus onClick={actions.toggleSidebar}>
            <SFSymbol name="sidebar.left" size={16} weight="medium" />
          </IconBtn>
          <ExtensionsButtons />
          <NavButtons />
        </div>
      </div>

      {/* The rail keeps out of the way: a pill centred on the sidebar's outer edge, called by the pointer at that edge (or by the keyboard). */}
      <div className="sb-body">
      {/* A small grip at the middle of the edge: where the rail comes from. */}
      <div className="rail-edge" data-testid="rail-edge" aria-hidden="true" />
      <Rail />
      <div className="sb-main" data-view={view}>
      {/* A tool opens straight on its own title: the address field belongs to your tabs. */}
      {showUrl && view === 'tabs' && <UrlPill />}
      <SiteInfo />

      {view !== 'tabs' ? <RailView view={view} /> : <>
      <div className="sb-scroll" data-testid="sb-scroll" data-return={away.current || undefined} onWheel={onWheel} ref={scroll}>
        <TreeEntry.Provider value={treeEntry}>
        <div className="space-pane" key={space.id} data-dir={slide.current.dir} data-by={slide.current.by}>
        <Favorites />
        <SpaceHeader space={space} />

        <PinnedSection space={space} peek={pinnedPeek} taught={pinnedTaught} />

        <div className="sb-head" data-flip="sb-head">
          <span className="sb-rule" aria-hidden="true" />
          {today.length > 0 && (
            <button className="sb-clear" data-testid="btn-clear-today" onClick={() => actions.clearToday?.()} title="Archive all unpinned tabs">
              Clear
            </button>
          )}
        </div>

        <button className="row new-tab" data-flip="new-tab" data-testid="btn-new-tab" data-active={onBlank || undefined} aria-current={onBlank ? 'page' : undefined} title="New Tab" onClick={openNewTab}>
          <SFSymbol name="plus" size={14} weight="medium" className="row-glyph" />
          <span className="row-title">New Tab</span>
          <kbd>{formatShortcut(shortcuts.commandBar, isMac)}</kbd>
        </button>

        <section className="sb-section" aria-label="Today" data-testid="today-list" role="tree">
          {today.map((id) => (
            <ItemRow key={id} id={id} list="today" depth={0} />
          ))}
          {today.length === 0 && !todayTaught && <p className="hint" data-flip="hint-today" data-testid="hint-today">New tabs appear here{tidiesAfter(archiveAfter)}</p>}
          <DropZone zone={{ type: 'end', list: 'today', spaceId: space.id }} className="list-end grow" testId="today-end" />
        </section>
        </div>
        </TreeEntry.Provider>
      </div>

      <UpdateBanner />
      <footer className="sb-footer">
        <DownloadStatus />
        <SpaceBar />
        <IconBtn label="Customize" testId="btn-settings" active={customizing || inSettings} onClick={() => (customizing ? setUi({ panel: null, panelArg: undefined }) : actions.customize())}>
          <SlidersHorizontal size={16} />
        </IconBtn>
        <NewSpaceButton />
      </footer>
      </>}
      </div>
      </div>
      <SidebarResizer />
      <TabPreview />
    </aside>
  );
}

function NavButtons() {
  const tab = useKite((st) => ops.activeTab(st.s));
  const nav = useKite((st) => (tab ? st.ui.nav[tab.id] : undefined));
  const toOpener = useKite((st) => (tab ? !!ops.openerToReturnTo(st.s, tab.id) : false));
  return (
    <>
      <IconBtn label="Back" testId="btn-back" disabled={!nav?.back && !toOpener} onClick={actions.back}>
        <SFSymbol name="arrow.left" size={16} weight="medium" />
      </IconBtn>
      <IconBtn label="Forward" testId="btn-forward" disabled={!nav?.forward} onClick={actions.forward}>
        <SFSymbol name="arrow.right" size={16} weight="medium" />
      </IconBtn>
      <IconBtn
        label="Reload"
        testId="btn-reload"
        disabled={!tab}
        onClick={(e) => {
          // One turn of the arrow: the click was heard.
          if (!reduceMotion()) e.currentTarget.firstElementChild?.animate([{ rotate: '0deg' }, { rotate: '360deg' }], { duration: 500 * motionScale(useKite.getState().s.settings), easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
          actions.reload();
        }}
      >
        <SFSymbol name="arrow.clockwise" size={16} weight="medium" />
      </IconBtn>
    </>
  );
}

function UrlPill() {
  // The start page has no address of its own: the pill reads like an empty address bar.
  const tab = useKite((st) => {
    const t = ops.activeTab(st.s);
    return t && !isNewTabUrl(t.url) ? t : null;
  });
  const boosted = useKite((st) => (tab ? boostsFor(st.s, tab.url).length > 0 : false));
  const { level } = useSecurity();
  const blocked = useKite((st) => (tab ? st.ui.blocked[tab.id] ?? 0 : 0));
  const zoom = useKite((st) => (tab ? st.ui.zoom[tab.id] ?? 100 : 100));
  // A secure page shows its address first and the way into its site controls at the end.
  // Anything less than secure keeps its warning up front.
  const warn = level === 'insecure' || level === 'broken';
  const siteButton = (
    <button
      type="button"
      className="url-sec"
      aria-label="About this site"
      title="About this site"
      data-level={level}
      data-side={warn ? 'start' : 'end'}
      data-testid="url-security"
      onClick={(e) => {
        e.stopPropagation();
        actions.siteInfo();
      }}
    >
      {warn ? <SecurityIcon level={level} /> : <Info size={14} className="url-lock" />}
    </button>
  );
  return (
    <div
      className="url-pill"
      role="group"
      aria-label="Address"
      data-testid="url-pill"
      onClick={actions.editUrl}
      onContextMenu={(e) => tab && openMenu(e, [{ label: 'Copy Link', onSelect: actions.copyUrl }])}
      title={tab?.url ?? 'Search or enter address'}
    >
      {tab && warn && siteButton}
      {/* The address is the one real button to edit it with; a click anywhere else on the pill does the same. */}
      <button type="button" className="url-text-btn">
        {!tab && <Search size={14} className="url-lock" />}
        <UrlText url={tab?.url ?? null} remembered={tab?.extension} />
      </button>
      {tab && blocked > 0 && (
        <button type="button" className="url-shield" aria-label={`${blocked} blocked on this page`} title={`${blocked} blocked on this page`} data-testid="url-blocked" onClick={(e) => { e.stopPropagation(); actions.siteInfo(); }}>
          <ShieldCheck size={12} />
          <span className="badge">{blocked > 99 ? '99+' : blocked}</span>
        </button>
      )}
      {tab && zoom !== 100 && (
        <button type="button" className="url-shield url-zoom" aria-label={`Zoomed to ${zoom}%. Back to actual size`} title="Zoomed · click for actual size" data-testid="url-zoom" onClick={(e) => { e.stopPropagation(); actions.zoomReset(); }}>
          <span className="badge">{zoom}%</span>
        </button>
      )}
      {boosted && (
        <button
          type="button"
          className="url-boost"
          aria-label="A Boost is changing this site"
          title="A Boost is changing this site"
          data-testid="url-boost"
          onClick={(e) => {
            e.stopPropagation();
            actions.boostEditor();
          }}
        >
          <Wand2 size={14} />
        </button>
      )}
      {tab && !warn && siteButton}
    </div>
  );
}

/** The site's domain reads first, as in Arc; the rest of the address trails off, quieter. */
function UrlText({ url, remembered }: { url: string | null; remembered?: TabItem['extension'] }) {
  const pages = useExtensionPages();
  if (!url) return <span className="url-text">Search or enter address</span>;
  // An extension's page reads as the extension, not its long id (the real address shows when editing).
  const ext = extensionPageOf(pages, url, remembered);
  if (ext) return <span className="url-text" data-testid="url-ext-name"><span className="url-host">{ext.name ?? 'Extension'}</span></span>;
  const full = displayUrl(url);
  const host = hostOf(url);
  const rest = host && full.startsWith(host) ? full.slice(host.length) : null;
  if (rest === null) return <span className="url-text">{full}</span>;
  return (
    <span className="url-text">
      <span className="url-host">{host}</span>
      {rest && <span className="url-path">{rest}</span>}
    </span>
  );
}

export function IconBtn({ label, onClick, children, testId, disabled, active, releaseFocus }: { label: string; onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; children: React.ReactNode; testId?: string; disabled?: boolean; active?: boolean; /** For a button no dialog returns focus to: a mouse click leaves no focus behind, so a later key press cannot light a keyboard ring on it. */ releaseFocus?: boolean }) {
  return (
    <button className="icon-btn" aria-label={label} title={label} data-testid={testId} disabled={disabled} data-active={active || undefined} onClick={(e) => {
        if (releaseFocus && e.detail > 0) e.currentTarget.blur();
        onClick?.(e);
      }}
    >
      {children}
    </button>
  );
}

const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 440;
/** How far an arrow key moves the sidebar's edge, in px. */
const SIDEBAR_STEP = 8;

/** Drag the sidebar's edge to resize it, or focus it and use the arrow keys. */
function SidebarResizer() {
  const side = useKite((st) => st.s.settings.sidebarSide);
  const width = useKite((st) => st.s.settings.sidebarWidth);
  const setWidth = (w: number) => act((d) => void (d.settings.sidebarWidth = Math.round(Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, w)))));
  return (
    <div
      className="sb-resizer"
      data-testid="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Sidebar width"
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      aria-valuenow={width}
      tabIndex={0}
      onKeyDown={(e) => {
        // Arrows move the edge the way it points; Enter puts it back, as a double-click does.
        const grow = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
        const shrink = side === 'left' ? 'ArrowLeft' : 'ArrowRight';
        if (e.key === grow) setWidth(width + SIDEBAR_STEP);
        else if (e.key === shrink) setWidth(width - SIDEBAR_STEP);
        else if (e.key === 'Enter') setWidth(defaultSettings().sidebarWidth);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        const startX = e.clientX;
        const startW = useKite.getState().s.settings.sidebarWidth;
        document.body.classList.add('resizing');
        const move = (ev: PointerEvent) => {
          const dx = (ev.clientX - startX) * (side === 'left' ? 1 : -1);
          setWidth(startW + dx);
        };
        const up = (ev: PointerEvent) => {
          document.body.classList.remove('resizing');
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          // A floating sidebar stays open while its edge is dragged (the pointer is over the page then, which
          // would otherwise close it). Let go well clear of it, and it closes as it would have.
          const box = document.querySelector('.sidebar')?.getBoundingClientRect();
          if (box && useKite.getState().ui.sidebarPeek && (ev.clientX < box.left - 24 || ev.clientX > box.right + 24)) setUi({ sidebarPeek: false });
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
      onDoubleClick={() => act((d) => void (d.settings.sidebarWidth = defaultSettings().sidebarWidth))}
    />
  );
}

export { setUi };
