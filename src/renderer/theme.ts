// Turns a Space theme + settings into CSS variables for the whole window.

import type { Settings, SpaceTheme } from '@shared/types';
import { ARC_SPRINGS, hexToHsl, hslToHex, p3, springDuration, springEasing } from '@shared/designTokens';
import { backdropUrl } from './backdrops';
import { FEEL_SCALE, feelOf } from '@shared/customize';
import { CALM_AIR, grainOf } from '@shared/spaceTheme';

type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (c: RGB) => `#${c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}`;

/** Blend a toward b by t (0 = a, 1 = b). */
function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

/** Relative brightness 0–1 (WCAG luminance). */
export function luminance(hex: string): number {
  const ch = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (l1 + 0.05) / (l2 + 0.05);
}

export function resolveDark(theme: SpaceTheme, systemDark: boolean): boolean {
  return theme.mode === 'dark' || (theme.mode === 'system' && systemDark);
}

/** Kite's own text: one face everywhere (web pages keep their fonts). */
const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Figtree', ui-sans-serif, system-ui, sans-serif";

/** How things arrive and travel by default: the stylesheet's --ease-out. */
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

/**
 * Animation feels you can pick: Calm, Snappy and Bouncy, the one list Settings and Customize
 * share. A feel is one length factor on every duration (--speed). Sheets, panels, the sidebar, a
 * change of Space, row glides and the springs all take their time from it, so a feel is felt
 * everywhere at once. None of them goes past its resting place: a sheet or a menu that overshoots
 * reads as a wobble, so the bounce of "Bouncy" lives in the press (below) and in the small things that spring
 * (a knob, a tile, a button let go). Snappy is quick;
 * Bouncy is looser and slower, by a margin you can feel. "Smooth" and "Springy", which older
 * versions offered, were the same as Calm or Bouncy to the eye: a saved one reads as Calm
 * (`feelOf`).
 */
export { FEEL_SCALE };

/** Multiplier on every duration for these settings: the feel's length factor, divided by the speed (2× speed halves it). Code that times its own motion reads this. */
export const motionScale = (s: Pick<Settings, 'motionFeel' | 'motionSpeed'>): number => FEEL_SCALE[feelOf(s.motionFeel)] / (s.motionSpeed || 1);

/**
 * Letting go of something you pressed (--press-ease, --press-dur). "Bouncy" gives it a small
 * bounce; every other feel settles straight back.
 */
const PRESS: Partial<Record<Settings['motionFeel'], { ease: string; ms: number }>> = {
  bouncy: { ease: 'cubic-bezier(0.34, 1.45, 0.64, 1)', ms: 256 },
};

/**
 * Arc's dark Space, as measured from Arc 1.172 (Display P3 values): the lavender-tinted ink the
 * sidebar draws text and icons with, from strongest to faintest, and the hairline.
 */
const ARC_INK = { primary: '#dedffd', secondary: '#b6b5bc', tertiary: '#a8a6b0', quaternary: '#6b6873', icon: '#a6a6ad' } as const;
/** Where the four gradient stops sit along the diagonal (the two between are where the window's top-right and bottom-left corners fall at 135°). */
const ARC_STOPS = [0, 38, 62, 100];

/** Arc's spring presets as CSS: --spring-<name> is the curve, --spring-<name>-dur the time it takes to settle (at the default feel and speed). They do not depend on a Space. */
export const SPRING_VARS: Record<string, string> = Object.fromEntries(
  Object.entries(ARC_SPRINGS).flatMap(([name, spring]) => [
    [`--spring-${name}`, springEasing(spring, 48)],
    [`--spring-${name}-dur`, `${springDuration(spring)}ms`],
  ]),
);

/**
 * The settle times again, already stretched by the feel and the speed. themeVars sets them on
 * the window, so a rule that says `transition: transform var(--spring-firm-dur)` follows both
 * and must not multiply by --speed itself.
 */
const springDurations = (scale: number): Record<string, string> =>
  Object.fromEntries(Object.entries(ARC_SPRINGS).map(([name, spring]) => [`--spring-${name}-dur`, `${Math.round(springDuration(spring) * scale)}ms`]));

/** Sets the spring tokens on the page, once at start. */
export function installSpringTokens(): void {
  for (const [name, value] of Object.entries(SPRING_VARS)) document.documentElement.style.setProperty(name, value);
}

const rgba = (hex: string, a: number) => {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${Math.round(Math.max(0, Math.min(1, a)) * 1000) / 1000})`;
};

// Calm Air: chart paper. The window frame is one flat tint and the page lies on it like a
// sheet. `base` is the paper before a Space colours it; the Space's first colour is mixed in
// by `tint` (weakest to strongest, following Intensity). The default Space colour at the
// default intensity gives exactly the Calm Air shell. `surfaces` are the raised sheets
// (--surface-1 to -3 in foundations.css), before a Space tints them.
// `inks` are the strengths of secondary, tertiary and decorative text.
const TONE = {
  light: { ...CALM_AIR.light, base: '#fafcfc', surfaces: ['#ffffff', '#ffffff', '#ffffff'] as const, tint: [0.04, 0.44] as const, inks: [0.76, 0.67, 0.44] as const },
  dark: { ...CALM_AIR.dark, base: '#0a0f16', surfaces: ['#222c34', '#242f38', '#27333d'] as const, tint: [0.04, 0.34] as const, inks: [0.74, 0.62, 0.4] as const },
};
/** How much of the Space's colour Kite's own pages and raised sheets take: at intensity 0, and at 1. */
const CARD_TINT = [0.04, 0.14] as const;
/** The weakest strength, from `alpha` up, at which see-through ink still reads as text (4.5:1) on every surface given. */
function textStrength(ink: string, alpha: number, surfaces: string[]): number {
  let a = alpha;
  while (a < 1 && surfaces.some((bg) => contrast(mix(bg, ink, a), bg) < 4.5)) a = Math.min(1, Math.round((a + 0.02) * 100) / 100);
  return a;
}

/** The label colour for something filled with the accent: white or a near-black in the accent's hue, whichever reads better. */
function inkOn(accent: string): string {
  const dark = accent === CALM_AIR.dark.accent ? CALM_AIR.dark.accentInk : hslToHex(hexToHsl(accent)[0], 0.45, 0.07);
  if (contrast('#ffffff', accent) >= 4.5) return '#ffffff';
  return contrast(dark, accent) >= contrast('#ffffff', accent) ? dark : '#ffffff';
}

/**
 * The accent a Space shows, from its second colour. It has to work as a link (4.5:1) on
 * the frame and on every sheet of paper, and carry a readable label when it fills a button,
 * so it is deepened by day and lifted at night, keeping its hue, until it does. Chart
 * magenta is drawn by hand for both modes and starts from its night value in the dark.
 */
function fitAccent(source: string, dark: boolean, surfaces: string[]): string {
  let c = source.toLowerCase() === CALM_AIR.light.accent && dark ? CALM_AIR.dark.accent : source.toLowerCase();
  const [h, s] = hexToHsl(c);
  let l = hexToHsl(c)[2];
  const ok = () => surfaces.every((bg) => contrast(c, bg) >= 4.5) && contrast(inkOn(c), c) >= 4.5;
  for (let i = 0; i < 50 && !ok(); i++) {
    l = dark ? Math.min(1, l + 0.02) : Math.max(0, l - 0.02);
    c = hslToHex(h, s, l);
  }
  return c;
}

/** How far Halo takes a dark Space's papers toward black, and the black it goes toward (a little blue, so it stays cool). */
const HALO_BLACK = '#05070a';
const HALO_DEPTH = 0.45;

/** Where the window's backdrop gradient is sampled, in percent: five fixed colour stops, so any gradient (and no gradient) is the same shape and one can fade into another. */
const BACKDROP_AT = [0, 25, 50, 75, 100];

/** The colour at `t` percent along a gradient whose stops sit at `at`. */
function colourAt(stops: string[], at: number[], t: number): string {
  const i = Math.max(1, at.findIndex((p, k) => k > 0 && p >= t));
  const j = at[i] === at[i - 1] ? 1 : Math.min(1, Math.max(0, (t - at[i - 1]) / (at[i] - at[i - 1])));
  return mix(stops[i - 1], stops[i], j);
}

/**
 * Everything the window's look needs, as CSS variables: the Space's colours and
 * light/dark mode, and the layout settings. The fixed scales (type, shape, fills, surfaces,
 * depth, motion) are in foundations.css.
 */
export function themeVars(theme: SpaceTheme, settings: Settings, systemDark: boolean, opts: { photoUrl?: string | null } = {}): Record<string, string> {
  const dark = resolveDark(theme, systemDark);
  // Arc's own look exists in dark only; a Space on the Arc preset that is made light is painted like any other.
  const arc = !!theme.arc && !!theme.gradient && dark;
  const tone = dark ? TONE.dark : TONE.light;
  const base = tone.base;
  const t = Math.max(0, Math.min(1, theme.intensity));
  const k = tone.tint[0] + t * (tone.tint[1] - tone.tint[0]);
  // Every colour is drawn mixed with the base, by the intensity, so text stays readable.
  // Halo draws a dark Space deeper: every paper goes most of the way toward black, so the
  // window reads as near-black glass and the Space's colour stays as a tint. (Light Spaces keep
  // their paper; Halo is then only rounder and softer, in looks.css.)
  const halo = settings.uiStyle === 'halo' && dark;
  const deep = (c: string) => (halo ? mix(c, HALO_BLACK, HALO_DEPTH) : c);
  const paint = (c: string) => deep(arc ? c : mix(base, c, k));
  const g = theme.gradient;
  // A gradient you made is painted like the plain colour: its stops mixed with the base by the intensity.
  const stops = g ? g.colors.map(paint) : null;
  // Plain colours: the frame is one flat tint of the first colour. The second is the accent only.
  const shell = paint(theme.colors[0]);
  const a = stops ? stops[0] : shell;
  const b = stops ? stops[stops.length - 1] : shell;
  const chromeMid = stops ? stops.reduce((acc, c, i) => mix(acc, c, 1 / (i + 1))) : shell;
  const ink = arc ? ARC_INK.primary : tone.ink;
  // Kite's own pages (Settings, notes, the page card) take a little of the Space's colour, more with intensity.
  const cardSource = g ? g.colors.reduce((acc, c, i) => (i ? mix(acc, c, 1 / (i + 1)) : c)) : theme.colors[0];
  const [srcH, srcS] = hexToHsl(cardSource);
  const tint = (sheet: string) => {
    const k = CARD_TINT[0] + t * (CARD_TINT[1] - CARD_TINT[0]);
    if (!dark) return mix(sheet, cardSource, k);
    // After dark a sheet takes the Space's hue and some of its colourfulness, but keeps its own brightness,
    // so every contrast on it (faint text, the accent) is what it was.
    const [, s] = hexToHsl(sheet);
    const sat = s + (srcS - s) * Math.min(1, k * 2.5);
    const target = luminance(sheet);
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (luminance(hslToHex(srcH, sat, mid)) < target) lo = mid;
      else hi = mid;
    }
    return hslToHex(srcH, sat, (lo + hi) / 2);
  };
  const card = deep(tint(tone.card));
  const surfaces = tone.surfaces.map((x) => deep(tint(x)));
  const papers = [a, b, chromeMid, card, ...surfaces];
  const accent = fitAccent(theme.colors[1], dark, [chromeMid, card, ...surfaces]);
  const picture = theme.photo ? opts.photoUrl ?? undefined : theme.backdrop ? backdropUrl(theme.backdrop) : undefined;
  // Arc's colours are Display P3 values: they are written as such, not as sRGB.
  const col = (c: string) => (arc ? p3(c) : c);
  const at = (i: number) => (arc && stops && stops.length === ARC_STOPS.length ? ARC_STOPS[i] : Math.round((i / ((stops?.length ?? 2) - 1)) * 100));
  // The backdrop again as pieces that can be animated (foundations.css registers them): a picture, a
  // gradient sampled at BACKDROP_AT (clear when the Space has none), and the colour under both. On a
  // change of Space the colours and the angle cross-fade; a picture still cuts.
  const at5 = stops ? (arc && stops.length === ARC_STOPS.length ? ARC_STOPS : stops.map((_, i) => (i / (stops.length - 1)) * 100)) : [];
  const layer = stops && !picture ? BACKDROP_AT.map((t) => col(colourAt(stops, at5, t))) : BACKDROP_AT.map(() => 'transparent');
  const gradientCss = stops ? `linear-gradient(${g!.angle}deg, ${stops.map((c, i) => `${col(c)} ${at(i)}%`).join(', ')})` : null;
  const press = PRESS[feelOf(settings.motionFeel)];
  const scale = motionScale(settings);
  return {
    '--chrome-a': col(a),
    '--chrome-b': col(b),
    '--chrome-mid': col(chromeMid),
    '--backdrop': picture ? `url("${picture}") center / cover no-repeat, ${col(chromeMid)}` : gradientCss ?? col(shell),
    '--bd-base': col(picture || stops ? chromeMid : shell),
    '--bd-pic': picture ? `url("${picture}") center / cover no-repeat` : 'linear-gradient(transparent, transparent)',
    '--bd-angle': `${g?.angle ?? 135}deg`,
    ...Object.fromEntries(layer.map((c, i) => [`--bd-${i}`, c])),
    // Over a picture the sidebar is frosted glass: the more intensity, the more picture shows.
    '--wash': dark ? rgba(CALM_AIR.dark.shell, 0.62 - t * 0.36) : `rgba(255,255,255,${(0.66 - t * 0.38).toFixed(3)})`,
    '--ink': col(ink),
    // The ink at lower strength, so it carries the frame's hue. --ink-2 and --ink-3 are still
    // text: both reach 4.5:1 (WCAG AA) on the frame, the page card and every raised sheet,
    // and are strengthened if a Space's colour would take them under. --ink-4 is decoration
    // only (chevrons, placeholder glyphs, the contour lines).
    '--ink-2': arc ? p3(ARC_INK.secondary) : rgba(ink, textStrength(ink, tone.inks[0], papers)),
    '--ink-3': arc ? p3(ARC_INK.tertiary) : rgba(ink, textStrength(ink, tone.inks[1], papers)),
    '--ink-4': arc ? p3(ARC_INK.quaternary) : rgba(ink, tone.inks[2]),
    // Sidebar icons: Arc draws them a step apart from the text (#a6a6ad); everywhere else they are the secondary ink.
    '--ink-icon': arc ? p3(ARC_INK.icon) : rgba(ink, textStrength(ink, tone.inks[0], papers)),
    // A true hairline, drawn from the ink (Arc's: white at 15%).
    '--line': arc ? p3('#ffffff', 0.15) : rgba(ink, dark ? 0.12 : 0.1),
    '--card': card,
    // The raised sheets of foundations.css (fields, groups, menus), tinted like the card.
    '--surface-1': surfaces[0],
    '--surface-2': surfaces[1],
    '--surface-3': surfaces[2],
    '--scrim': dark ? 'rgba(4,8,11,.34)' : rgba(ink, 0.24),
    '--accent': accent,
    '--accent-ink': inkOn(accent),
    '--accent-soft': rgba(accent, dark ? 0.22 : 0.14),
    '--tint-1': theme.colors[0],
    '--tint-2': theme.colors[1],
    '--grain-opacity': String(Math.round(grainOf(theme) * (dark ? 0.2 : 0.32) * 1000) / 1000),
    '--font': FONT,
    '--scale': String(settings.fontScale),
    '--radius': `${settings.radius}px`,
    '--gap': `${settings.gap}px`,
    '--speed': String(scale),
    ...springDurations(scale),
    '--press-ease': press?.ease ?? EASE,
    '--press-dur': `${Math.round((press?.ms ?? 120) * scale)}ms`,
    colorScheme: dark ? 'dark' : 'light',
  };
}

/**
 * How readable a look is: text on the sidebar, and the accent on the sidebar.
 * Ratios follow WCAG (4.5 is the bar for normal text, 3 for large text and icons).
 */
export function readability(theme: SpaceTheme, settings: Settings, systemDark: boolean): { text: number; accent: number; ok: boolean } {
  const v = themeVars(theme, settings, systemDark);
  // Arc's own look is written in Display P3, which the contrast maths cannot read: measure its sRGB-numbered twins.
  const arc = !!theme.arc && !!theme.gradient && resolveDark(theme, systemDark);
  const chrome = arc ? theme.gradient!.colors.reduce((acc, c, i) => (i ? mix(acc, c, 1 / (i + 1)) : c)) : v['--chrome-mid'];
  const text = contrast(arc ? ARC_INK.primary : v['--ink'], chrome);
  const accent = contrast(v['--accent'], chrome);
  return { text: Math.round(text * 10) / 10, accent: Math.round(accent * 10) / 10, ok: text >= 4.5 && accent >= 3 };
}

/** The strongest tint (0–1) that keeps text on the sidebar readable. */
export function readableIntensity(theme: SpaceTheme, settings: Settings, systemDark: boolean): number {
  let i = theme.intensity;
  while (i > 0 && readability({ ...theme, intensity: i }, settings, systemDark).text < 4.5) i = Math.max(0, Math.round((i - 0.05) * 100) / 100);
  return i;
}
