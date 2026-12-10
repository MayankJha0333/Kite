/** The colour Kite's window shows before the renderer has painted: the saved Space's frame, so a launch opens on its own paper. */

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
