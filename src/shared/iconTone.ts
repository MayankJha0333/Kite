// How an icon sits on the window: some are drawn for a white page (GitHub's near-black mark)
// and vanish on a dark sidebar, a few are white and vanish on a light one. See SiteIcon.tsx.

export type IconTone = 'dark' | 'light' | null;

/** Share of an icon's drawn pixels that must be visible on a shell for it to need no plate. */
const VISIBLE_SHARE = 0.1;

/** The tone of an icon from its RGBA pixels. */
export function toneOfPixels(data: Uint8ClampedArray | number[]): IconTone {
  let drawn = 0;
  let showsOnDark = 0;
  let showsOnLight = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a < 0.15) continue;
    const lum = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    drawn += a;
    if (lum > 0.35) showsOnDark += a;
    if (lum < 0.72) showsOnLight += a;
  }
  if (drawn < 4) return null; // next to nothing drawn: a plate would not help
  if (showsOnDark / drawn < VISIBLE_SHARE) return 'dark';
  if (showsOnLight / drawn < VISIBLE_SHARE) return 'light';
  return null;
}
