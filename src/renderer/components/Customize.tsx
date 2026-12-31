// Customize: the one place to make Kite and its home page yours. It sits in the corner
// beside the page, so every change shows as you make it. Four sections, each saying how far
// it reaches: the Look of this Space, the Home page, the Widgets and the Window (all Spaces).
// A row of four tabs stays at the top and jumps to each; a section's rows sit together on a card.
// Opened from the home page's Customize button, the sidebar's footer, the command bar
// ("Customize Kite") and Edit Space's "Look…".

import { useEffect, useId, useRef, useState } from 'react';
import { AppWindow, House, LayoutGrid, Palette, Plus, X, type LucideIcon } from 'lucide-react';
import { CORNERS, DENSITIES, FEELS, MARGINS, STYLES, cornerOf, customizeDefaults, feelOf, marginOf, styleOf } from '@shared/customize';
import { HOME_LAYOUTS, MAX_NAME, WIDGET_KINDS, addWidget, defaultHome, pageChanged, pageOptions, removeWidget, resetPage, setLayout, setPageOption, type HomeLayout, type PageOptions, type WidgetKind } from '@shared/home';
import { updateSettings } from '@shared/settings';
import { setSpaceTheme } from '@shared/spaces';
import { presetPatch } from '@shared/spaceTheme';
import type { Settings } from '@shared/types';
import { act, setUi, toast, useKite } from '../store';
import { addFavoriteCmd, undoable } from '../commands';
import { Segmented, Sheet, Toggle } from './Sheet';
import { ThemeControls } from './ThemeEditor';
import { useListMotion } from './useListMotion';
import { useGlider } from '../motion';
import { WIDGET_ICON } from './home/widgets';

/** A section of the panel: its name, a quiet chip saying how far it reaches, then its rows. */
function CzSection({ title, reach, testId, icon: Icon, children }: { title: string; reach: string; testId: string; icon: LucideIcon; children: React.ReactNode }) {
  const id = useId();
  return (
    <section className="cz-sec" aria-labelledby={id} data-testid={testId}>
      <header className="cz-sec-head">
        <span className="cz-sec-icon" aria-hidden="true"><Icon size={14} /></span>
        <h3 className="cz-sec-title" id={id}>{title}</h3>
        <span className="cz-reach" title={reach}>{reach}</span>
      </header>
      {children}
    </section>
  );
}

/** One line of the panel: its name on the left, its control on the right. */
function Line({ label, sub, children }: { label: string; /** An option of the switch above it. */ sub?: boolean; children: React.ReactNode }) {
  return (
    <div className="cz-row" data-sub={sub || undefined}>
      <span className="cz-label">{label}</span>
      {children}
    </div>
  );
}

/** A switch: the name takes the line, the switch sits at its end. */
function Switch({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="cz-row" data-switch>
      <span className="cz-label">{label}</span>
      <Toggle checked={checked} onChange={onChange} testId={testId} label={label} />
    </label>
  );
}


const ALL_SPACES = 'All Spaces';

/** Rows that belong together, on one card. `pad` is for content that lays itself out (the Look, the layouts). */
function Card({ pad, root, children }: { pad?: boolean; /** The card as a list's container (useListMotion). */ root?: React.Ref<HTMLDivElement>; children: React.ReactNode }) {
  return <div ref={root} className="cz-card" data-pad={pad || undefined}>{children}</div>;
}

const SECTIONS: { id: string; name: string; icon: LucideIcon }[] = [
  { id: 'cz-look', name: 'Look', icon: Palette },
  { id: 'cz-home', name: 'Home', icon: House },
  { id: 'cz-widgets-section', name: 'Widgets', icon: LayoutGrid },
  { id: 'cz-window', name: 'Window', icon: AppWindow },
];

/** The four sections as tabs that stay at the top of the panel: a press jumps to one, and scrolling marks the one in view. */
function CzNav() {
  const ref = useRef<HTMLElement>(null);
  const [at, setAt] = useState(SECTIONS[0].id);
  const track = useRef<HTMLDivElement>(null);
  const fontScale = useKite((st) => st.s.settings.fontScale);
  const glider = useGlider(track, '[aria-current="true"]', [at, fontScale]);
  const body = () => ref.current?.parentElement?.querySelector<HTMLElement>(':scope > .cz') ?? null;
  const section = (id: string) => body()?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null;
  useEffect(() => {
    const el = body();
    if (!el) return;
    const mark = () => {
      // The section whose heading has passed under the tabs; at the very end, the last one.
      const line = (ref.current?.getBoundingClientRect().bottom ?? 0) + 24;
      let cur = SECTIONS[0].id;
      for (const s of SECTIONS) if ((section(s.id)?.getBoundingClientRect().top ?? Infinity) <= line) cur = s.id;
      if (el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2) cur = SECTIONS[SECTIONS.length - 1].id;
      setAt(cur);
    };
    mark();
    el.addEventListener('scroll', mark, { passive: true });
    return () => el.removeEventListener('scroll', mark);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const go = (id: string) => {
    const app = ref.current?.closest('.app');
    const still = app?.matches("[data-motion='reduced']") || matchMedia('(prefers-reduced-motion: reduce)').matches;
    section(id)?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
  };
  return (
    <nav className="cz-nav" ref={ref} aria-label="Sections" data-testid="cz-nav">
      <div className="cz-nav-track" ref={track}>
        <div className="glider" ref={glider as React.RefObject<HTMLDivElement>} aria-hidden="true" />
        {SECTIONS.map(({ id, name, icon: Icon }) => (
          <button key={id} type="button" className="cz-nav-btn" aria-current={at === id ? 'true' : undefined} data-testid={`cz-nav-${id}`} onClick={() => go(id)}>
            <Icon size={16} aria-hidden="true" />
            <span>{name}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

/** Each layout as a small drawing of where things sit: bars for words and fields, squares for sites. */
const LAYOUT_ART: Record<HomeLayout, React.ReactNode> = {
  classic: (
    <>
      <rect x="23" y="7" width="18" height="3.5" rx="1.75" opacity="0.7" />
      <rect x="14" y="14" width="36" height="5.5" rx="2.5" opacity="0.32" />
      {[0, 1, 2, 3, 4].map((i) => <rect key={i} x={14.5 + i * 7.5} y="25" width="5" height="5" rx="1.5" opacity="0.45" />)}
    </>
  ),
  focus: (
    <>
      <rect x="20" y="6" width="24" height="9" rx="2.5" opacity="0.75" />
      <rect x="17" y="19" width="30" height="4.5" rx="2.25" opacity="0.32" />
      <rect x="18" y="30" width="28" height="6.5" rx="3.25" opacity="0.18" />
      {[0, 1, 2, 3, 4].map((i) => <rect key={i} x={20.5 + i * 5} y="31.75" width="3" height="3" rx="1" opacity="0.6" />)}
    </>
  ),
  gallery: (
    <>
      <rect x="18" y="5.5" width="28" height="4.5" rx="2.25" opacity="0.32" />
      {[0, 1, 2, 3].map((i) => <rect key={i} x={6.5 + i * 13.25} y="14" width="11.25" height="9.5" rx="2.5" opacity="0.45" />)}
      {[0, 1, 2, 3].map((i) => <rect key={i} x={6.5 + i * 13.25} y="26" width="11.25" height="9.5" rx="2.5" opacity="0.45" />)}
    </>
  ),
};

/** A group of the Home page section: one part of the page, named, with its switch and options. */
function CzGroup({ title, testId, children }: { title: string; testId: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div className="cz-group" role="group" aria-labelledby={id} data-testid={testId}>
      <h4 className="section-label cz-group-title" id={id}>{title}</h4>
      <Card>{children}</Card>
    </div>
  );
}

/**
 * The home page: which of the three layouts it uses, then every part of it (heading, search,
 * Favorites, Frequently visited, widgets and hints, the page itself) with its own options.
 * Each layout keeps its own choices, so changing Focus leaves Classic as it was.
 */
function HomePage() {
  const home = useKite((st) => st.s.home);
  const opt = pageOptions(home);
  const set = <K extends keyof PageOptions>(key: K, value: PageOptions[K]) => act((d) => setPageOption(d.home, key, value));
  const layout = HOME_LAYOUTS.find((l) => l.id === home.layout)!;
  const tiles = opt.favStyle === 'tiles';

  /** A row of two or three choices for one option. */
  const choice = <K extends keyof PageOptions>(key: K, label: string, title: string, options: [PageOptions[K], string][]) => (
    <Line label={label} sub>
      <Segmented fill testId={`cz-${key}`} label={title} value={String(opt[key])} onChange={(v) => set(key, options.find(([value]) => String(value) === v)![0])} options={options.map(([value, name]) => ({ value: String(value), label: name }))} />
    </Line>
  );

  /** Arrow keys move through the layouts as through radio buttons: the one reached is chosen. */
  const rove = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('button')];
    const next = all[(all.indexOf(e.currentTarget) + step + all.length) % all.length];
    next.focus();
    next.click();
  };

  return (
    <>
      <Card pad>
      <div className="tile-grid cz-layouts" role="radiogroup" aria-label="Layout" data-testid="cz-layouts">
        {HOME_LAYOUTS.map((l) => (
          <button key={l.id} type="button" role="radio" className="tile" aria-checked={l.id === home.layout} aria-label={`${l.name}: ${l.blurb}`} title={l.blurb} tabIndex={l.id === home.layout ? 0 : -1} data-on={l.id === home.layout || undefined} data-testid={`cz-layout-${l.id}`} onKeyDown={rove} onClick={() => act((d) => setLayout(d.home, l.id))}>
            <span className="tile-img cz-layout-img">
              <svg viewBox="0 0 64 40" fill="currentColor" aria-hidden="true">{LAYOUT_ART[l.id]}</svg>
            </span>
            <span className="tile-name" aria-hidden="true">{l.name}</span>
          </button>
        ))}
      </div>
      <p className="cz-blurb" data-testid="cz-layout-blurb">{layout.blurb}. Everything below is kept for {layout.name} alone.</p>
      </Card>

      <CzGroup title="Heading" testId="cz-g-heading">
        <Switch label="Greeting" checked={opt.greeting} onChange={(v) => set('greeting', v)} testId="cz-greeting" />
        {opt.greeting && (
          <Line label="Name" sub>
            <input className="input" aria-label="The name the greeting uses" placeholder="Your name (optional)" maxLength={MAX_NAME} spellCheck={false} autoComplete="off" value={home.name} data-testid="cz-name" onChange={(e) => act((d) => void (d.home.name = e.target.value.slice(0, MAX_NAME)))} />
          </Line>
        )}
        <Switch label="Date" checked={opt.date} onChange={(v) => set('date', v)} testId="cz-date" />
        {choice('clock', 'Clock', 'Clock', [['off', 'Off'], ['12', '12-hour'], ['24', '24-hour']])}
        {(opt.greeting || opt.clock !== 'off') && choice('headSize', 'Size', 'Heading size', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']])}
      </CzGroup>

      <CzGroup title="Search" testId="cz-g-search">
        <Switch label="Search field" checked={opt.search} onChange={(v) => set('search', v)} testId="cz-search" />
        {opt.search && choice('searchShape', 'Shape', 'Search field shape', [['rounded', 'Rounded'], ['pill', 'Pill']])}
      </CzGroup>

      <CzGroup title="Favorites" testId="cz-g-favorites">
        <Switch label="Favorites" checked={opt.favorites} onChange={(v) => set('favorites', v)} testId="cz-favorites" />
        {opt.favorites && (
          <>
            {choice('favStyle', 'Style', 'Favorites style', [['tiles', 'Tiles'], ['list', 'List']])}
            {tiles && choice('tileSize', 'Size', 'Tile size', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']])}
            {choice('tileShape', 'Shape', 'Icon shape', [['rounded', 'Rounded'], ['circle', 'Circle']])}
            {tiles && <Switch label="Names under tiles" checked={opt.tileNames} onChange={(v) => set('tileNames', v)} testId="cz-tile-names" />}
          </>
        )}
        <div className="cz-actions">
          <button type="button" className="btn small" data-testid="cz-add-favorite" onClick={addFavoriteCmd}>
            <Plus size={14} /> Add to Favorites…
          </button>
        </div>
      </CzGroup>

      <CzGroup title="Frequently visited" testId="cz-g-frequent">
        <Switch label="Frequently visited sites" checked={opt.frequent} onChange={(v) => set('frequent', v)} testId="cz-frequent" />
        {opt.frequent && choice('frequentCount', 'Show', 'How many sites to show', [[4, '4'], [6, '6'], [8, '8']])}
      </CzGroup>

      <CzGroup title="Extras" testId="cz-g-extras">
        <Switch label="Widgets" checked={opt.widgets} onChange={(v) => set('widgets', v)} testId="cz-show-widgets" />
        <Switch label="Keyboard shortcut hints" checked={opt.hints} onChange={(v) => set('hints', v)} testId="cz-hints" />
      </CzGroup>

      <CzGroup title="Page" testId="cz-g-page">
        {choice('align', 'Align', 'Alignment', [['left', 'Left'], ['center', 'Center']])}
        {choice('width', 'Width', 'Page width', [['narrow', 'Narrow'], ['regular', 'Regular'], ['wide', 'Wide']])}
        {choice('place', 'Position', 'Position in the window', [['top', 'Top'], ['middle', 'Middle']])}
        <div className="cz-actions">
          <button type="button" className="btn small ghost" disabled={!pageChanged(home)} data-testid="cz-layout-reset" onClick={() => undoable(`${layout.name} is back to how it starts`, (d) => resetPage(d.home))}>
            Reset {layout.name}
          </button>
        </div>
      </CzGroup>
    </>
  );
}

/** The widgets on the home page, each removable, and a list of the kinds that can be added. */
function Widgets() {
  const widgets = useKite((st) => st.s.home.widgets);
  const [adding, setAdding] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  useListMotion(card);
  const add = (kind: WidgetKind) => {
    if (act((d) => addWidget(d.home, kind))) setAdding(false);
    else toast('That’s plenty of widgets for one page. Remove one to add another.');
  };
  return (
    <Card pad root={card}>
      {widgets.length === 0 && <p className="cz-empty" data-testid="cz-widgets-empty">No widgets on the home page yet.</p>}
      {widgets.length > 0 && (
        <ul className="cz-items" data-testid="cz-widgets">
          {widgets.map((w) => {
            const def = WIDGET_KINDS.find((k) => k.id === w.kind)!;
            const Icon = WIDGET_ICON[w.kind];
            return (
              <li key={w.id} data-move={w.id} className="cz-item" data-kind={w.kind} data-testid="cz-widget">
                <Icon size={16} aria-hidden="true" />
                <span className="cz-item-name">{def.name}</span>
                <button type="button" className="btn small ghost" aria-label={`Remove ${def.name}`} data-testid="cz-widget-remove" onClick={() => undoable(`Removed ${def.name}`, (d) => void removeWidget(d.home, w.id))}>
                  <X size={14} /> Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="cz-actions">
        <button type="button" className="btn small" aria-expanded={adding} data-testid="cz-widget-add" onClick={() => setAdding(!adding)}>
          <Plus size={14} /> Add widget
        </button>
        <span className="spacer" />
        <button type="button" className="btn small ghost danger" disabled={!widgets.length} data-testid="cz-widgets-clear" onClick={() => undoable('Widgets removed', (d) => void (d.home.widgets = []))}>
          Remove all
        </button>
      </div>
      {adding && (
        <ul className="cz-kinds" data-testid="cz-widget-kinds">
          {WIDGET_KINDS.map((k) => {
            const Icon = WIDGET_ICON[k.id];
            return (
              <li key={k.id}>
                <button type="button" className="cz-kind" data-testid={`cz-add-${k.id}`} onClick={() => add(k.id)}>
                  <Icon size={16} aria-hidden="true" />
                  <span className="cz-kind-name">{k.name}</span>
                  <span className="cz-kind-blurb">{k.blurb}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export function Customize() {
  const settings = useKite((st) => st.s.settings);
  const spaceId = useKite((st) => st.s.activeSpaceId);
  const spaceName = useKite((st) => st.s.spaces.find((x) => x.id === st.s.activeSpaceId)?.name ?? '');
  const set = (patch: Partial<Settings>) => act((d) => updateSettings(d, patch));
  const reset = () =>
    undoable('Look and layout are back to how Kite starts', (d) => {
      updateSettings(d, customizeDefaults());
      setSpaceTheme(d, spaceId, presetPatch('kite'));
      const h = defaultHome();
      d.home.showGreeting = h.showGreeting;
      d.home.showFrequent = h.showFrequent;
      d.home.showHints = h.showHints;
      d.home.layout = h.layout;
      d.home.pages = {};
    });
  return (
    <Sheet
      dock
      title="Customize"
      testId="customize"
      footer={
        <>
          <button className="btn small ghost" data-testid="customize-reset" onClick={reset}>Reset all</button>
          <span className="spacer" />
          <button className="btn small" data-testid="customize-all" onClick={() => setUi({ panel: 'settings', panelArg: 'appearance' })}>All settings…</button>
        </>
      }
    >
      <CzNav />
      <div className="cz">
        <CzSection title="Look" reach={`This Space · ${spaceName}`} testId="cz-look" icon={Palette}>
          <Card pad>
            <ThemeControls key={spaceId} spaceId={spaceId} />
          </Card>
        </CzSection>

        <CzSection title="Home page" reach={ALL_SPACES} testId="cz-home" icon={House}>
          <HomePage />
        </CzSection>

        <CzSection title="Widgets" reach={ALL_SPACES} testId="cz-widgets-section" icon={LayoutGrid}>
          <Widgets />
        </CzSection>

        <CzSection title="Window" reach={ALL_SPACES} testId="cz-window" icon={AppWindow}>
          <Card>
          <Line label="Style">
            <Segmented fill testId="cz-style" label="Style" value={styleOf(settings.uiStyle)} onChange={(uiStyle) => set({ uiStyle })} options={STYLES.map((x) => ({ value: x.id, label: x.name }))} />
          </Line>
          <Line label="Sidebar">
            <Segmented fill testId="cz-side" label="Sidebar side" value={settings.sidebarSide} onChange={(sidebarSide) => set({ sidebarSide })} options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]} />
          </Line>
          <Line label="Density">
            <Segmented fill testId="cz-density" label="Density" value={settings.density} onChange={(density) => set({ density })} options={DENSITIES.map((x) => ({ value: x.id, label: x.name }))} />
          </Line>
          <Line label="Corners">
            <Segmented fill testId="cz-corners" label="Corners" value={cornerOf(settings.radius)} onChange={(id) => set({ radius: CORNERS.find((c) => c.id === id)!.radius })} options={CORNERS.map((x) => ({ value: x.id, label: x.name }))} />
          </Line>
          <Line label="Margin">
            <Segmented fill testId="cz-margin" label="Page margin" value={marginOf(settings.gap)} onChange={(id) => set({ gap: MARGINS.find((m) => m.id === id)!.gap })} options={MARGINS.map((x) => ({ value: x.id, label: <span title={x.name}>{x.short}</span> }))} />
          </Line>
          <Line label="Motion">
            <Segmented fill testId="cz-feel" label="Motion feel" value={feelOf(settings.motionFeel)} onChange={(motionFeel) => set({ motionFeel })} options={FEELS.map((x) => ({ value: x.id, label: x.name }))} />
          </Line>
          <Switch label="Reduce motion" checked={settings.reduceMotion} onChange={(reduceMotion) => set({ reduceMotion })} testId="cz-reduce" />
          </Card>
        </CzSection>
      </div>
    </Sheet>
  );
}
