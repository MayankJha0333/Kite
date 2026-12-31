import { useEffect, useRef, useState } from 'react';
import { Archive, ChevronRight, MoreHorizontal, UserRoundCog } from 'lucide-react';
import type { ID, Space } from '@shared/types';
import { ARCHIVE_CHOICES } from '@shared/defaults';
import { createSpace, deleteSpace, updateSpace, moveSpace, setSpaceTheme } from '@shared/spaces';
import { THEME_PRESETS, presetOf, presetPatch } from '@shared/spaceTheme';
import { spaceToFolder } from '@shared/folders';
import { act, getS, setUi, toast, useKite, type ContextMenuItem } from '../store';
import { actions, resetSpaceTabsCmd, undoable, switchSpaceCmd } from '../commands';
import { togglePinnedSection } from '@shared/ops';
import { openMenu } from './ContextMenu';
import { DropZone } from '../dnd';
import { Sheet, Toggle, closePanel } from './Sheet';
import { contrast, themeVars } from '../theme';
import { useImageUrl } from '../images';
import { useSystemDark } from '../systemDark';
import { backdropById } from '@shared/backdrops';
import { isMac, now } from '../platform';
import { useGlider } from '../motion';
import { lastInputWasPointer } from '../flip';
import { SFSymbol } from './SFSymbol';

/** The icon a Space gets when nobody chose one. Arc draws its own planet there. */
const DEFAULT_SPACE_ICON = '✦';

/**
 * The Space's name, as the label over its list. Its menu ("…") and the fold for its pinned
 * tabs wait at the right end until the header is pointed at or focused.
 */
/** Arc's own Space icon: a planet with a ring. It is not an SF Symbol, so it is drawn here. */
function Planet() {
  return (
    <svg width="16" height="13" viewBox="0 0 16 13" aria-hidden="true" fill="currentColor">
      <ellipse cx="8" cy="6.5" rx="4.6" ry="4.3" />
      <ellipse cx="8" cy="6.8" rx="7.4" ry="2.3" transform="rotate(-18 8 6.8)" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

/** A Space's icon wherever it is drawn: the planet for the default, the emoji otherwise. */
export function SpaceIcon({ icon }: { icon: string }) {
  return icon === DEFAULT_SPACE_ICON ? <Planet /> : <>{icon}</>;
}

export function SpaceHeader({ space }: { space: Space }) {
  const renaming = useKite((st) => st.ui.renamingSpace === space.id);
  const folded = !!space.pinnedCollapsed;
  return (
    <div
      className="space-header"
      data-testid="space-header"
      data-renaming={renaming || undefined}
      role="button"
      tabIndex={-1} // the ⋯ button is the keyboard's way to the same menu
      aria-haspopup="menu"
      aria-label={`${space.name} Space options`}
      title="Double-click to rename · right-click for options"
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        openSpaceMenuBelow(e.currentTarget, space.id);
      }}
      onContextMenu={(e) => !renaming && openMenu(e, spaceMenu(space.id))}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button, input')) return;
        setUi({ menu: null, renamingSpace: space.id });
      }}
    >
      <span className="space-icon"><SpaceIcon icon={space.icon} /></span>
      {renaming ? <SpaceNameInput space={space} /> : <span className="space-name" data-testid="space-name">{space.name}</span>}
      {space.isolated && !renaming && <span className="space-badge" role="img" aria-label="Separate logins" title="This Space has its own logins and cookies" data-testid="space-isolated-badge"><UserRoundCog size={12} aria-hidden="true" /></span>}
      {!renaming && space.pinned.length > 0 && (
        <button
          className="sb-pin-toggle"
          data-testid="pinned-toggle"
          aria-expanded={!folded}
          aria-label={folded ? 'Expand Pinned Section' : 'Collapse Pinned Section'}
          title={folded ? 'Expand Pinned Section' : 'Collapse Pinned Section'}
          onClick={() => act((d) => togglePinnedSection(d, space.id))}
        >
          {folded && <span>{space.pinned.length} pinned</span>}
          <ChevronRight size={12} className="sb-chevron" />
        </button>
      )}
      {!renaming && (
        <button className="icon-btn small space-more" aria-label="Space menu" title="Space menu" data-testid="space-menu" onClick={(e) => openMenu(e, spaceMenu(space.id))}>
          <MoreHorizontal size={16} />
        </button>
      )}
    </div>
  );
}

/** Arc renames a Space right in its header: Enter keeps it, Esc puts it back. */
function SpaceNameInput({ space }: { space: Space }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const v = ref.current?.value ?? '';
    if (save && v.trim()) act((d) => updateSpace(d, space.id, { name: v }));
    setUi({ renamingSpace: null });
  };
  return (
    <input
      ref={ref}
      className="rename space-rename"
      data-testid="space-rename-input"
      aria-label="Space name"
      defaultValue={space.name}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}

function openSpaceMenuBelow(el: HTMLElement, id: ID) {
  const r = el.getBoundingClientRect();
  openMenu({ clientX: r.left + 4, clientY: r.bottom + 4 }, spaceMenu(id));
}

export function openSpaceEditor(id: ID) {
  setUi({ panel: 'space', panelArg: id });
}

/** The Space just made by + and not yet kept: leaving its editor any way but Done puts things back as they were. */
let fresh: { id: ID; name: string; icon: string; back: ID } | null = null;

export function newSpaceCmd() {
  const back = getS().activeSpaceId;
  const id = act((d) => createSpace(d, {}));
  const sp = getS().spaces.find((x) => x.id === id);
  fresh = sp ? { id, name: sp.name, icon: sp.icon, back } : null;
  openSpaceEditor(id);
  return id;
}

/** Done, Look…, naming it: the new Space stays. */
function keepFresh() {
  fresh = null;
}

/** Esc, the close button or a click outside the editor of a Space nobody touched: it goes, quietly, and the Space you were in comes back. */
function dropFreshIfUntouched(id: ID) {
  const f = fresh;
  fresh = null;
  if (!f || f.id !== id) return;
  const sp = getS().spaces.find((x) => x.id === id);
  if (!sp || getS().spaces.length <= 1) return;
  if (sp.name !== f.name || sp.icon !== f.icon || sp.favorites.length + sp.pinned.length + sp.today.length > 0) return;
  act((d) => void deleteSpace(d, id, now()));
  if (getS().spaces.some((x) => x.id === f.back)) switchSpaceCmd(f.back);
}

export function deleteSpaceCmd(id: ID) {
  const sp = getS().spaces.find((x) => x.id === id);
  if (!sp || getS().spaces.length <= 1) return;
  setUi({ panel: null });
  undoable(`Deleted Space “${sp.name}”`, (d) => void deleteSpace(d, id, now()));
}

/**
 * The Space's menu. What people reach for stays at the top level (rename, edit, a new
 * folder, fold the pinned tabs); the housekeeping lives one step away under "More".
 */
export function spaceMenu(id: ID): ContextMenuItem[] {
  const s = getS();
  const i = s.spaces.findIndex((x) => x.id === id);
  const sp = s.spaces[i];
  const others = s.spaces.filter((x) => x.id !== id);
  // One entry per Space this one could become a folder in: no third level of menus.
  const intoFolder: ContextMenuItem[] = others.length
    ? others.map((o) => ({
        label: `Turn into Folder in ${o.name}`,
        testId: `menu-space-to-folder-${o.id}`,
        onSelect: () => {
          undoable(`“${sp?.name}” is now a folder in ${o.name}`, (d) => void spaceToFolder(d, id, o.id, now()));
          switchSpaceCmd(getS().activeSpaceId);
        },
      }))
    : [{ label: 'Turn into Folder', testId: 'menu-space-to-folder', disabled: true }];
  const more: ContextMenuItem[] = [
    { label: 'Collapse All Folders', testId: 'menu-collapse-all', onSelect: actions.collapseFolders },
    { label: 'Expand All Folders', testId: 'menu-expand-all', onSelect: actions.expandFolders },
    { label: 'Reset All Tabs in This Space', testId: 'menu-reset-space', onSelect: () => { if (getS().activeSpaceId !== id) switchSpaceCmd(id); resetSpaceTabsCmd(); } },
    { separator: true, label: '' },
    { label: 'Move Left', disabled: i <= 0, testId: 'menu-space-left', onSelect: () => act((d) => moveSpace(d, id, i - 1)) },
    { label: 'Move Right', disabled: i >= s.spaces.length - 1, testId: 'menu-space-right', onSelect: () => act((d) => moveSpace(d, id, i + 1)) },
    ...intoFolder,
  ];
  return [
    { label: 'Rename Space', testId: 'menu-rename-space', onSelect: () => setUi({ renamingSpace: id, menu: null }) },
    { label: 'Edit Space…', testId: 'menu-edit-space', onSelect: () => openSpaceEditor(id) },
    { separator: true, label: '' },
    { label: 'New Folder', testId: 'menu-new-folder', onSelect: actions.newFolder },
    { label: sp?.pinnedCollapsed ? 'Expand Pinned Section' : 'Collapse Pinned Section', testId: 'menu-pinned-toggle', onSelect: () => act((d) => togglePinnedSection(d, id)) },
    { label: 'More', testId: 'menu-more', submenu: more },
    { separator: true, label: '' },
    { label: 'Delete Space', danger: true, disabled: s.spaces.length <= 1, testId: 'menu-delete-space', onSelect: () => deleteSpaceCmd(id) },
  ];
}

/** Space icons in the sidebar footer: click to switch, drop tabs on them to move. */
export function SpaceBar() {
  const spaces = useKite((st) => st.s.spaces);
  const activeId = useKite((st) => st.s.activeSpaceId);
  const bar = useRef<HTMLDivElement>(null);
  const [reordering, setReordering] = useState<ID | null>(null);
  const justDragged = useRef(false);
  // The chosen Space's mark slides from icon to icon.
  const mark = useGlider(bar, '[data-space-dot][data-active]', [activeId, spaces.map((x) => x.id).join()]);

  // Fade the edges while the icons overflow, so it is clear there are more to scroll to.
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const mark = () => el.toggleAttribute('data-overflow', el.scrollWidth > el.clientWidth + 1);
    mark();
    const ro = new ResizeObserver(mark);
    ro.observe(el);
    return () => ro.disconnect();
  }, [spaces.length]);

  // The Space you are in is always in view.
  useEffect(() => {
    bar.current?.querySelector<HTMLElement>('[data-space-dot][data-active]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [activeId, spaces.length]);

  // Arc: drag a Space's icon sideways to reorder Spaces.
  const startReorder = (e: React.PointerEvent, id: ID) => {
    if (e.button !== 0) return;
    const sx = e.clientX;
    let started = false;
    const move = (ev: PointerEvent) => {
      if (!started) {
        if (Math.abs(ev.clientX - sx) < 6) return;
        started = true;
        setReordering(id);
        document.body.classList.add('dragging');
      }
      const dots = [...(bar.current?.querySelectorAll<HTMLElement>('[data-space-dot]') ?? [])];
      const from = getS().spaces.findIndex((x) => x.id === id);
      let to = dots.findIndex((d) => {
        const r = d.getBoundingClientRect();
        return ev.clientX < r.left + r.width / 2;
      });
      if (to < 0) to = dots.length - 1;
      else if (to > from) to -= 1;
      if (to !== from) act((d) => moveSpace(d, id, to));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (started) {
        justDragged.current = true;
        setTimeout(() => (justDragged.current = false), 0);
        document.body.classList.remove('dragging');
        setReordering(null);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // A tablist is one Tab stop; the arrow keys move between its tabs, and the one you land on opens (as Arc's ⌘⌥← / → do).
  const moveBetween = (e: React.KeyboardEvent) => {
    if (!(e.target as HTMLElement).closest('[data-space-dot]')) return;
    const i = spaces.findIndex((x) => x.id === activeId);
    const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? spaces.length - 1 : -1;
    if (j < 0 || j >= spaces.length || j === i) return;
    e.preventDefault();
    switchSpaceCmd(spaces[j].id);
    const dot = () => bar.current?.querySelector<HTMLElement>('[data-space-dot][data-active]');
    requestAnimationFrame(() => dot()?.focus());
    // A start page the new Space opens on takes the keyboard a moment later; for that moment, the arrow keys keep it.
    const hold = (ev: FocusEvent) => bar.current && !bar.current.contains(ev.target as Node) && dot()?.focus();
    document.addEventListener('focusin', hold, true);
    setTimeout(() => document.removeEventListener('focusin', hold, true), 400);
  };

  return (
    <div className="space-bar" role="tablist" aria-label="Spaces" data-testid="space-bar" data-single={spaces.length === 1 || undefined} ref={bar} onKeyDown={moveBetween} data-by={lastInputWasPointer() ? 'pointer' : 'key'}>
      <div className="glider" ref={mark as React.RefObject<HTMLDivElement>} aria-hidden="true" />
      {spaces.map((sp) => (
        <DropZone key={sp.id} zone={{ type: 'space', spaceId: sp.id }} className="space-dot-wrap">
          <button
            role="tab"
            aria-selected={sp.id === activeId}
            aria-label={sp.name}
            tabIndex={sp.id === activeId ? 0 : -1}
            className="space-dot"
            data-space-dot
            data-active={sp.id === activeId || undefined}
            data-reordering={reordering === sp.id || undefined}
            data-testid={`space-${sp.id}`}
            data-name={sp.name}
            title={sp.id === activeId ? `${sp.name} (this Space)` : `Switch to ${sp.name}`}
            onPointerDown={(e) => startReorder(e, sp.id)}
            onClick={() => !justDragged.current && switchSpaceCmd(sp.id)}
            onDoubleClick={() => openSpaceEditor(sp.id)}
            onContextMenu={(e) => openMenu(e, spaceMenu(sp.id))}
          >
            <SpaceIcon icon={sp.icon} />
          </button>
        </DropZone>
      ))}
    </div>
  );
}

/** Sits at the end of the footer, outside the scrolling Space icons, so it never scrolls away. */
export function NewSpaceButton() {
  return (
    <button className="space-dot" aria-label="New Space" title="New Space" data-testid="btn-new-space" onClick={newSpaceCmd}>
      <SFSymbol name="plus" size={19} weight="semibold" />
    </button>
  );
}

/** Two-finger horizontal swipe on the sidebar switches Spaces. */
export function useSpaceSwipe() {
  const acc = useRef(0);
  const cool = useRef(0);
  return (e: React.WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    const t = Date.now();
    if (t < cool.current) return;
    acc.current += e.deltaX;
    if (Math.abs(acc.current) > 90) {
      (acc.current > 0 ? actions.nextSpace : actions.prevSpace)();
      acc.current = 0;
      cool.current = t + 450;
    }
  };
}

export const EMOJIS = ['🪁', '🏠', '💼', '🎨', '📚', '🧪', '🎧', '🌿', '🔥', '⭐', '🚀', '🧭', '🍳', '🎮', '💡', '🛠️', '📈', '✈️', '🧘', '🐙', '🌙', '☕', '🎬', '🗂️'];

/** The first looks, offered in the Space editor as one set of colour orbs. Every look, and the colour field, are in Look. */
const QUICK_LOOKS = THEME_PRESETS.slice(0, 8);

/** The contour field behind the editor's preview (DESIGN.md's signature): still lines in the Space's ink. */
function Contours() {
  return (
    <svg className="space-stage-contours" viewBox="0 0 720 236" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      {[56, 96, 136, 176, 216, 256].map((ry, i) => (
        <ellipse key={ry} cx="360" cy="244" rx={130 + i * 80} ry={ry} />
      ))}
    </svg>
  );
}

/**
 * Edit Space. A stage across the top shows the Space as it will look (its colours or picture,
 * its accent, its name and icon) on a small window over the contour field; below are the name,
 * the icon, the colour, and the Space's two settings as cards. Every change applies at once:
 * Done (or Return in the name, or ⌘↵) only closes.
 */
export function SpaceEditor({ id }: { id: ID }) {
  const live = useKite((st) => st.s.spaces.find((x) => x.id === id));
  // A Space deleted from here (Delete Space, or closing an untouched new one) stays drawn while the sheet fades out.
  const last = useRef(live);
  if (live) last.current = live;
  const space = live ?? last.current;
  const count = useKite((st) => st.s.spaces.length);
  const settings = useKite((st) => st.s.settings);
  const activeTheme = useKite((st) => st.s.spaces.find((x) => x.id === st.s.activeSpaceId)?.theme);
  const systemDark = useSystemDark();
  const photoUrl = useImageUrl(space?.theme.photo?.id);
  // ⌘↵ (Ctrl+↵) finishes from anywhere in the sheet, as Return does in the name.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(isMac ? e.metaKey : e.ctrlKey)) return;
      e.preventDefault();
      keepFresh();
      closePanel();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  if (!space) return null;
  // The Look is edited in Customize, which always edits the active Space: make this one active first.
  const openLook = () => {
    keepFresh();
    if (getS().activeSpaceId !== id) switchSpaceCmd(id);
    setUi({ panel: 'customize', panelArg: undefined });
  };
  const t = space.theme;
  // Painted by the same function as the window, so the stage shows what the Space will look like.
  const look = themeVars(t, settings, systemDark, { photoUrl });
  const backdrop = t.backdrop || t.photo ? `linear-gradient(${look['--wash']}, ${look['--wash']}), ${look['--backdrop']}` : look['--backdrop'];
  // The sheet wears this Space's accent (Done, the switch, the focus ring) when it reads on the sheet as
  // it is drawn now: the window around it may be painted by another Space, light where this one is dark.
  const here = activeTheme ? themeVars(activeTheme, settings, systemDark) : look;
  const ownAccent = contrast(look['--accent'], here['--surface-3']) >= 3;
  const sheetStyle = {
    '--hero-ink': look['--ink'],
    ...(ownAccent ? { '--accent': look['--accent'], '--accent-ink': look['--accent-ink'], '--accent-soft': look['--accent-soft'] } : {}),
  } as React.CSSProperties;
  const preset = presetOf(t);
  const chosen = Math.max(0, QUICK_LOOKS.findIndex((p) => p.id === preset));
  const lookName = THEME_PRESETS.find((p) => p.id === preset)?.name ?? (t.photo ? 'Your picture' : t.backdrop ? backdropById(t.backdrop)?.name ?? 'Picture' : 'Your own');
  // As in Look: Calm Air keeps the light or dark you set; the others bring their own.
  const pickLook = (pid: string) => act((d) => setSpaceTheme(d, id, pid === 'quiet' ? { ...presetPatch(pid), mode: t.mode } : presetPatch(pid)));
  // One tab stop for the orbs; the arrow keys move the choice, as in a native radio group.
  const roveLooks = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = (i + by + QUICK_LOOKS.length) % QUICK_LOOKS.length;
    pickLook(QUICK_LOOKS[next].id);
    (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };
  const hero = (
    <div className="space-stage space-preview" data-tone={t.backdrop ? backdropById(t.backdrop)?.tone : undefined} style={{ background: backdrop, color: look['--ink'], ['--stage-accent' as string]: look['--accent'] }}>
      <Contours />
      <div className="space-window" aria-hidden="true">
        <div className="space-window-side">
          {isMac && (
            <span className="space-window-lights">
              <i />
              <i />
              <i />
            </span>
          )}
          <span className="space-window-title">
            <span className="space-preview-icon">
              <SpaceIcon icon={space.icon} />
            </span>
            <span className="space-preview-name">{space.name}</span>
          </span>
          <span className="space-window-tab" data-on>
            <i />
            <b />
          </span>
          <span className="space-window-tab">
            <i />
            <b />
          </span>
          <span className="space-window-tab">
            <i />
            <b />
          </span>
        </div>
        <div className="space-window-page">
          <b />
          <i />
          <i />
          <em />
        </div>
      </div>
    </div>
  );
  return (
    <Sheet
      title="Edit Space"
      testId="space-editor"
      size="large"
      hero={hero}
      style={sheetStyle}
      onClose={() => {
        setUi({ panel: null });
        dropFreshIfUntouched(id);
      }}
      footer={
        <>
          {count > 1 && (
            <button className="btn danger ghost" data-testid="btn-delete-space" onClick={() => deleteSpaceCmd(id)}>
              Delete Space
            </button>
          )}
          <span className="spacer" />
          <button className="btn primary space-done" data-testid="space-done" onClick={() => (keepFresh(), closePanel())}>
            Done
            <kbd className="kbd" aria-hidden="true">{isMac ? '⌘↵' : 'Ctrl ↵'}</kbd>
          </button>
        </>
      }
    >
      <div className="space-id">
        <span className="space-medallion" style={{ background: backdrop, color: look['--ink'] }} aria-hidden="true">
          <SpaceIcon icon={space.icon} />
        </span>
        <label className="space-id-name">
          <span className="field-label">Name</span>
          <input
            className="input space-name"
            data-testid="space-name-input"
            defaultValue={space.name}
            autoFocus
            onChange={(e) => act((d) => updateSpace(d, id, { name: e.target.value }))}
            onKeyDown={(e) => e.key === 'Enter' && (keepFresh(), closePanel())}
          />
        </label>
      </div>

      <div className="space-pickers">
        <section className="space-pick" aria-label="Icon">
          <div className="space-pick-head">
            <h3 className="section-label">Icon</h3>
            <span className="space-pick-value">Pick one or type any emoji</span>
          </div>
          <div className="emoji-grid">
            {EMOJIS.map((e) => (
              <button key={e} type="button" className="emoji" aria-label={e} aria-pressed={space.icon === e} data-on={space.icon === e || undefined} onClick={(ev) => { ev.preventDefault(); act((d) => updateSpace(d, id, { icon: e })); }}>
                {e}
              </button>
            ))}
            <input
              className="input emoji-input"
              placeholder="+"
              aria-label="Type any emoji"
              data-testid="space-icon-input"
              onChange={(e) => {
                // One character as a person sees it: a family or a flag is several code points but one icon.
                const g = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(e.target.value)][0]?.segment;
                if (!g) return;
                e.target.value = g;
                act((d) => updateSpace(d, id, { icon: g }));
              }}
            />
          </div>
        </section>

        <section className="space-pick" aria-label="Color">
          <div className="space-pick-head">
            <h3 className="section-label">Color</h3>
            <span className="space-pick-value" data-testid="space-look-name">{lookName}</span>
          </div>
          <div className="space-orbs" role="radiogroup" aria-label="Colors">
            {QUICK_LOOKS.map((p, i) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                className="space-orb"
                aria-checked={preset === p.id}
                aria-label={p.name}
                title={p.name}
                tabIndex={i === chosen ? 0 : -1}
                data-on={preset === p.id || undefined}
                data-testid={`space-orb-${p.id}`}
                style={p.gradient ? { backgroundImage: `linear-gradient(${p.gradient.angle}deg, ${p.gradient.colors.join(', ')})` } : { backgroundColor: p.base }}
                onKeyDown={(e) => roveLooks(e, i)}
                onClick={(e) => {
                  e.preventDefault();
                  pickLook(p.id);
                }}
              />
            ))}
          </div>
          <button type="button" className="space-more" data-testid="space-look" onClick={openLook}>
            Picture, intensity and grain…
          </button>
        </section>
      </div>

      <div className="space-cards">
        <div className="space-card">
          <span className="space-card-plate">
            <UserRoundCog size={15} aria-hidden="true" />
          </span>
          <span className="space-card-text">
            <b>Separate logins</b>
            <span>Own cookies and sign-ins, so you can use a second account on the same sites.</span>
          </span>
          <Toggle
            checked={!!space.isolated}
            testId="space-isolated"
            label="Separate logins for this Space"
            onChange={(isolated) => {
              act((d) => updateSpace(d, id, { isolated }));
              toast(isolated ? `“${space.name}” now has its own logins and cookies. Its tabs reloaded.` : `“${space.name}” shares logins with your other Spaces again. Its tabs reloaded.`);
            }}
          />
        </div>
        <label className="space-card">
          <span className="space-card-plate">
            <Archive size={15} aria-hidden="true" />
          </span>
          <span className="space-card-text">
            <b>Archive unused tabs</b>
            <span>Overrides Settings for this Space</span>
            <select
              className="input space-card-select"
              data-testid="space-archive"
              value={space.archiveAfterMs === undefined ? 'global' : String(space.archiveAfterMs)}
              onChange={(e) => act((d) => updateSpace(d, id, { archiveAfterMs: e.target.value === 'global' ? undefined : e.target.value === 'null' ? null : Number(e.target.value) }))}
            >
              <option value="global">Same as Settings</option>
              {ARCHIVE_CHOICES.map((c) => (
                <option key={c.label} value={String(c.ms)}>
                  {c.label}
                </option>
              ))}
            </select>
          </span>
        </label>
      </div>
    </Sheet>
  );
}
