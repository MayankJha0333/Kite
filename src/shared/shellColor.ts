/** The colour Kite's window shows before the renderer has painted: the saved Space's frame, so a launch opens on its own paper. */

import type { BackdropId } from './backdrops';

/** A new profile opens in the dark Kite look (DEFAULT_THEME), so its frame is the first colour of that gradient. */
export const DEFAULT_SHELL = '#252536';

const HEX = /^#[0-9a-f]{6}$/i;
const P3 = /^color\(display-p3 ([\d.]+) ([\d.]+) ([\d.]+)\)$/;

/** A frame colour as a six-digit hex (a Display P3 value is read as the sRGB number it was written from), or null. */
export function shellHex(css: unknown): string | null {
  if (typeof css !== 'string') return null;
  const c = css.trim();
  if (HEX.test(c)) return c.toLowerCase();
  const m = P3.exec(c);
  if (!m) return null;
  const parts = m.slice(1, 4).map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0 || n > 1)) return null;
  return `#${parts.map((n) => Math.round(n * 255).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * What a launch remembers about the frame: its colour in a light and in a dark Mac, because a
 * Space set to Auto changes between them, and for a Space with a picture the picture's own average
 * (`image`), which the picture arrives over. Each is a CSS colour `shellHex` accepts.
 */
export interface ShellColors {
  light: string;
  dark: string;
  image?: string;
}

const colour = (v: unknown): string | null => (shellHex(v) ? (v as string).trim() : null);

/**
 * The remembered frame out of whatever was saved: the JSON of a ShellColors (a string or an object), a
 * lone colour from an older Kite (it stands for both appearances), or `{ color }` from an older shell.json.
 * Anything that is not a colour is dropped, so a damaged value never reaches a style rule.
 */
export function parseShell(raw: unknown): ShellColors | null {
  let v = raw;
  if (typeof v === 'string' && v.trim().startsWith('{')) {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (typeof v === 'string') {
    const one = colour(v);
    return one ? { light: one, dark: one } : null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const old = colour(o.color);
  const light = colour(o.light) ?? old;
  const dark = colour(o.dark) ?? old;
  if (!light || !dark) return null;
  const image = colour(o.image);
  return image ? { light, dark, image } : { light, dark };
}

/** The colour to open on: a picture's average if there is one, otherwise the frame for the Mac's appearance. */
export function pickShell(c: ShellColors, systemDark: boolean): string {
  return c.image ?? (systemDark ? c.dark : c.light);
}

/** The text the renderer keeps (localStorage 'kite-shell', read by public/shell-paint.js). */
export const encodeShell = (c: ShellColors): string => JSON.stringify(c);

/**
 * The average colour of each built-in picture (a 16 by 16 sample of renderer/assets/backgrounds). The built app
 * loads from file://, where the page may not read a picture's pixels, so the table stands in for measuring.
 */
export const BACKDROP_MEAN: Record<BackdropId, string> = {
  dawn: '#c0b1cd',
  dunes: '#b29780',
  meadow: '#657e6a',
  forest: '#898e8c',
  haze: '#e1ceea',
  bloom: '#7c3e99',
  aurora: '#444a55',
  dusk: '#623f6a',
  ocean: '#0a7798',
  ember: '#632822',
  night: '#121729',
};
