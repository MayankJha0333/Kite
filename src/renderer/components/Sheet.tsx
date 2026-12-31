import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Archive, Download, History, Puzzle, Search, X } from 'lucide-react';
import { setUi, useKite, type Panel } from '../store';
import { reduceMotion } from '../flip';
import { useGlider } from '../motion';
import { useListMotion } from './useListMotion';
import { motionScale } from '../theme';
import { playSound } from '../sound';

// The sheet (Archive, History, Boosts, the Space editor…) and the shared controls that
// have behavior of their own: search field, segmented control, switch, slider.

/** Esc closes the panel, except while a shortcut is being recorded. */
function useEscToClose(close: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('[data-recording="true"]')) {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);
}

/** How long a panel's exit takes: the stylesheet's --t-exit (a 120ms fade when motion is reduced). */
export function exitMs(): number {
  const { s } = useKite.getState();
  const reduce = s.settings.reduceMotion || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  // Reduced: a plain fade, as long as motion.css's 120ms transition.
  return reduce ? 120 : Math.round(140 * motionScale(s.settings));
}

/**
 * Keeps a small surface drawn while it plays its exit. `on` is whether it should be shown;
 * returns whether to draw it, and whether it is leaving (set `data-leaving` then).
 */
export function useExit(on: boolean): [drawn: boolean, leaving: boolean] {
  const [drawn, setDrawn] = useState(on);
  useEffect(() => {
    if (on) return setDrawn(true);
    const t = window.setTimeout(() => setDrawn(false), exitMs() + 60);
    return () => window.clearTimeout(t);
  }, [on]);
  return [on || drawn, !on];
}

/** The Library: History, Downloads, Archive and Extensions, four pages behind one row of tabs. */
export const LIBRARY: NonNullable<Panel>[] = ['history', 'downloads', 'archive', 'extensions'];
export const isLibrary = (p: Panel | undefined): boolean => !!p && LIBRARY.includes(p);

/** Settings, Shortcuts and the Library are pages in the page area; every other panel is a sheet. */
export const isSheet = (p: Panel): boolean => !!p && p !== 'settings' && p !== 'shortcuts' && !isLibrary(p);

/** Sheets docked at the side of the window: they have no dim. */
export const DOCKED: Panel[] = ['customize'];

/** Sheets that open from a Settings row and sit over it (see `ui.under`). */
export const OVER_SETTINGS: Panel[] = ['routing', 'boosts', 'boost'];

/**
 * What Panels tells a sheet it draws: whether this one is leaving (kept drawn for its exit after
 * the panel left the state), and whether it is one half of a hand-over to another sheet, so the
 * window's dim is held by the new sheet while the old one fades alone.
 */
export const PanelSlot = createContext<null | { ghost: boolean; handover: boolean }>(null);

/**
 * Leave the open panel with its exit, and say where to go: nowhere (the page behind), or another
 * panel. A sheet's exit is drawn by Panels whichever way it leaves, so this is the only thing
 * "Done", an action inside a sheet, "open that one instead" and a jump to Settings need. A sheet
 * opened from a Settings row goes back to Settings when it was not told otherwise.
 */
export function closePanel(next?: { panel: Panel; panelArg?: string }) {
  const { panel, panelArg, under } = useKite.getState().ui;
  if (!panel) return;
  const to = next ?? (under !== undefined && OVER_SETTINGS.includes(panel) ? { panel: 'settings' as Panel, panelArg: under } : undefined);
  // Settings and Shortcuts (pages) leave through ui.leaving; a sheet's exit belongs to Panels.
  const ms = !to && !isSheet(panel) ? exitMs() : 0;
  setUi({ panel: to?.panel ?? null, panelArg: to?.panelArg, under: to && OVER_SETTINGS.includes(to.panel) ? under : undefined, leaving: ms ? { panel, panelArg } : null });
  if (ms) window.setTimeout(() => setUi((u) => (u.leaving && u.leaving.panel === panel && u.leaving.panelArg === panelArg ? { leaving: null } : {})), ms);
}

/**
 * How a sheet is told to leave. Inside Panels, closing is only a change of panel (Panels draws
 * the exit, so Esc, the close button, the scrim, Done and every hand-over look the same). A
 * sheet Panels does not draw (the sign-in sheet) plays its exit here, then tells its owner.
 */
function useSheetLeave(onClose?: () => void): [boolean, () => void] {
  const slot = useContext(PanelSlot);
  const [leavingLocal, setLeavingLocal] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const leave = useCallback(() => {
    if (slot) return slot.ghost ? undefined : (onClose ?? closePanel)();
    if (!onClose) return closePanel();
    if (leavingLocal || timer.current) return;
    const ms = exitMs();
    if (!ms) return onClose();
    setLeavingLocal(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      onClose();
    }, ms);
  }, [slot, onClose, leavingLocal]);
  return [slot ? slot.ghost : leavingLocal, leave];
}

/**
 * A full page inside the page area (Settings): the sidebar stays usable beside it,
 * picking any tab goes back to it, and Esc or the close button returns to your page.
 */
export function Page({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  // Settings leaves through ui.leaving (closePanel): drawn a little longer, fading.
  const leaving = useKite((st) => st.ui.panel === null && st.ui.leaving !== null);
  const ref = useRef<HTMLElement>(null);
  useSheetFocus(ref, false);
  // A sheet opened from a Settings row sits on top: its Esc is the one that counts.
  useEscToClose(
    useCallback(() => {
      const { panel } = useKite.getState().ui;
      if (panel === 'settings' || panel === 'shortcuts') closePanel();
    }, []),
  );
  return (
    <section ref={ref} tabIndex={-1} className="kite-page" role="region" aria-label={title} data-testid={testId} data-leaving={leaving || undefined}>
      <button className="icon-btn page-close" aria-label={`Close ${title}`} title={`Close ${title} (esc)`} data-testid="sheet-close" onClick={() => closePanel()}>
        <X size={16} />
      </button>
      {children}
    </section>
  );
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Keeps keyboard focus where a sheet needs it. On opening, focus moves into the sheet
 * (unless something inside asked for it already); on closing it goes back to whatever
 * had it before. A modal sheet also keeps Tab from walking out into the window behind.
 */
function useSheetFocus(ref: React.RefObject<HTMLElement>, modal: boolean) {
  // Noted while rendering: by the time effects run, a field inside may already have taken focus.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useLayoutEffect(() => {
    const sheet = ref.current;
    if (!sheet) return;
    if (!sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
    return () => {
      // Only when focus would otherwise be lost: if it has moved on by itself, leave it.
      const lost = !document.activeElement || document.activeElement === document.body || sheet.contains(document.activeElement);
      if (lost && before && before !== document.body && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [ref, before]);
  useEffect(() => {
    const sheet = ref.current;
    if (!sheet || !modal) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const stops = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!stops.length) return e.preventDefault();
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = document.activeElement;
      if (e.shiftKey ? at === first || at === sheet : at === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    sheet.addEventListener('keydown', key);
    return () => sheet.removeEventListener('keydown', key);
  }, [ref, modal]);
}

const SheetCloseContext = createContext<() => void>(() => {});

const LIBRARY_TABS: { id: NonNullable<Panel>; label: string; icon: React.ReactNode }[] = [
  { id: 'history', label: 'History', icon: <History size={16} /> },
  { id: 'downloads', label: 'Downloads', icon: <Download size={16} /> },
  { id: 'archive', label: 'Archive', icon: <Archive size={16} /> },
  { id: 'extensions', label: 'Extensions', icon: <Puzzle size={16} /> },
];

/**
 * Which way the last change of tab went along a row of tabs: 1 to a later one, -1 to an earlier
 * one, 0 while the tab the surface opened on is still showing.
 */
export function useTabTravel(index: number): number {
  const last = useRef({ index, dir: 0 });
  if (last.current.index !== index) last.current = { index, dir: index > last.current.index ? 1 : -1 };
  return last.current.dir;
}

/** For each LibraryPane: the side it comes in from (see useTabTravel). */
const TravelContext = createContext(0);

/**
 * The Library page, in the page area like Settings: the sidebar stays usable beside it, a row
 * of tabs moves between History, Downloads, Archive and Extensions without the page leaving,
 * and Esc or the close button returns to your page. Stage draws it; each of the four fills it
 * with a LibraryPane.
 */
export function LibraryPage({ panel, leaving, children }: { panel: NonNullable<Panel>; leaving: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  useSheetFocus(ref, false);
  const close = useCallback(() => {
    if (isLibrary(useKite.getState().ui.panel)) closePanel();
  }, []);
  useEscToClose(close);
  const dir = useTabTravel(LIBRARY_TABS.findIndex((t) => t.id === panel));
  const fontScale = useKite((st) => st.s.settings.fontScale);
  const glider = useGlider(strip, '[aria-selected="true"]', [panel, fontScale]);
  const name = LIBRARY_TABS.find((t) => t.id === panel)?.label ?? 'Library';
  const go = (id: NonNullable<Panel>) => setUi({ panel: id, panelArg: undefined });
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = LIBRARY_TABS[(i + by + LIBRARY_TABS.length) % LIBRARY_TABS.length];
    go(next.id);
    requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>(`[data-testid="library-${next.id}"]`)?.focus());
  };
  return (
    <SheetCloseContext.Provider value={close}>
      <section ref={ref} tabIndex={-1} className="kite-page lib-page" role="region" aria-label={name} data-testid="library" data-panel={panel} data-leaving={leaving || undefined}>
        <button className="icon-btn page-close" aria-label={`Close ${name}`} title={`Close ${name} (esc)`} data-testid="sheet-close" onClick={close}>
          <X size={16} />
        </button>
        <div className="lib">
          <header className="settings-bar lib-bar">
            <div className="settings-tabs" role="tablist" aria-label="Library" ref={strip}>
              <div className="glider" ref={glider as React.RefObject<HTMLDivElement>} aria-hidden="true" />
              {LIBRARY_TABS.map((t, i) => (
                <button key={t.id} role="tab" id={`library-tab-${t.id}`} aria-selected={panel === t.id} aria-controls="library-panel" tabIndex={panel === t.id ? 0 : -1} className="settings-tab" data-on={panel === t.id || undefined} data-testid={`library-${t.id}`} onClick={() => go(t.id)} onKeyDown={(e) => onKey(e, i)}>
                  <span className="settings-tab-icon" aria-hidden="true">{t.icon}</span>
                  <span className="settings-tab-label">{t.label}</span>
                </button>
              ))}
            </div>
          </header>
          <TravelContext.Provider value={dir}>{children}</TravelContext.Provider>
        </div>
      </section>
    </SheetCloseContext.Provider>
  );
}

/**
 * One page of the Library: a large title with one line under it, what acts on the whole page at
 * the right of the title, tools that stay in view (search), the list in one centered column, and
 * a footer for the count and the one destructive action.
 */
export function LibraryPane({ title, subtitle, actions, stats, tools, children, footer, testId, listKey }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode; /** A few numbers under the title: what is in here, at a glance. */ stats?: { label: string; value: string }[]; tools?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; testId?: string; /** Changes when the list is another list (a search, a filter), so nothing in it moves. */ listKey?: string }) {
  const panel = useKite((st) => st.ui.panel ?? st.ui.leaving?.panel ?? null);
  const dir = useContext(TravelContext);
  const pane = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useListMotion(body, listKey);
  useRiseOnOpen(pane, dir === 0);
  return (
    <div className="lib-pane" ref={pane} data-dir={dir || undefined} id="library-panel" role="tabpanel" aria-labelledby={panel ? `library-tab-${panel}` : undefined} data-testid={testId}>
      <div className="lib-main">
        <div className="lib-col">
          <header className="lib-head">
            <div className="lib-head-text">
              <h1 className="lib-title">{title}</h1>
              {subtitle && <p className="lib-sub">{subtitle}</p>}
            </div>
            {actions && <div className="lib-actions">{actions}</div>}
          </header>
          {!!stats?.length && (
            <dl className="lib-stats" data-testid="library-stats">
              {stats.map((x) => (
                <div key={x.label} className="lib-stat">
                  <dt>{x.label}</dt>
                  {/* Keyed by what it says, so a count that changes fades in. */}
                  <dd key={x.value}>{x.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {tools && <div className="lib-tools">{tools}</div>}
          <div className="lib-body" ref={body}>{children}</div>
        </div>
      </div>
      {footer && (
        <footer className="lib-foot">
          <div className="sheet-foot lib-foot-in">{footer}</div>
        </footer>
      )}
    </div>
  );
}

/** What rises in turn as a Library page opens, in the order it is read. */
const RISES = '.lib-head, .lib-stat, .lib-tools, .list-head, .section-label, .list-row, .ext-card, .empty';

/**
 * The Library opening: its heading, numbers and rows rise in turn, once. A Web Animation on what
 * is there at that moment, so nothing that arrives later (a search, a download) plays it again.
 */
function useRiseOnOpen(pane: React.RefObject<HTMLDivElement | null>, opening: boolean) {
  const [play] = useState(opening);
  useLayoutEffect(() => {
    const root = pane.current;
    if (!root || !play || reduceMotion()) return;
    const k = motionScale(useKite.getState().s.settings);
    const timing = (i: number): KeyframeAnimationOptions => ({ duration: 240 * k, delay: Math.min(i, 8) * 32 * k, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' });
    const all = [...root.querySelectorAll<HTMLElement>(RISES)].map((el, i) => el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], timing(i)));
    // The cards the rows lie on fade with them rather than standing empty.
    for (const el of root.querySelectorAll<HTMLElement>('.list-group')) all.push(el.animate([{ opacity: 0 }, { opacity: 1 }], timing(2)));
    return () => all.forEach((a) => a.cancel());
  }, [pane, play]);
}

/** The sheet's own close, with its exit animation: for a button inside it that finishes the sheet. */
export function useSheetClose() {
  return useContext(SheetCloseContext);
}

/**
 * The one sheet. Its top edge is always in the same place, it comes in three widths, its
 * body scrolls by itself, and its footer is right-aligned with the primary button last.
 * Esc or a click outside closes it.
 */
export function Sheet({ title, subtitle, children, onClose, testId, size, wide, footer, dock, hero, style }: { title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode; onClose?: () => void; testId?: string; /** 440, 560 (the default) or 720 wide. */ size?: 'small' | 'medium' | 'large'; /** The old way to ask for the large size. */ wide?: boolean; footer?: React.ReactNode; /** Sits at the side without dimming the window, so the page stays usable behind it. */ dock?: boolean; /** A picture across the top (the Space editor's preview). The title and close button sit over it, in its `--hero-ink`. */ hero?: React.ReactNode; /** Custom properties for everything in the sheet (a Space's own accent, `--hero-ink`). */ style?: React.CSSProperties }) {
  const slot = useContext(PanelSlot);
  const [leaving, close] = useSheetLeave(onClose);
  useEscToClose(close);
  const ref = useRef<HTMLElement>(null);
  useSheetFocus(ref, !dock);
  const titleId = useId();
  const body = useRef<HTMLDivElement>(null);
  useListMotion(body);
  const width = size ?? (wide ? 'large' : 'medium');
  return (
    <SheetCloseContext.Provider value={close}>
      <div className="sheet-scrim" data-dock={dock || undefined} data-leaving={leaving || undefined} data-handover={slot?.handover || undefined} onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <section ref={ref} className="sheet" data-size={width === 'medium' ? undefined : width} data-hero={hero ? '' : undefined} style={style} role="dialog" aria-modal={dock ? undefined : 'true'} aria-labelledby={titleId} tabIndex={-1} data-testid={testId}>
          {hero}
          <header className="sheet-head">
            <div>
              <h2 className="sheet-title" id={titleId}>{title}</h2>
              {subtitle && <p className="sheet-sub">{subtitle}</p>}
            </div>
            <button className="icon-btn" aria-label="Close" title="Close (esc)" data-testid="sheet-close" onClick={close}>
              <X size={16} />
            </button>
          </header>
          <div className="sheet-body" ref={body}>{children}</div>
          {footer && <footer className="sheet-foot">{footer}</footer>}
        </section>
      </div>
    </SheetCloseContext.Provider>
  );
}

export function Field({ label, hint, children, inline }: { label: string; hint?: React.ReactNode; children: React.ReactNode; inline?: boolean }) {
  return (
    <label className="field" data-inline={inline || undefined}>
      <span className="field-label">
        {label}
        {hint && <span className="field-hint">{hint}</span>}
      </span>
      <span className="field-control">{children}</span>
    </label>
  );
}

/** The one search field: a magnifier, the input, and a clear button while there is text. */
export function SearchField({ value, onChange, placeholder, label, testId, autoFocus }: { value: string; onChange: (v: string) => void; placeholder: string; /** Read out by screen readers; the placeholder when left out. */ label?: string; testId?: string; autoFocus?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <label className="search-field">
      <Search size={14} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        value={value}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Esc empties the field first; only an empty field lets it close the sheet.
          if (e.key === 'Escape' && value) {
            e.stopPropagation();
            e.preventDefault();
            onChange('');
          }
        }}
      />
      {value && (
        <button type="button" className="icon-btn small" aria-label="Clear search" onClick={() => { onChange(''); input.current?.focus(); }}>
          <X size={14} />
        </button>
      )}
    </label>
  );
}

/**
 * The pill of a track that sizes to its labels (an equal-width track slides its own, in
 * controls.css). Placed by offsets, which a sheet still scaling into place does not distort.
 */
function usePill(group: React.RefObject<HTMLDivElement | null>, value: string, count: number) {
  const pill = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = group.current;
    const el = pill.current;
    if (!root || !el) return;
    const place = () => {
      const on = root.querySelector<HTMLElement>('button[data-on]');
      if (!on?.offsetWidth) return void delete el.dataset.placed;
      el.style.width = `${on.offsetWidth}px`;
      el.style.height = `${on.offsetHeight}px`;
      el.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
      // The first time, take the place at once; later moves slide.
      if (el.dataset.placed === undefined) {
        void el.offsetWidth;
        el.dataset.placed = '';
      }
    };
    place();
    // The labels change size with the text size.
    const watch = new ResizeObserver(place);
    root.querySelectorAll('button').forEach((b) => watch.observe(b));
    return () => watch.disconnect();
  }, [group, value, count]);
  return pill;
}

/** One choice out of a few. A single tab stop; the arrow keys move the choice, as in a native radio group. */
export function Segmented<T extends string>({ value, options, onChange, testId, label, fill }: { value: T; options: { value: T; label: React.ReactNode }[]; onChange: (v: T) => void; testId?: string; label?: string; /** Take the full width, every segment the same size. */ fill?: boolean }) {
  const group = useRef<HTMLDivElement>(null);
  const chosen = options.findIndex((o) => o.value === value);
  const pill = usePill(group, value, options.length);
  const step = (e: React.KeyboardEvent, i: number) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = (i + by + options.length) % options.length;
    onChange(options[next].value);
    group.current?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
  };
  return (
    <div ref={group} className={fill ? 'segmented fill' : 'segmented'} role="radiogroup" aria-label={label} data-testid={testId}>
      {!fill && <div className="glider" ref={pill} aria-hidden="true" />}
      {options.map((o, i) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} tabIndex={i === Math.max(chosen, 0) ? 0 : -1} data-on={value === o.value || undefined} data-testid={testId ? `${testId}-${o.value}` : undefined} onKeyDown={(e) => step(e, i)} onClick={(e) => { e.preventDefault(); onChange(o.value); }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, testId, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; testId?: string; label?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="toggle" data-on={checked || undefined} data-testid={testId} onClick={(e) => { e.preventDefault(); playSound('toggle'); onChange(!checked); }}>
      <span className="toggle-knob" />
    </button>
  );
}

/** The one slider: a native range input, so the arrow keys, Home and End work. It tells the stylesheet how full it is. */
export function Slider({ value, min = 0, max = 100, step, onChange, label, testId, disabled }: { value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; label: string; testId?: string; disabled?: boolean }) {
  const part = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  return <input type="range" className="slider" aria-label={label} min={min} max={max} step={step} value={value} disabled={disabled} data-testid={testId} style={{ ['--p' as string]: part }} onChange={(e) => onChange(Number(e.target.value))} />;
}

/** A titled card of settings rows. */
export function Group({ title, desc, children, testId, icon, badge, tone }: { title?: React.ReactNode; desc?: React.ReactNode; children: React.ReactNode; testId?: string; icon?: React.ReactNode; badge?: React.ReactNode; tone?: 'danger' }) {
  const card = useRef<HTMLDivElement>(null);
  useListMotion(card);
  return (
    <section className="set-group" data-testid={testId} data-tone={tone}>
      {(title || desc) && (
        <header className="set-group-head">
          {(title || badge) && (
            <div className="set-group-top">
              {title && (
                <h3 className="set-group-title">
                  {icon && <span className="set-group-icon" aria-hidden="true">{icon}</span>}
                  {title}
                </h3>
              )}
              {badge}
            </div>
          )}
          {desc && <p className="set-group-desc">{desc}</p>}
        </header>
      )}
      <div className="set-card" ref={card}>{children}</div>
    </section>
  );
}

/** A small label beside a group's title: what is true right now. `on` adds a dot (green when true). */
export function Badge({ children, on, tone }: { children: React.ReactNode; on?: boolean; tone?: 'accent' }) {
  return (
    // Keyed by what it says, so a badge that changes fades in.
    <span key={typeof children === 'string' ? children : undefined} className="set-badge" data-on={on === undefined ? undefined : on} data-tone={tone}>
      {children}
    </span>
  );
}

/** One setting: what it is on the left, its control on the right (or below, with `stack`). */
export function Row({ title, desc, value, children, stack, off }: { title: React.ReactNode; desc?: React.ReactNode; value?: React.ReactNode; children: React.ReactNode; stack?: boolean; off?: boolean }) {
  return (
    <div className="set-row" data-stack={stack || undefined} data-off={off || undefined}>
      <span className="set-row-text">
        <span className="set-row-title">
          {title}
          {value !== undefined && <span className="set-row-value">{value}</span>}
        </span>
        {desc && <span className="set-row-desc">{desc}</span>}
      </span>
      {/* A fieldset so "off" really disables every control in the row (keyboard included), not just dims it. */}
      <fieldset className="set-row-control" disabled={off || undefined}>
        {children}
      </fieldset>
    </div>
  );
}

/** An on/off setting. The whole row is clickable. */
export function SwitchRow({ title, desc, checked, onChange, testId, label, off, sub }: { title: React.ReactNode; desc?: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; testId?: string; label?: string; off?: boolean; sub?: boolean }) {
  return (
    <label className="set-row set-switch" data-off={off || undefined} data-sub={sub || undefined}>
      <span className="set-row-text">
        <span className="set-row-title">{title}</span>
        {desc && <span className="set-row-desc">{desc}</span>}
      </span>
      <Toggle checked={checked} onChange={onChange} testId={testId} label={label ?? (typeof title === 'string' ? title : undefined)} disabled={off} />
    </label>
  );
}
