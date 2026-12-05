// The window and page-card geometry of Arc 1.172 in points, measured from its own screenshots
// (tests/arc-parity). One home for it: the defaults, the window buttons and the CSS read these.

/** The sidebar's width (the page card starts at this x when the sidebar is shown). */
export const ARC_SIDEBAR_WIDTH = 228;
/** The page card's inset from the window edge, top, right and bottom, and on the left when the sidebar is hidden. */
export const ARC_PAGE_INSET = 10;
/** The page card's corner radius. */
export const ARC_PAGE_RADIUS = 5;
/** The floating (slid-out) sidebar's distance from the window edge. Everything in it, window buttons included, sits this much further in. */
export const ARC_FLOAT_INSET = 5;
/**
 * The window buttons: 14 pt discs whose first centre is at (19.75, 23.75), so the first one's
 * top-left is (12.75, 16.75). macOS spaces and sizes the three itself, so only this origin is ours.
 */
export const ARC_TRAFFIC_LIGHTS = { x: 13, y: 17 } as const;
