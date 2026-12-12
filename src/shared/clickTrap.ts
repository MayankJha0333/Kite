// A click trap: an empty, see-through link laid over the whole page, so the next click anywhere
// opens an ad instead of doing what you aimed at (and, until then, hover never reaches the page).
// Shields makes such a link ignore the mouse; the page under it works again.

export interface ClickTrapCandidate {
  tag: string;
  /** Computed `position`. */
  position: string;
  /** Its box, and the window's size, in CSS pixels. */
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  /** Visible text, or an image, video, canvas, SVG or frame inside it. */
  hasContent: boolean;
  /** Computed background colour's alpha (0 to 1), and whether it has a background image. */
  backgroundAlpha: number;
  backgroundImage: boolean;
  /** Computed opacity. */
  opacity: number;
}

/** Share of the window, each way, a link must cover to count as laid over the page. */
const COVERS = 0.9;

export function isClickTrap(c: ClickTrapCandidate): boolean {
  if (c.tag.toUpperCase() !== 'A' || c.hasContent) return false;
  if (c.position !== 'fixed' && c.position !== 'absolute') return false;
  if (c.viewportWidth <= 0 || c.viewportHeight <= 0) return false;
  if (c.width < c.viewportWidth * COVERS || c.height < c.viewportHeight * COVERS) return false;
  const invisible = c.opacity < 0.05 || (c.backgroundAlpha < 0.05 && !c.backgroundImage);
  return invisible;
}

/** Alpha of a computed colour like `rgba(0, 0, 0, 0)`, `rgb(…)` or `transparent`. */
export function colorAlpha(color: string): number {
  const c = color.trim().toLowerCase();
  if (c === 'transparent') return 0;
  const m = /^rgba?\(([^)]+)\)$/.exec(c);
  if (!m) return 1;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 4) return 1;
  const a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
  return Number.isFinite(a) ? a : 1;
}
