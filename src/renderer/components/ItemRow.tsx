import { createContext, Fragment, memo, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Undo2, StickyNote, Columns2, Volume2, VolumeX, PictureInPicture2, MoreHorizontal } from 'lucide-react';
import { toggleMute } from '../pipRuntime';

const shallowEq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
import type { ID, Item, ListName } from '@shared/types';
import { displayTitle } from '@shared/ops';
import { act, setUi, useKite } from '../store';
import { closeItemCmd, selectItem, navigateTab, warmTab } from '../commands';
import { SiteIcon } from './SiteIcon';
import { openRowMenu } from '../itemMenus';
import { clickRow } from '../selection';
import * as ops from '@shared/ops';
import { hostOf } from '@shared/url';
import { useDragRow } from '../dnd';
import { useFold } from '../flip';
import { splitTitle } from './SplitView';
import { SFSymbol } from './SFSymbol';

/**
 * The one row Tab lands on when the open tab is not in the lists (a Favorite is open, or the
 * blank page): Sidebar names it, so the keyboard can always get into Pinned and Today.
 */
export const TreeEntry = createContext<ID | null>(null);

interface Props {
  id: ID;
  list: ListName;
  depth: number;
  /** The folder this row is in, and whether it's the folder's last row (for dropping after the folder). */
  parentId?: ID;
  last?: boolean;
}

/** How far a row is pushed in from the list's edge: one icon's width for every folder it is inside. Its fill starts there (Arc). */
const indent = (depth: number) => depth * 16;
/** Inline style that sets a row's place in the tree (its fill, icon and drop line all follow the margin). */
const treeStyle = (depth: number) => ({ marginLeft: indent(depth) || undefined, width: depth ? `calc(100% - ${indent(depth)}px)` : undefined, ['--indent' as string]: '10px', ['--child-indent' as string]: '26px' });

/** Arrow keys move between rows; Enter / Space act on the focused one. */
export function rowKeys(e: React.KeyboardEvent, activate: () => void, extra?: (key: string) => boolean) {
  if (e.target !== e.currentTarget) return; // typing in a rename box, or a button inside the row
  if (extra?.(e.key)) {
    e.preventDefault();
    return;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    activate();
    return;
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const rows = [...document.querySelectorAll<HTMLElement>('.sb-scroll [data-flip][role]')].filter((r) => r.offsetParent !== null && !r.closest('[data-leaving]'));
  const i = rows.indexOf(e.currentTarget as HTMLElement);
  const next = rows[i + (e.key === 'ArrowDown' ? 1 : -1)];
  next?.focus();
}

/** Attributes that tell a drag where this row sits in the tree. */
function treeAttrs(parentId?: ID, last?: boolean) {
  return { 'data-dnd-parent': parentId, 'data-dnd-last': last ? 'true' : undefined, 'data-dnd-indent': 10 };
}

export const ItemRow = memo(function ItemRow({ id, list, depth, parentId, last }: Props) {
  const item = useKite((st) => st.s.items[id]);
  const active = useKite((st) => st.s.activeBySpace[st.s.activeSpaceId] === id);
  const loading = useKite((st) => !!st.ui.loading[id]);
  // A tab whose page was unloaded to save memory (it reloads when opened).
  const asleep = useKite((st) => st.s.items[id]?.kind === 'tab' && !st.ui.loaded.includes(id) && st.s.activeBySpace[st.s.activeSpaceId] !== id);
  const renaming = useKite((st) => st.ui.renaming === id);
  const closeOnHover = useKite((st) => st.s.settings.showTabCloseOnHover);
  const sound = useKite((st) => {
    const it = st.s.items[id];
    const tabs = !it ? [] : it.kind === 'tab' ? [id] : it.kind === 'split' ? it.panes : [];
    const playingTab = tabs.find((t) => st.ui.playing[t]);
    return playingTab ? { tab: playingTab, muted: !!st.ui.muted[playingTab], pipped: st.ui.pipped.includes(playingTab) } : null;
  }, shallowEq);
  const drag = useDragRow(id, item?.kind === 'folder');
  // The icon that takes the loading ring's place pops in, once.
  const wasLoading = useRef(loading);
  const [arrived, setArrived] = useState(false);
  useLayoutEffect(() => {
    if (wasLoading.current !== loading) setArrived(!loading);
    wasLoading.current = loading;
  }, [loading]);
  // The preview card says what the system tooltip would, so only one of the two shows.
  const previews = useKite((st) => st.s.settings.tabPreviews);
  const entry = useContext(TreeEntry) === id;
  const node = useRef<HTMLElement | null>(null);
  // Ctrl+Tab and the like can pick a tab that is below the fold: the list follows. Instant, like every key.
  useEffect(() => {
    if (active && !document.body.classList.contains('dragging')) node.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const picked = useKite((st) => st.ui.selected.includes(id));
  const liveTitle = useKite((st) => {
    const it = st.s.items[id];
    return !it ? '' : it.kind === 'split' ? splitTitle(it, st.s.items) : displayTitle(it);
  });
  if (!item) return null;
  const title = liveTitle;

  if (item.kind === 'folder') return <FolderRow item={item} depth={depth} renaming={renaming} drag={drag} picked={picked} entry={entry} tree={treeAttrs(parentId, last)} />;

  const awayFromHome = item.kind === 'tab' && !!item.homeUrl && hostOf(item.homeUrl) !== '' && item.url !== item.homeUrl;
  const closable = (closeOnHover || active) && list !== 'favorites';
  // What always shows at the row's end; the title keeps clear of it (see .row-title).
  const fixedTail = (sound ? 1 : 0) + (awayFromHome ? 1 : 0);

  return (
    <div
      ref={(n) => {
        node.current = n;
        drag.setRef(n);
      }}
      {...drag.handlers}
      {...treeAttrs(parentId, last)}
      className="row"
      role="treeitem"
      tabIndex={active || entry ? 0 : -1}
      data-flip={id}
      aria-selected={active || picked}
      data-active={active || undefined}
      data-picked={picked || undefined}
      data-kind={item.kind}
      data-asleep={asleep || undefined}
      data-acts={closable || undefined}
      data-drop={drag.dropHint ?? undefined}
      data-arrived={arrived || undefined}
      onAnimationEnd={(e) => e.animationName === 'row-icon-pop' && setArrived(false)}
      data-testid={`row-${id}`}
      data-title={title}
      style={{ ...treeStyle(depth), ['--n' as string]: fixedTail || undefined }}
      onClick={(e) => clickRow(e, id, () => selectItem(id))}
      onPointerEnter={() => warmTab(id)}
      onKeyDown={(e) => rowKeys(e, () => selectItem(id))}
      onAuxClick={(e) => e.button === 1 && closeItemCmd(id)}
      onDoubleClick={(e) => item.kind !== 'split' && !(e.metaKey || e.ctrlKey || e.shiftKey) && setUi({ renaming: id })}
      onContextMenu={(e) => void openRowMenu(e, id, picked)}
      title={item.kind !== 'tab' ? title : previews ? undefined : [title, item.url, ...tabNotes(awayFromHome, asleep)].join('\n')}
    >
      {/* A page on its way: a ring with an arc going round it, where its icon will be. */}
      {item.kind === 'split' && !renaming ? (
        <SplitHalves panes={item.panes} />
      ) : (
        <>
          {loading ? (
            <span className="row-spinner" role="img" aria-label="Loading">
              <span className="row-pending" data-ambient />
            </span>
          ) : (
            <RowIcon item={item} />
          )}
          {renaming ? <RenameInput id={id} initial={title} /> : <span className="row-title">{title}</span>}
        </>
      )}
      <span className="row-tail">
      {sound && (
        <button
          className="row-btn row-sound"
          data-testid={`sound-${id}`}
          data-muted={sound.muted || undefined}
          title={sound.pipped ? 'Playing in a floating window — click to mute' : sound.muted ? 'Unmute' : 'Mute'}
          aria-label={sound.muted ? 'Unmute' : 'Mute'}
          onClick={(e) => {
            e.stopPropagation();
            toggleMute(sound.tab);
          }}
        >
          {sound.muted ? <VolumeX size={14} /> : sound.pipped ? <PictureInPicture2 size={14} /> : (
            // Bars that move while it sounds; the speaker takes their place once you point at the row, to say what a click does.
            <>
              <span className="row-eq" aria-hidden="true"><i data-ambient /><i data-ambient /><i data-ambient /></span>
              <Volume2 size={14} />
            </>
          )}
        </button>
      )}
      {awayFromHome && (
        <button
          className="row-btn row-home"
          title="Back to pinned page"
          aria-label="Back to pinned page"
          data-testid={`home-${id}`}
          onClick={(e) => {
            e.stopPropagation();
            if (item.kind === 'tab' && item.homeUrl) navigateTab(id, item.homeUrl);
          }}
        >
          <Undo2 size={14} />
        </button>
      )}
      {closable && (
        <button
          className="row-btn row-close"
          aria-label="Close"
          title="Close tab"
          data-testid={`close-${id}`}
          onClick={(e) => {
            e.stopPropagation();
            closeItemCmd(id);
          }}
        >
          <SFSymbol name="xmark" size={13} weight="bold" color="var(--arc-ink-close)" />
        </button>
      )}
      </span>
    </div>
  );
});

/** What is worth knowing about a tab beyond its name and address (the tooltip and the preview card say it). */
export function tabNotes(awayFromHome: boolean, asleep: boolean): string[] {
  return [...(awayFromHome ? ['This pinned tab has moved on from its page.'] : []), ...(asleep ? ['Asleep to save memory. Opens instantly when you click.'] : [])];
}

/** Arc's split row: each pane is a half of the row, its icon and its title, with a hairline between. */
function SplitHalves({ panes }: { panes: ID[] }) {
  const items = useKite((st) => st.s.items);
  return (
    <span className="split-halves">
      {panes.map((p, i) => {
        const t = items[p];
        if (t?.kind !== 'tab') return null;
        return (
          <Fragment key={p}>
            {i > 0 && <span className="split-rule" aria-hidden="true" />}
            <span className="split-half">
              <SiteIcon url={t.url} favicon={t.favicon} title={t.title} />
              <span className="row-title">{displayTitle(t)}</span>
            </span>
          </Fragment>
        );
      })}
    </span>
  );
}

function RowIcon({ item }: { item: Item }) {
  const items = useKite((st) => st.s.items);
  if (item.kind === 'tab') return <SiteIcon url={item.url} favicon={item.favicon} title={item.title} />;
  if (item.kind === 'note') return <StickyNote size={16} className="row-glyph" />;
  if (item.kind === 'split') {
    return (
      <span className="split-icons">
        <Columns2 size={16} className="row-glyph" />
        {item.panes.slice(0, 2).map((p) => {
          const t = items[p];
          return t?.kind === 'tab' ? <SiteIcon key={p} url={t.url} favicon={t.favicon} title={t.title} size={12} /> : null;
        })}
      </span>
    );
  }
  return null;
}

/** Arc's folder: a blue back panel and a lighter front, open or shut. Arc draws it itself (it is not an SF Symbol). */
function ArcFolder({ open }: { open: boolean }) {
  return (
    <svg className="arc-folder" width="22" height="16" viewBox="0 0 22 16" aria-hidden="true" data-open={open || undefined}>
      <path d="M1.2 3.4c0-.9.7-1.6 1.6-1.6h4.1l1.7 1.7h9.4c.9 0 1.6.7 1.6 1.6v8.3c0 .9-.7 1.6-1.6 1.6H2.8c-.9 0-1.6-.7-1.6-1.6z" fill="var(--arc-folder-back)" />
      {/* Both fronts are drawn: one tips over into the other as the folder's rows fold or unfold. */}
      <path className="arc-folder-open" d="M3.7 6.3c.2-.6.8-1 1.4-1H20c.8 0 1.3.8 1 1.5l-2.2 6.8c-.2.6-.8 1-1.4 1H2.2c-.7 0-1.2-.7-1-1.3z" fill="var(--arc-folder-front)" stroke="var(--arc-folder-edge)" strokeWidth="1" />
      <path className="arc-folder-shut" d="M1.2 6h19.6v7.4c0 .9-.7 1.6-1.6 1.6H2.8c-.9 0-1.6-.7-1.6-1.6z" fill="var(--arc-folder-front)" stroke="var(--arc-folder-edge)" strokeWidth="1" />
    </svg>
  );
}

function FolderRow({ item, depth, renaming, drag, picked, entry, tree }: { item: Extract<Item, { kind: 'folder' }>; depth: number; renaming: boolean; drag: ReturnType<typeof useDragRow>; picked: boolean; entry: boolean; tree: ReturnType<typeof treeAttrs> }) {
  // Arc: a closed folder still shows the open tab inside it, just under the folder.
  const peekId = useKite((st) => {
    if (!item.collapsed) return null;
    const a = st.s.activeBySpace[st.s.activeSpaceId];
    if (!a) return null;
    const find = (ids: ID[]): ID | null => {
      for (const c of ids) {
        const it = st.s.items[c];
        if (c === a || (it?.kind === 'split' && it.panes.includes(a))) return c;
        if (it?.kind === 'folder') {
          const f = find(it.children);
          if (f) return f;
        }
      }
      return null;
    };
    return find(item.children);
  });
  const holdsActive = peekId !== null;
  // A folder that closes keeps its rows drawn while they fold away, the mirror image of opening (see useFold).
  const { ref: body, drawn, folding } = useFold<HTMLDivElement>(!item.collapsed);
  const dropping = drag.dropHint === 'into' || drag.dropHint === 'into-start';
  const menu = (e: React.MouseEvent) => openRowMenu(e, item.id, picked);
  return (
    <div className="folder" data-testid={`folder-${item.id}`} data-collapsed={item.collapsed || undefined} data-drop-target={dropping || undefined}>
      <div
        ref={drag.setRef}
        {...drag.handlers}
        {...tree}
        data-dnd-collapsed={item.collapsed ? 'true' : 'false'}
        className="row folder-row"
        role="treeitem"
        tabIndex={entry ? 0 : -1}
        data-flip={item.id}
        aria-expanded={!item.collapsed}
        aria-selected={picked}
        data-picked={picked || undefined}
        data-holds-active={holdsActive || undefined}
        data-acts
        data-drop={drag.dropHint ?? undefined}
        data-testid={`row-${item.id}`}
        data-title={item.title}
        style={treeStyle(depth)}
        onClick={(e) => clickRow(e, item.id, () => act((d) => ops.toggleFolder(d, item.id)))}
        onKeyDown={(e) =>
          rowKeys(e, () => act((d) => ops.toggleFolder(d, item.id)), (key) => {
            if (key === 'ArrowRight' && item.collapsed) return act((d) => ops.toggleFolder(d, item.id)), true;
            if (key === 'ArrowLeft' && !item.collapsed) return act((d) => ops.toggleFolder(d, item.id)), true;
            return false;
          })
        }
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (!(e.metaKey || e.ctrlKey || e.shiftKey)) setUi({ renaming: item.id });
        }}
        onContextMenu={menu}
      >
        <ArcFolder open={!item.collapsed} />
        {renaming ? <RenameInput id={item.id} initial={item.title} /> : <span className="row-title">{item.title}</span>}
        {item.collapsed && item.children.length > 0 && <span className="row-count">{item.children.length}</span>}
        <span className="row-tail">
        <button
          className="row-btn folder-more"
          aria-label="Folder options"
          title="Folder options"
          data-testid={`folder-more-${item.id}`}
          onClick={(e) => {
            e.stopPropagation();
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            void openRowMenu({ clientX: r.left, clientY: r.bottom + 4 }, item.id, false);
          }}
        >
          <MoreHorizontal size={16} />
        </button>
        </span>
      </div>
      {peekId && (
        <div className="folder-children folder-peek" role="group" data-testid={`folder-peek-${item.id}`}>
          <ItemRow id={peekId} list="pinned" depth={depth + 1} parentId={item.id} last />
        </div>
      )}
      {drawn && (
        // Dropping anywhere in an open folder's contents puts the tab inside it.
        <div
          ref={body}
          className="folder-children"
          role="group"
          data-dnd-into={folding ? undefined : item.id}
          data-leaving={folding || undefined}
          aria-hidden={folding || undefined}
          {...(folding ? { inert: '' } : {})}
          data-testid={`folder-children-${item.id}`}
        >
          {item.children.length === 0 && (
            <div className="folder-empty" data-flip={`empty-${item.id}`} data-testid={`folder-empty-${item.id}`} style={{ paddingLeft: indent(depth + 1) + 37.5 }}>
              Drop tabs here
            </div>
          )}
          {item.children.map((c, i) => (
            <ItemRow key={c} id={c} list="pinned" depth={depth + 1} parentId={item.id} last={i === item.children.length - 1} />
          ))}
        </div>
      )}
    </div>
  );
}

function RenameInput({ id, initial }: { id: ID; initial: string }) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const done = (save: boolean) => {
    if (save) act((d) => ops.renameItem(d, id, v));
    setUi({ renaming: null });
  };
  return (
    <input
      ref={ref}
      className="rename"
      data-testid="rename-input"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') done(true);
        if (e.key === 'Escape') done(false);
      }}
      onBlur={() => done(true)}
    />
  );
}
