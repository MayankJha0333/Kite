// A Space's theme: two colours, how strongly they show, grain, and light/dark/auto.
// The first colour tints the window frame (one flat tint, by Intensity); the second is the
// accent. Instead of the plain tint the frame can show one background: a built-in picture,
// your own picture, or your own gradient (only one at a time).
//
// The colour field maps a point to a colour (across: hue, down: white to black, with Vivid); up to three
// dots on it are the Space's colour (one) or gradient (two or three), see `dotsPatch`.

import { hexToHsl, hslToHex } from './designTokens';
import type { SpaceTheme, ThemeMode } from './types';
import { isBackdrop } from './backdrops';

export const MODES: ThemeMode[] = ['light', 'dark', 'system'];

/**
 * Calm Air, Kite's own look: a chart of still air. The window frame is one flat sheet of
 * tinted chart paper (sea-glass by day, night-chart slate after dark), the page lies on it,
 * and one accent, chart magenta, marks what matters. These are the values it is drawn to;
 * theme.ts paints every Space from them.
 */
export const CALM_AIR = {
  light: { shell: '#e9f0ee', card: '#ffffff', ink: '#14211f', accent: '#c2187a', accentInk: '#ffffff' },
  dark: { shell: '#141c22', card: '#1b242b', ink: '#e6eef0', accent: '#e27aa8', accentInk: '#1b0a13' },
} as const;

/**
 * Kite's default theme: plain colours at a low strength, following the system's light or
 * dark. The first colour (sea-glass) tints the window frame; the second (chart magenta) is
 * the accent. No gradient, grain or pattern, so the page is what you look at.
 */
export const DEFAULT_THEME: SpaceTheme = { colors: ['#6c948b', CALM_AIR.light.accent], mode: 'system', intensity: 0.2, grain: false };

/** The lively indigo-to-teal gradient Kite once started on; now the “Indigo Tide” preset. */
export const DEFAULT_GRADIENT = { colors: ['#3b39a6', '#6b3fc4', '#16627c'], angle: 160 };

/** Bumped when the default theme changes for everyone (see migrateTheme, used by persistence.ts). */
export const THEME_VERSION = 3;

/** The built-in default of theme version 2 (“Quiet”: slate with a periwinkle accent, always dark). */
const PREVIOUS_DEFAULT: SpaceTheme = { colors: ['#7b82a8', '#8f8cff'], mode: 'dark', intensity: 0.2, grain: false };

/** Patterns drawn softly over the window's colours. Kite's own; made with CSS gradients, so they cost nothing to draw. */
export type PatternId = 'glow' | 'dots' | 'grid' | 'lines' | 'rings';
export const PATTERNS: readonly { id: PatternId; name: string }[] = [
  { id: 'glow', name: 'Glow' },
  { id: 'dots', name: 'Dots' },
  { id: 'grid', name: 'Grid' },
  { id: 'lines', name: 'Lines' },
  { id: 'rings', name: 'Rings' },
];
export const isPattern = (v: unknown): v is PatternId => typeof v === 'string' && PATTERNS.some((p) => p.id === v);
export const DEFAULT_PATTERN_STRENGTH = 0.5;

/** A ready-made look: a gradient, an accent, light or dark, and a pattern. One click sets them all. */
export interface ThemePreset {
  id: string;
  name: string;
  mode: ThemeMode;
  /** Left out for a plain-colour look, which is painted from `base` and the accent. */
  gradient?: { colors: string[]; angle: number };
  /** The first colour of a plain-colour look. */
  base?: string;
  /** How strongly the colours tint the window. */
  intensity: number;
  accent: string;
  /** Left out for a look with no pattern. */
  pattern?: PatternId;
  /** 0–1. Left out, the grain you set stays. */
  grain?: number;
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  // Kite's default look. The id is from the look it replaced ("Quiet"); it stays because the
  // reset in Customize and saved test ids name it.
  { id: 'quiet', name: 'Calm Air', mode: DEFAULT_THEME.mode, base: DEFAULT_THEME.colors[0], intensity: DEFAULT_THEME.intensity, accent: DEFAULT_THEME.colors[1] },
  { id: 'tide', name: 'Indigo Tide', mode: 'dark', intensity: 0.65, gradient: { colors: [...DEFAULT_GRADIENT.colors], angle: DEFAULT_GRADIENT.angle }, accent: '#8f8cff', pattern: 'glow' },
  { id: 'ember', name: 'Ember', mode: 'dark', intensity: 0.65, gradient: { colors: ['#6a2b7a', '#b0456a', '#c8642f'], angle: 160 }, accent: '#ffb38a', pattern: 'glow' },
  { id: 'forest', name: 'Forest', mode: 'dark', intensity: 0.65, gradient: { colors: ['#1f6b5c', '#2f8a5a', '#5a9a3a'], angle: 160 }, accent: '#8fe0a8', pattern: 'glow' },
  { id: 'rosewood', name: 'Rosewood', mode: 'dark', intensity: 0.65, gradient: { colors: ['#6a2a7a', '#a83a8a', '#c8446f'], angle: 160 }, accent: '#ff9ec4', pattern: 'glow' },
  { id: 'graphite', name: 'Graphite', mode: 'dark', intensity: 0.65, gradient: { colors: ['#4a4d57', '#5c606b', '#73788a'], angle: 160 }, accent: '#d5d8e0', pattern: 'dots' },
  { id: 'dawn', name: 'Dawn', mode: 'light', intensity: 0.65, gradient: { colors: ['#f6c9b0', '#e3c4ea', '#b9d4f5'], angle: 160 }, accent: '#4b3fd6', pattern: 'glow' },
  ...(
    [
      // id, name, mode, angle, colours, accent, pattern, grain. Pages 2 to 4 of the picker: soft blends, light and dark.
      ['sea-glass', 'Sea Glass', 'light', 150, ['#cfe8e1', '#b8d8ec', '#dcd6f0'], '#0b6a5e', undefined, 0.35],
      ['midnight-ink', 'Midnight Ink', 'dark', 165, ['#1c2a5a', '#2c3e8c', '#173a5a'], '#a9bcff', 'glow', undefined],
      ['peach-fizz', 'Peach Fizz', 'light', 165, ['#fbd6c4', '#f7c0cf', '#e3c4f0'], '#a2224f', 'glow', undefined],
      ['aurora-veil', 'Aurora Veil', 'dark', 150, ['#12514a', '#2a6f8f', '#4a4fa3'], '#9fe6d2', 'glow', 0.4],
      ['lemon-tonic', 'Lemon Tonic', 'light', 140, ['#f6efb4', '#d9ecb0', '#b4e0c8'], '#456a0a', undefined, undefined],
      ['plum-static', 'Plum Static', 'dark', 160, ['#3a1f55', '#5b2b73', '#7a2e5e'], '#f0a8e0', 'dots', undefined],
      ['lilac-mist', 'Lilac Mist', 'light', 160, ['#e1d4f7', '#c9d6f8', '#bfe3f2'], '#4a37b8', 'dots', 0.3],
      ['ocean-floor', 'Ocean Floor', 'dark', 170, ['#0f3a52', '#145a6e', '#0f6b5f'], '#86e0e8', 'lines', undefined],
      ['salt-flat', 'Salt Flat', 'light', 170, ['#efe8dc', '#e6d3c2'], '#8a4a12', 'lines', undefined],
      ['cinder', 'Cinder', 'dark', 160, ['#2b2b33', '#4a3a3a', '#6b3d2e'], '#ffc29a', 'rings', 0.5],
      ['cloud-nine', 'Cloud Nine', 'light', 155, ['#dbe9f9', '#e9e0f7'], '#2c55c9', 'glow', undefined],
      ['moss-lamp', 'Moss Lamp', 'dark', 155, ['#1d3b2a', '#3a5a2a', '#6b6a2a'], '#d6e88a', 'glow', undefined],
      ['clay-pot', 'Clay Pot', 'light', 160, ['#f1cdb4', '#e4a98e', '#cf8f86'], '#7a2e14', 'grid', 0.4],
      ['nightshade', 'Nightshade', 'dark', 165, ['#241a45', '#3b2a73', '#16405a'], '#c4b5ff', 'grid', 0.35],
      ['blueberry-fog', 'Blueberry Fog', 'dark', 160, ['#26335e', '#4a4a8a'], '#c7d0ff', undefined, 0.3],
      ['rose-quartz', 'Rose Quartz', 'light', 160, ['#f7d0dc', '#ecc3e6', '#cfc8f5'], '#a0206a', 'glow', undefined],
      ['desert-noon', 'Desert Noon', 'light', 165, ['#f7dfae', '#f1c49a', '#e8a88e'], '#8a3d0a', undefined, 0.4],
      ['harbor-lights', 'Harbor Lights', 'dark', 160, ['#112a4a', '#1a4a6e', '#5a3a7a'], '#ffd08a', 'dots', undefined],
      ['mint-frost', 'Mint Frost', 'light', 150, ['#d4f1e4', '#c4e4f0'], '#106a56', undefined, undefined],
      ['copper-dusk', 'Copper Dusk', 'dark', 160, ['#3a2230', '#6a3a3a', '#8a5a2a'], '#ffbf8f', 'glow', 0.4],
      ['slate-rain', 'Slate Rain', 'dark', 170, ['#2a3441', '#3d4f63', '#4f6a7a'], '#c9dbe8', 'lines', undefined],
    ] as const
  ).map(([id, name, mode, angle, colors, accent, pattern, grain]): ThemePreset => ({ id, name, mode, intensity: 0.65, gradient: { colors: [...colors], angle }, accent, pattern, grain })),
];

export const PRESETS_PER_PAGE = 7;
/** The looks in pages of seven, as the picker shows them. */
export const PRESET_PAGES: readonly (readonly ThemePreset[])[] = Array.from({ length: Math.ceil(THEME_PRESETS.length / PRESETS_PER_PAGE) }, (_, i) => THEME_PRESETS.slice(i * PRESETS_PER_PAGE, (i + 1) * PRESETS_PER_PAGE));

/** What picking a preset changes on a Space theme: its colours, strength, light or dark, and pattern. Grain is left as it is unless the look sets it. */
export function presetPatch(id: string): Partial<SpaceTheme> {
  const p = THEME_PRESETS.find((x) => x.id === id);
  if (!p) return {};
  const rest = { backdrop: undefined, photo: undefined, mode: p.mode, intensity: p.intensity, pattern: p.pattern, ...(p.pattern ? {} : { patternStrength: undefined }), ...(p.grain === undefined ? {} : grainPatch(p.grain)) };
  if (!p.gradient) return { ...rest, gradient: undefined, colors: [p.base ?? p.accent, p.accent] };
  return { ...rest, gradient: { colors: [...p.gradient.colors], angle: p.gradient.angle }, colors: [p.gradient.colors[0], p.accent] };
}

/** The preset a theme is showing, if its colours (or gradient) and accent still match one. */
export function presetOf(theme: Pick<SpaceTheme, 'colors' | 'gradient'>): string | null {
  const g = theme.gradient;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c.toLowerCase() === b[i].toLowerCase());
  return THEME_PRESETS.find((p) => (p.gradient ? !!g && same(p.gradient.colors, g.colors) && p.accent.toLowerCase() === theme.colors[1].toLowerCase() : !g && same([p.base ?? p.accent, p.accent], theme.colors)))?.id ?? null;
}

const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const clamp01 = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback);

/**
 * One colour becomes the pair the window is painted with: the colour itself, and a
 * deeper companion a little further round the wheel (Arc's "second colour as a hue
 * offset"). Light colours get a mid-tone partner; dark ones a darker one.
 */
export function pairFromColor(hex: string): [string, string] {
  const [h, s, l] = hexToHsl(hex);
  const second = hslToHex(h + 24, Math.min(1, s * 1.1), l > 0.55 ? 0.5 : Math.max(0.18, l - 0.15));
  return [hex.toLowerCase(), second];
}

const isPhotoId = (v: unknown): v is string => typeof v === 'string' && /^img-[a-z0-9-]{4,40}$/.test(v);

/** A gradient with 2–4 valid colours and a whole-degree angle, or undefined. */
export function sanitizeGradient(g: unknown): SpaceTheme['gradient'] {
  const o = g as { colors?: unknown; angle?: unknown } | undefined;
  if (!o || !Array.isArray(o.colors)) return undefined;
  const colors = o.colors.filter(isHex).slice(0, 4).map((c) => c.toLowerCase());
  if (colors.length < 2) return undefined;
  const a = typeof o.angle === 'number' && Number.isFinite(o.angle) ? Math.round(o.angle) : 160;
  return { colors, angle: ((a % 360) + 360) % 360 };
}

/**
 * A Space theme with only valid values (anything else falls back). At most one background
 * is kept: your picture, else a built-in one, else your gradient. Other extras from older
 * versions are dropped.
 */
export function sanitizeTheme(t: Partial<SpaceTheme> | undefined, fallback: SpaceTheme): SpaceTheme {
  if (!t || typeof t !== 'object') t = fallback;
  const colors = Array.isArray(t?.colors) && t!.colors.length === 2 && t!.colors.every(isHex) ? ([t!.colors[0].toLowerCase(), t!.colors[1].toLowerCase()] as [string, string]) : fallback.colors;
  const photo = t?.photo && isPhotoId(t.photo.id) ? { id: t.photo.id, tone: t.photo.tone === 'light' ? ('light' as const) : ('dark' as const) } : undefined;
  const backdrop = !photo && isBackdrop(t?.backdrop) ? t!.backdrop : undefined;
  const gradient = !photo && !backdrop ? sanitizeGradient(t?.gradient) : undefined;
  return {
    colors,
    mode: MODES.includes(t?.mode as ThemeMode) ? (t!.mode as ThemeMode) : fallback.mode,
    intensity: clamp01(t?.intensity, fallback.intensity),
    grain: typeof t?.grain === 'boolean' ? t.grain : fallback.grain,
    ...(typeof t?.grainAmount === 'number' && Number.isFinite(t.grainAmount) ? { grainAmount: clamp01(t.grainAmount, 0) } : {}),
    ...(photo ? { photo } : {}),
    ...(backdrop ? { backdrop } : {}),
    ...(gradient ? { gradient } : {}),
    ...(isPattern(t?.pattern) ? { pattern: t!.pattern } : {}),
    ...(isPattern(t?.pattern) && typeof t?.patternStrength === 'number' && Number.isFinite(t.patternStrength) ? { patternStrength: clamp01(t.patternStrength, DEFAULT_PATTERN_STRENGTH) } : {}),
  };
}

/** Back to plain colours: no picture and no gradient. */
export const PLAIN: Partial<SpaceTheme> = { backdrop: undefined, photo: undefined, gradient: undefined };

/** Your own picture as the background: its colours and light or dark come with it. */
export function photoPatch(id: string, luma: number, colors: [string, string]): Partial<SpaceTheme> {
  const tone = luma < 0.5 ? 'dark' : 'light';
  return { ...PLAIN, photo: { id, tone }, colors, mode: tone };
}

/** Your own gradient as the background; the theme's two colours follow its ends. */
export function gradientPatch(g: { colors: string[]; angle: number }): Partial<SpaceTheme> {
  const clean = sanitizeGradient(g);
  if (!clean) return PLAIN;
  return { ...PLAIN, gradient: clean, colors: [clean.colors[0], clean.colors[clean.colors.length - 1]] };
}

/** How strongly grain shows (0–1): the amount you set, else the old on/off switch (on is a half). */
export const GRAIN_ON = 0.5;
export const grainOf = (t: Pick<SpaceTheme, 'grain' | 'grainAmount'>): number => t.grainAmount ?? (t.grain ? GRAIN_ON : 0);

/** The grain a slider value sets; `grain` follows it, so anything reading the switch still agrees. */
export const grainPatch = (amount: number): Partial<SpaceTheme> => ({ grainAmount: clamp01(amount, 0), grain: amount > 0 });

/**
 * The colour field: across is the hue, down goes from near-white to near-black, so white and
 * black Spaces are one drag away. Vivid sets the saturation of every dot and of the field's
 * own backdrop. Saturation never quite reaches 0 (`satMin`): a grey dot keeps a trace of its
 * hue in its hex, so it can be put back where it was and does not slide sideways when Vivid
 * goes to 0 and up again. A point (with Vivid) and a colour are the same thing.
 */
export const FIELD = { satMin: 0.04, satMax: 1, lightest: 0.97, darkest: 0.04 } as const;
/** The Vivid a colour from the field has when nothing else is known (the old fixed saturation, 0.6). */
export const DEFAULT_VIVID = 0.58;
export interface FieldPoint { x: number; y: number }
export const clampUnit = (v: number) => Math.max(0, Math.min(1, v));
/** The field's hues run 0–359, so its right edge is a colour of its own and not the left edge again. */
export const HUE_SPAN = 359;
const satAt = (vivid: number) => FIELD.satMin + clampUnit(vivid) * (FIELD.satMax - FIELD.satMin);

/** The colour at a point of the field (both 0–1, from the top left) at a Vivid (0–1). */
export function colourAt({ x, y }: FieldPoint, vivid = DEFAULT_VIVID): string {
  return hslToHex(clampUnit(x) * HUE_SPAN, satAt(vivid), FIELD.lightest - clampUnit(y) * (FIELD.lightest - FIELD.darkest));
}

/** Where a colour sits on the field: its hue across, its lightness down (kept inside the field). */
export function pointOf(hex: string): FieldPoint {
  const [h, , l] = hexToHsl(hex);
  return { x: clampUnit(h / HUE_SPAN), y: clampUnit((FIELD.lightest - l) / (FIELD.lightest - FIELD.darkest)) };
}

/** The Vivid a set of colours was drawn at, read from the one nearest mid-lightness (where saturation is least blurred by rounding). */
export function vividOf(dots: string[]): number {
  const [s] = dots.map((c) => hexToHsl(c)).sort((a, b) => Math.abs(a[2] - 0.5) - Math.abs(b[2] - 0.5)).map((c) => c[1]);
  return clampUnit(((s ?? satAt(DEFAULT_VIVID)) - FIELD.satMin) / (FIELD.satMax - FIELD.satMin));
}

/** Dots as the field shows them: a Vivid and a point each. */
export interface FieldState { vivid: number; points: FieldPoint[] }

/**
 * The field's view of some dots. A state the field remembers is kept while its colours are
 * still exactly the dots (so a dot at white keeps its hue through any Vivid); otherwise it is
 * read back from the colours alone.
 */
export function fieldOf(dots: string[], kept?: FieldState): FieldState {
  if (kept && kept.points.length === dots.length && dots.every((c, i) => colourAt(kept.points[i], kept.vivid) === c)) return kept;
  return { vivid: vividOf(dots), points: dots.map(pointOf) };
}

/** A point moved by a step of the arrow keys (`by` is a fraction of the field), kept on the field. */
export function nudge(p: FieldPoint, key: string, by: number): FieldPoint {
  const dx = key === 'ArrowRight' ? by : key === 'ArrowLeft' ? -by : 0;
  const dy = key === 'ArrowDown' ? by : key === 'ArrowUp' ? -by : 0;
  return { x: clampUnit(p.x + dx), y: clampUnit(p.y + dy) };
}

/** Most dots you can add; a gradient from elsewhere (four colours) keeps all of its own. */
export const MAX_DOTS = 3;

/** The dots a theme shows: its gradient's colours, or its one colour. */
export const dotsOf = (t: Pick<SpaceTheme, 'colors' | 'gradient'>): string[] => (t.gradient ? [...t.gradient.colors] : [t.colors[0]]);

/**
 * What a row of dots sets on a theme. One dot is a plain colour (with its companion
 * accent); two or more are a gradient, which keeps the angle it had.
 */
export function dotsPatch(dots: string[], theme: Pick<SpaceTheme, 'gradient'>): Partial<SpaceTheme> {
  if (dots.length < 2) return { ...PLAIN, colors: pairFromColor(dots[0]) };
  return gradientPatch({ colors: dots, angle: theme.gradient?.angle ?? 160 });
}

/** The colour of a dot added after the last: a turn round the hue, at the same lightness. */
export function addedDot(dots: string[]): string {
  const [h, s, l] = hexToHsl(dots[dots.length - 1]);
  return hslToHex(h + 50, s, l);
}

/** A gradient to start from: the theme's colours with a midpoint between them. */
export function starterGradient(theme: Pick<SpaceTheme, 'colors' | 'gradient'>): { colors: string[]; angle: number } {
  if (theme.gradient) return { colors: [...theme.gradient.colors], angle: theme.gradient.angle };
  const [a, b] = theme.colors;
  const [h1, s1, l1] = hexToHsl(a);
  const [h2, s2, l2] = hexToHsl(b);
  return { colors: [a, hslToHex((h1 + h2) / 2 + (Math.abs(h1 - h2) > 180 ? 180 : 0), (s1 + s2) / 2, (l1 + l2) / 2), b], angle: 160 };
}

/** Relative brightness 0–1 of a gradient's colours on average (decides light or dark text over it). */
export function gradientLuma(g: { colors: string[] }): number {
  const lum = (h: string) => {
    const n = parseInt(h.slice(1), 16);
    return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  };
  return g.colors.reduce((s, c) => s + lum(c), 0) / g.colors.length;
}

/**
 * Hues for further Spaces: the default colours turned round the colour wheel, so each Space
 * is told apart. The turns are picked so no accent lands on yellow, which has to be darkened
 * to a dull olive before it reads on light paper.
 */
const SPACE_HUES = [0, -70, 250, 150, -130, 40, 200];
/** The turns theme version 2 used (its third Space differed). */
const PREVIOUS_HUES = [0, -70, 95, 150, -130, 40, 200];

/** A default theme turned round the wheel for the Space at `index`: the first is the default itself. */
function inSpaceHue(theme: SpaceTheme, index: number, hues = SPACE_HUES): SpaceTheme {
  const turn = hues[index % hues.length];
  const base: SpaceTheme = { ...theme, colors: [...theme.colors] as [string, string] };
  if (!turn) return base;
  const rotate = (hex: string) => {
    const [h, s, l] = hexToHsl(hex);
    return hslToHex(h + turn, s, l);
  };
  return { ...base, colors: [rotate(base.colors[0]), rotate(base.colors[1])] };
}

/** The theme a new Space gets: Calm Air for the first, then the same look in another hue for each. */
export function defaultTheme(index = 0): SpaceTheme {
  return inSpaceHue(DEFAULT_THEME, index);
}

/**
 * A saved Space theme, brought to the current default look.
 *
 * - From theme version 2: a Space still exactly on that version's built-in default (in any
 *   of the new-Space hues) moves to Calm Air in the same hue. A Space you changed in any way
 *   is left as it is.
 * - From before version 2: every Space moves to the default, as that version promised.
 */
export function migrateTheme(theme: SpaceTheme, fromVersion: number | undefined, index: number): SpaceTheme {
  if (typeof fromVersion === 'number' && fromVersion >= THEME_VERSION) return theme;
  if (typeof fromVersion !== 'number' || fromVersion < 2) return defaultTheme(index);
  const same = (a: SpaceTheme, b: SpaceTheme) =>
    a.colors[0].toLowerCase() === b.colors[0] && a.colors[1].toLowerCase() === b.colors[1] && a.mode === b.mode && a.intensity === b.intensity && a.grain === b.grain;
  const plain = !theme.photo && !theme.backdrop && !theme.gradient && !theme.pattern;
  const slot = plain ? PREVIOUS_HUES.findIndex((_, i) => same(theme, inSpaceHue(PREVIOUS_DEFAULT, i, PREVIOUS_HUES))) : -1;
  return slot >= 0 ? defaultTheme(slot) : theme;
}
