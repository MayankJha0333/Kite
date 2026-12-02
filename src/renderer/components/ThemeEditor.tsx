// The one theme editor for a Space, in the way of Arc's colour picker. "Colour" is a field
// you drag up to three dots on (one dot is a colour, two or three are a gradient) and a row
// of ready-made looks in pages of seven; "Picture" holds Kite's pictures and your own. The
// patterns sit under either tab. Below,
// whichever tab is open: Mode, Intensity and Grain. Every change shows on the window as you
// make it. Settings › Appearance and the Space editor show all of it; Customize and the
// first-run look step show the tabs alone (PresetPicker).

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ImagePlus, Minus, Plus } from 'lucide-react';
import { DEFAULT_PATTERN_STRENGTH, FIELD, HUE_SPAN, MAX_DOTS, PATTERNS, PRESET_PAGES, addedDot, clampUnit, colourAt, dotsOf, dotsPatch, fieldOf, grainOf, grainPatch, nudge, photoPatch, presetOf, presetPatch, type FieldPoint, type FieldState } from '@shared/spaceTheme';
import { BACKDROPS, backdropPatch } from '@shared/backdrops';
import { backdropUrl } from '../backdrops';
import { setSpaceTheme } from '@shared/spaces';
import type { ID, SpaceTheme } from '@shared/types';
import { act, toast, useKite } from '../store';
import { addImage, ImageError, useImageUrl } from '../images';
import { patternCss, resolveDark } from '../theme';
import { useSystemDark } from '../systemDark';
import { Segmented, Slider } from './Sheet';

const useTheme = (spaceId: ID) => useKite((st) => st.s.spaces.find((x) => x.id === spaceId)?.theme);
const setTheme = (spaceId: ID, patch: Partial<SpaceTheme>) => act((d) => setSpaceTheme(d, spaceId, patch));
const hasPicture = (t: SpaceTheme) => !!t.backdrop || !!t.photo;

/** How far an arrow key moves a dot (a fraction of the field), and with Shift held. */
const STEP = 0.02;
const BIG_STEP = 0.1;

/**
 * A group of choices is one stop for the Tab key; the arrow keys move between its choices
 * (Space or Enter picks), as in a native radio group.
 */
function rove(e: React.KeyboardEvent<HTMLElement>) {
  const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  if (!by) return;
  const all = [...(e.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
  const at = all.indexOf(e.currentTarget);
  if (at < 0) return;
  e.preventDefault();
  all[(at + by + all.length) % all.length].focus();
}
/** The Tab stop of a group: its chosen item, else its first. */
const stop = (chosen: number, i: number) => (i === Math.max(chosen, 0) ? 0 : -1);

/** A picture-sized choice with its name under it: a picture or a pattern. */
function Tile({ name, short, on, tabIndex, testId, tone, style, onPick }: { name: string; /** Shown under the tile when the full name would not fit. */ short?: string; on: boolean; tabIndex: number; testId: string; tone?: string; style?: React.CSSProperties; onPick: () => void }) {
  return (
    <button type="button" role="radio" className="tile" aria-checked={on} aria-label={name} title={name} tabIndex={tabIndex} data-on={on || undefined} data-tone={tone} data-testid={testId} onKeyDown={rove} onClick={(e) => { e.preventDefault(); onPick(); }}>
      <span className="tile-img" style={style} />
      <span className="tile-name" aria-hidden="true">{short ?? name}</span>
    </button>
  );
}

/** A labelled row: its name on the left, its control beside it, the same on every row. */
function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="te-sec" data-inline>
      <h4 className="te-label">{label}</h4>
      <div className="te-ctl">{children}</div>
    </section>
  );
}

/** A slider with its name before it and its value after it. */
function SliderCell({ label, ...slider }: { label: string; min: number; max: number; step: number; value: number; testId: string; onChange: (v: number) => void }) {
  return (
    <div className="te-cell">
      <span className="te-label">{label}</span>
      <Slider label={label} {...slider} />
      <span className="te-value">{Math.round(slider.value * 100)}%</span>
    </div>
  );
}

/** A slider row. */
function SliderLine({ label, ...slider }: { label: string; min: number; max: number; step: number; value: number; testId: string; onChange: (v: number) => void }) {
  return (
    <Line label={label}>
      <Slider label={label} {...slider} />
      <span className="te-value">{Math.round(slider.value * 100)}%</span>
    </Line>
  );
}

/** What a dot says about itself without being seen: its hue and how light it is. */
const lightName = (p: FieldPoint) => (p.y < 0.34 ? 'light' : p.y < 0.67 ? 'medium' : 'dark');
const dotName = (i: number, n: number, p: FieldPoint) => `Color ${i + 1} of ${n}, hue ${Math.round(p.x * HUE_SPAN)}°, ${lightName(p)}`;

/**
 * The colour field. Drag a dot, or press where you want the chosen one; the arrow keys move
 * a dot too (Shift for bigger steps). A dot is a colour on the Space: one is a plain colour,
 * two or three are a gradient.
 */
function ColourField({ spaceId, theme: t }: { spaceId: ID; theme: SpaceTheme }) {
  const [chosen, setChosen] = useState(0);
  const [drag, setDrag] = useState<{ i: number; p: FieldPoint } | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const pending = useRef<{ i: number; p: FieldPoint } | null>(null);
  /** The dot under the finger and how far the finger is from its centre, so a press alone moves nothing. */
  const grab = useRef<{ i: number; dx: number; dy: number } | null>(null);
  const latest = useRef(t);
  latest.current = t;
  /** The points and Vivid the dots were last set from, so a dot keeps its hue through grey and white. */
  const kept = useRef<FieldState>();
  const dots = dotsOf(t);
  const fs = fieldOf(dots, kept.current);
  const at = Math.min(chosen, dots.length - 1);
  const room = dots.length < MAX_DOTS;
  const put = (i: number, p: FieldPoint) => {
    const cur = latest.current;
    const f = fieldOf(dotsOf(cur), kept.current);
    kept.current = { vivid: f.vivid, points: f.points.map((q, j) => (j === i ? p : q)) };
    setTheme(spaceId, dotsPatch(dotsOf(cur).map((c, j) => (j === i ? colourAt(p, f.vivid) : c)), cur));
  };
  const setVivid = (vivid: number) => {
    kept.current = { vivid, points: fs.points };
    setTheme(spaceId, dotsPatch(fs.points.map((p) => colourAt(p, vivid)), t));
  };
  const pointer = (e: React.PointerEvent): FieldPoint => {
    const r = field.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  const flush = () => {
    frame.current = 0;
    const q = pending.current;
    if (!q) return;
    setDrag(q);
    put(q.i, q.p);
  };
  // At most one change per animation frame while a dot is dragged.
  const follow = (i: number, p: FieldPoint) => {
    pending.current = { i, p };
    if (!frame.current) frame.current = requestAnimationFrame(flush);
  };
  const start = (e: React.PointerEvent, i: number, from?: FieldPoint) => {
    e.preventDefault();
    field.current!.setPointerCapture(e.pointerId);
    field.current!.querySelector<HTMLElement>(`[data-dot="${i}"]`)?.focus();
    setChosen(i);
    const p = pointer(e);
    grab.current = { i, dx: from ? p.x - from.x : 0, dy: from ? p.y - from.y : 0 };
    if (!from) follow(i, p);
  };
  const move = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    const p = pointer(e);
    follow(g.i, { x: clampUnit(p.x - g.dx), y: clampUnit(p.y - g.dy) });
  };
  const end = () => {
    if (frame.current) {
      cancelAnimationFrame(frame.current);
      flush();
    }
    pending.current = null;
    grab.current = null;
    setDrag(null);
  };
  const change = (next: string[], pick: number) => {
    setTheme(spaceId, dotsPatch(next, t));
    setChosen(pick);
    requestAnimationFrame(() => field.current?.querySelector<HTMLElement>(`[data-dot="${pick}"]`)?.focus());
  };
  return (
    <section className="te-sec">
      <div
        ref={field}
        className="cf"
        role="group"
        aria-label="Color field"
        data-testid="colour-field"
        style={{ '--cf-sat': `${(FIELD.satMin + fs.vivid * (FIELD.satMax - FIELD.satMin)) * 100}%` } as React.CSSProperties}
        onPointerDown={(e) => start(e, at)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        {dots.map((c, i) => {
          const p = drag?.i === i ? drag.p : fs.points[i];
          return (
            <button
              key={i}
              type="button"
              role="slider"
              aria-label={dotName(i, dots.length, p)}
              aria-valuetext={`hue ${Math.round(p.x * HUE_SPAN)}°, ${lightName(p)}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(p.x * 100)}
              className="cf-dot"
              data-dot={i}
              data-on={at === i || undefined}
              data-testid={`colour-dot-${i}`}
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, backgroundColor: drag?.i === i ? colourAt(drag.p, fs.vivid) : c }}
              onPointerDown={(e) => {
                e.stopPropagation();
                start(e, i, p);
              }}
              onFocus={() => setChosen(i)}
              onKeyDown={(e) => {
                if (e.key.startsWith('Arrow')) {
                  e.preventDefault();
                  put(i, nudge(fs.points[i], e.key, e.shiftKey ? BIG_STEP : STEP));
                } else if ((e.key === 'Delete' || e.key === 'Backspace') && dots.length > 1) {
                  e.preventDefault();
                  change(dots.filter((_, j) => j !== i), Math.max(0, i - 1));
                }
              }}
            />
          );
        })}
      </div>
      <Line label="Vivid">
        <Slider label="Vivid" min={0} max={1} step={0.05} value={fs.vivid} testId="colour-vivid" onChange={setVivid} />
        <span className="te-value">{Math.round(fs.vivid * 100)}%</span>
        <div className="cf-tools">
          <button type="button" className="icon-btn" aria-label="Remove the chosen color" title="Remove color" data-testid="colour-remove" disabled={dots.length < 2} onClick={() => change(dots.filter((_, j) => j !== at), Math.max(0, at - 1))}>
            <Minus size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Add a color" title="Add a color" data-testid="colour-add" disabled={!room} onClick={() => change([...dots, addedDot(dots)], dots.length)}>
            <Plus size={16} />
          </button>
        </div>
      </Line>
    </section>
  );
}

/** Ready-made looks, seven to a page: one press sets the colours, strength, light or dark and pattern. */
function Looks({ spaceId, theme: t }: { spaceId: ID; theme: SpaceTheme }) {
  const preset = presetOf(t);
  const [page, setPage] = useState(() => Math.max(0, PRESET_PAGES.findIndex((pg) => pg.some((p) => p.id === preset))));
  const [dir, setDir] = useState<'next' | 'prev'>('next');
  const row = useRef<HTMLDivElement>(null);
  /** Which swatch takes focus once the page it lies on has been drawn. */
  const focusOn = useRef<'first' | 'last' | null>(null);
  const looks = PRESET_PAGES[page];
  const last = PRESET_PAGES.length - 1;
  const flip = (by: 1 | -1) => {
    setDir(by > 0 ? 'next' : 'prev');
    setPage((n) => Math.max(0, Math.min(last, n + by)));
  };
  useEffect(() => {
    const at = focusOn.current;
    focusOn.current = null;
    if (!at) return;
    const all = row.current?.querySelectorAll<HTMLElement>('[role="radio"]');
    all?.[at === 'first' ? 0 : all.length - 1]?.focus();
  }, [page]);
  // An arrow key past the end of a page turns it; elsewhere it moves between swatches.
  const onKey = (e: React.KeyboardEvent<HTMLElement>, i: number) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (by && ((by > 0 && i === looks.length - 1 && page < last) || (by < 0 && i === 0 && page > 0))) {
      e.preventDefault();
      focusOn.current = by > 0 ? 'first' : 'last';
      flip(by);
    } else rove(e);
  };
  const chosen = looks.findIndex((p) => p.id === preset);
  return (
    <Line label="Looks">
      <div className="looks">
        <div ref={row} key={page} className="swatches" role="radiogroup" aria-label="Looks" data-dir={dir} data-testid="looks-page">
          {looks.map((p, i) => {
            const picked = preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                className="swatch"
                aria-checked={picked}
                aria-label={p.name}
                title={p.name}
                tabIndex={stop(chosen, i)}
                data-testid={`preset-${p.id}`}
                data-on={picked || undefined}
                style={p.gradient ? { backgroundImage: `linear-gradient(${p.gradient.angle}deg, ${p.gradient.colors.join(', ')})` } : { backgroundColor: p.base }}
                onKeyDown={(e) => onKey(e, i)}
                onClick={(e) => {
                  e.preventDefault();
                  // Calm Air keeps the light or dark you set; the others bring their own.
                  setTheme(spaceId, p.id === 'quiet' ? { ...presetPatch(p.id), mode: t.mode } : presetPatch(p.id));
                }}
              />
            );
          })}
        </div>
        <div className="looks-pager">
          <button type="button" className="icon-btn" aria-label="Previous looks" title="Previous looks" data-testid="looks-prev" disabled={page === 0} onClick={() => flip(-1)}>
            <ChevronLeft size={16} />
          </button>
          <span className="looks-dots" role="img" aria-label={`Page ${page + 1} of ${PRESET_PAGES.length}`} data-testid="looks-dots">
            {PRESET_PAGES.map((_, i) => (
              <span key={i} className="looks-dot" data-on={i === page || undefined} />
            ))}
          </span>
          <button type="button" className="icon-btn" aria-label="Next looks" title="Next looks" data-testid="looks-next" disabled={page === last} onClick={() => flip(1)}>
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </Line>
  );
}

/** Kite's pictures, your own, and none. Picking one replaces the colour; the next colour you drag brings it back. */
function Pictures({ spaceId, theme: t }: { spaceId: ID; theme: SpaceTheme }) {
  const [busy, setBusy] = useState(false);
  const photoUrl = useImageUrl(t.photo?.id);
  const set = (patch: Partial<SpaceTheme>) => setTheme(spaceId, patch);
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await addImage(file);
      set(photoPatch(r.id, r.luma, r.colors));
    } catch (err) {
      toast(err instanceof ImageError ? err.message : 'Kite couldn’t use that picture.');
    } finally {
      setBusy(false);
    }
  };
  const hasPhoto = !!(t.photo && photoUrl);
  const pictureAt = t.backdrop ? BACKDROPS.findIndex((b) => b.id === t.backdrop) + 1 : hasPhoto ? BACKDROPS.length + 1 : 0;
  return (
    <section className="te-sec" data-testid="theme-pictures">
      <h4 className="te-label">Picture</h4>
      <div className="tile-grid" role="radiogroup" aria-label="Pictures" data-testid="theme-backdrops">
        <Tile name="None" on={!hasPicture(t)} tabIndex={stop(pictureAt, 0)} testId="backdrop-none" style={{ backgroundColor: 'var(--chrome-mid)' }} onPick={() => set(backdropPatch(null))} />
        {BACKDROPS.map((b, i) => (
          <Tile key={b.id} name={b.name} on={t.backdrop === b.id} tabIndex={stop(pictureAt, i + 1)} testId={`backdrop-${b.id}`} tone={b.tone} style={{ backgroundImage: `url("${backdropUrl(b.id, true)}")` }} onPick={() => set(backdropPatch(b.id))} />
        ))}
        {hasPhoto && <Tile name="Your picture" short="Yours" on tabIndex={stop(pictureAt, BACKDROPS.length + 1)} testId="backdrop-photo" style={{ backgroundImage: `url("${photoUrl}")` }} onPick={() => undefined} />}
        <label className="tile" title={hasPhoto ? 'Replace your picture…' : 'Use a picture of your own…'} data-testid="backdrop-upload" data-busy={busy || undefined}>
          <span className="tile-img tile-add">
            <ImagePlus size={16} aria-hidden="true" />
          </span>
          <span className="tile-name">{busy ? 'Adding…' : hasPhoto ? 'Replace…' : 'Your own…'}</span>
          <input
            type="file"
            accept="image/*"
            className="visually-hidden"
            aria-label="Choose a picture for this Space"
            data-testid="backdrop-upload-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              void upload(f);
            }}
          />
        </label>
      </div>
    </section>
  );
}

/** Patterns drawn softly over the Space's colours. */
function Patterns({ spaceId, theme: t }: { spaceId: ID; theme: SpaceTheme }) {
  const systemDark = useSystemDark();
  const set = (patch: Partial<SpaceTheme>) => setTheme(spaceId, patch);
  const dark = resolveDark(t, systemDark);
  const strength = t.patternStrength ?? DEFAULT_PATTERN_STRENGTH;
  // A pattern tile: the pattern at full strength over the Space's own tint.
  const patternTile = (id: (typeof PATTERNS)[number]['id'] | undefined): React.CSSProperties => {
    const p = patternCss(id, dark, 1);
    return id ? { backgroundColor: 'var(--chrome-mid)', backgroundImage: p.image, backgroundSize: p.size } : { backgroundColor: 'var(--chrome-mid)' };
  };
  const at = PATTERNS.findIndex((p) => p.id === t.pattern) + 1;
  return (
    <section className="te-sec">
      <h4 className="te-label">Pattern</h4>
      <div className="tile-grid" role="radiogroup" aria-label="Pattern" data-testid="theme-patterns">
        <Tile name="None" on={!t.pattern} tabIndex={stop(at, 0)} testId="pattern-none" style={patternTile(undefined)} onPick={() => set({ pattern: undefined, patternStrength: undefined })} />
        {PATTERNS.map((p, i) => (
          <Tile key={p.id} name={p.name} on={t.pattern === p.id} tabIndex={stop(at, i + 1)} testId={`pattern-${p.id}`} style={patternTile(p.id)} onPick={() => set({ pattern: p.id })} />
        ))}
      </div>
      {t.pattern && (
        <SliderLine label="Strength" min={0.1} max={1} step={0.05} value={strength} testId="pattern-strength" onChange={(v) => set({ patternStrength: v })} />
      )}
    </section>
  );
}

/** The two tabs: the colour field with the looks, or the pictures. The full editor shows the patterns under either. */
function Panel({ spaceId, theme: t, full }: { spaceId: ID; theme: SpaceTheme; full?: boolean }) {
  const [tab, setTab] = useState<'colour' | 'picture'>(hasPicture(t) ? 'picture' : 'colour');
  return (
    <>
      <Segmented fill testId="theme-tab" label="Colour or picture" value={tab} onChange={setTab} options={[{ value: 'colour', label: 'Color' }, { value: 'picture', label: 'Picture' }]} />
      {tab === 'colour' ? (
        <>
          <ColourField spaceId={spaceId} theme={t} />
          <Looks spaceId={spaceId} theme={t} />
          {full && <Patterns spaceId={spaceId} theme={t} />}
        </>
      ) : (
        <>
          <Pictures spaceId={spaceId} theme={t} />
          {full && <Patterns spaceId={spaceId} theme={t} />}
        </>
      )}
    </>
  );
}

/**
 * The short version: the two tabs. Used where there is little room or the person has only
 * just arrived (Customize, the first-run look step), both of which have their own Mode.
 */
export function PresetPicker({ spaceId }: { spaceId: ID }) {
  const t = useTheme(spaceId);
  if (!t) return null;
  return <Panel spaceId={spaceId} theme={t} />;
}

/** The editor: the two tabs, then Mode, Intensity and Grain for whichever is open. */
export function ThemeControls({ spaceId }: { spaceId: ID }) {
  const t = useTheme(spaceId);
  if (!t) return null;
  return (
    <div className="theme-controls" data-testid="theme-controls">
      <Panel spaceId={spaceId} theme={t} full />
      <Line label="Mode">
        <Segmented
          fill
          testId="space-mode"
          label="Mode"
          value={t.mode}
          onChange={(mode) => setTheme(spaceId, { mode })}
          options={[
            { value: 'system', label: 'Auto' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      </Line>
      <div className="te-pair">
        <SliderCell label="Intensity" min={0} max={1} step={0.05} value={t.intensity} testId="space-intensity" onChange={(intensity) => setTheme(spaceId, { intensity })} />
        <SliderCell label="Grain" min={0} max={1} step={0.05} value={grainOf(t)} testId="space-grain" onChange={(v) => setTheme(spaceId, grainPatch(v))} />
      </div>
    </div>
  );
}
