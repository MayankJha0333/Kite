// Where an extension's pop-up bubble goes on screen (pure, so it can be tested without Electron).

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Chrome's limits for a pop-up. */
export const BUBBLE_MIN = { width: 25, height: 25 };
const MAX = { width: 800, height: 600 };
/** Space between the icon and the bubble, and kept from the screen's edges. */
const GAP = 6;

const clamp = (n: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, n)));

/** Where the bubble goes: under the icon (above it when there's no room), lined up with it, kept on screen. */
export function placeBubble(icon: Rect, size: { width: number; height: number }, area: Rect): Rect {
  const width = clamp(size.width, BUBBLE_MIN.width, Math.min(MAX.width, area.width - 2 * GAP));
  const height = clamp(size.height, BUBBLE_MIN.height, Math.min(MAX.height, area.height - 2 * GAP));
  const below = icon.y + icon.height + GAP;
  const fitsBelow = below + height <= area.y + area.height - GAP;
  const y = fitsBelow ? below : Math.max(area.y + GAP, icon.y - GAP - height);
  // Start at the icon's left edge; slide left if that would run off the screen.
  const x = clamp(icon.x, area.x + GAP, area.x + area.width - GAP - width);
  return { x, y, width, height };
}

