// Customize: the one place to make Kite and its home page yours. It sits in the corner
// beside the page, so every change shows as you make it. Four sections, each saying how far
// it reaches: the Look of this Space, the Home page, the Widgets and the Window (all Spaces).
// Opened from the home page's Customize button, the sidebar's footer, the command bar
// ("Customize Kite") and Edit Space's "Look…".

import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { CORNERS, DENSITIES, FEELS, MARGINS, STYLES, cornerOf, customizeDefaults, feelOf, marginOf, styleOf } from '@shared/customize';
import { WIDGET_KINDS, addWidget, defaultHome, removeWidget, type WidgetKind } from '@shared/home';
import { updateSettings } from '@shared/settings';
import { setSpaceTheme } from '@shared/spaces';
import { presetPatch } from '@shared/spaceTheme';
import type { Settings } from '@shared/types';
import { act, setUi, toast, useKite } from '../store';
import { addFavoriteCmd, undoable } from '../commands';
import { Segmented, Sheet, Toggle } from './Sheet';
import { ThemeControls } from './ThemeEditor';
import { WIDGET_ICON } from './home/widgets';

/** A section of the panel: its name, a quiet chip saying how far it reaches, then its rows. */
function CzSection({ title, reach, testId, children }: { title: string; reach: string; testId: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section className="cz-sec" aria-labelledby={id} data-testid={testId}>
      <header className="cz-sec-head">
        <h3 className="cz-sec-title" id={id}>{title}</h3>
        <span className="cz-reach" title={reach}>{reach}</span>
      </header>
      {children}
    </section>
  );
}

/** One line of the panel: its name on the left, its control on the right. */
function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="cz-row">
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

/** The widgets on the home page, each removable, and a list of the kinds that can be added. */
function Widgets() {
  const widgets = useKite((st) => st.s.home.widgets);
  const [adding, setAdding] = useState(false);
  const add = (kind: WidgetKind) => {
    if (act((d) => addWidget(d.home, kind))) setAdding(false);
    else toast('That’s plenty of widgets for one page. Remove one to add another.');
  };
  return (
    <>
      {widgets.length === 0 && <p className="cz-empty" data-testid="cz-widgets-empty">No widgets on the home page yet.</p>}
      {widgets.length > 0 && (
        <ul className="cz-items" data-testid="cz-widgets">
          {widgets.map((w) => {
            const def = WIDGET_KINDS.find((k) => k.id === w.kind)!;
            const Icon = WIDGET_ICON[w.kind];
            return (
              <li key={w.id} className="cz-item" data-kind={w.kind} data-testid="cz-widget">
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
    </>
  );
}

export function Customize() {
  const settings = useKite((st) => st.s.settings);
  const spaceId = useKite((st) => st.s.activeSpaceId);
  const spaceName = useKite((st) => st.s.spaces.find((x) => x.id === st.s.activeSpaceId)?.name ?? '');
  const home = useKite((st) => st.s.home);
  const set = (patch: Partial<Settings>) => act((d) => updateSettings(d, patch));
  const reset = () =>
    undoable('Look and layout are back to how Kite starts', (d) => {
      updateSettings(d, customizeDefaults());
      setSpaceTheme(d, spaceId, presetPatch('kite'));
      const h = defaultHome();
      d.home.showGreeting = h.showGreeting;
      d.home.showFrequent = h.showFrequent;
      d.home.showHints = h.showHints;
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
      <div className="cz">
        <CzSection title="Look" reach={`This Space · ${spaceName}`} testId="cz-look">
          <ThemeControls key={spaceId} spaceId={spaceId} />
        </CzSection>

        <CzSection title="Home page" reach={ALL_SPACES} testId="cz-home">
          <Switch label="Greeting" checked={home.showGreeting} onChange={(v) => act((d) => void (d.home.showGreeting = v))} testId="cz-greeting" />
          <Switch label="Frequently visited sites" checked={home.showFrequent} onChange={(v) => act((d) => void (d.home.showFrequent = v))} testId="cz-frequent" />
          <Switch label="Keyboard shortcut hints" checked={home.showHints} onChange={(v) => act((d) => void (d.home.showHints = v))} testId="cz-hints" />
          <div className="cz-actions">
            <button type="button" className="btn small" data-testid="cz-add-favorite" onClick={addFavoriteCmd}>
              <Plus size={14} /> Add to Favorites…
            </button>
          </div>
        </CzSection>

        <CzSection title="Widgets" reach={ALL_SPACES} testId="cz-widgets-section">
          <Widgets />
        </CzSection>

        <CzSection title="Window" reach={ALL_SPACES} testId="cz-window">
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
        </CzSection>
      </div>
    </Sheet>
  );
}
