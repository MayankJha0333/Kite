// A download has started: a small badge leaves the page and lands on Downloads in the sidebar,
// which answers with a ring. It says where the file went without a word. With Reduce Motion
// nothing flies; Downloads still answers.

const TARGET = '[data-testid="rail-downloads"]';

/** How long the badge is in the air, before the speed setting. */
export const FLY_MS = 620;

interface Point {
  x: number;
  y: number;
}

const center = (r: DOMRect): Point => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** How long the rail stays out after the badge lands, when Kite called it. */
const RAIL_STAY_MS = 1100;
let railTimer = 0;

/**
 * Where the badge lands: the Downloads button, or the sidebar's edge when the sidebar is put
 * away. On your tabs the rail is out of sight: it is called out for the landing, and the
 * badge aims at where the button will be once the rail has slid in.
 */
function landing(app: HTMLElement): { at: Point; el: HTMLElement | null } {
  const right = app.getAttribute('data-side') === 'right';
  const el = app.querySelector<HTMLElement>(TARGET);
  if (!el || !el.getClientRects().length) return { at: { x: right ? innerWidth - 14 : 14, y: innerHeight - 28 }, el: null };
  const at = center(el.getBoundingClientRect());
  const rail = el.closest<HTMLElement>('.sb-rail');
  const hidden = !!rail && getComputedStyle(rail).opacity === '0';
  if (rail && (hidden || rail.hasAttribute('data-call'))) {
    rail.setAttribute('data-call', '');
    window.clearTimeout(railTimer);
    railTimer = window.setTimeout(() => rail.removeAttribute('data-call'), FLY_MS + RAIL_STAY_MS);
  }
  // Out of sight the rail is slid to the side (sidebar.css): take that slide back off.
  const slid = hidden ? new DOMMatrixReadOnly(getComputedStyle(rail!).transform).m41 : 0;
  return { at: { x: at.x - slid, y: at.y }, el };
}

/** Where it leaves from when no one says: the top right of the page, where a download is usually asked for. */
function takeoff(app: HTMLElement): Point {
  const card = app.querySelector('[data-testid="page-card"]')?.getBoundingClientRect();
  return card ? { x: card.right - 96, y: card.top + 56 } : { x: innerWidth / 2, y: innerHeight / 3 };
}

/** Downloads answers: a ring that grows from the button and fades. */
function ring(app: HTMLElement, at: Point, ms: number) {
  const r = document.createElement('span');
  r.className = 'dl-ring';
  r.style.left = `${at.x}px`;
  r.style.top = `${at.y}px`;
  app.append(r);
  const a = r.animate([{ transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0.9 }, { transform: 'translate(-50%, -50%) scale(1.9)', opacity: 0 }], { duration: ms, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  a.onfinish = a.oncancel = () => r.remove();
}

/**
 * Play it. `from` is a point in the window (the button that was pressed), when it is known.
 * Returns false when there was nothing to draw on.
 */
export function flyToDownloads(from?: Point | null): boolean {
  const app = document.querySelector<HTMLElement>('.app');
  if (!app || typeof app.animate !== 'function') return false;
  const speed = Number(getComputedStyle(app).getPropertyValue('--speed')) || 1;
  const { at: end, el } = landing(app);
  const reduced = app.getAttribute('data-motion') === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const land = () => {
    ring(app, end, 420 * speed);
    el?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 320 * speed, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  };
  if (reduced) {
    land();
    return true;
  }
  const start = from ?? takeoff(app);
  const badge = document.createElement('span');
  badge.className = 'dl-fly';
  badge.setAttribute('data-testid', 'dl-fly');
  badge.setAttribute('aria-hidden', 'true');
  badge.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10"/></svg>';
  app.append(badge);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  // It lifts a little first, then drops in an arc: the horizontal travel is even, the fall gathers speed.
  const lift = Math.min(64, 24 + Math.abs(dx) * 0.06);
  const at = (t: number, scale: number, opacity: number) => ({
    transform: `translate(${start.x + dx * t}px, ${start.y + dy * t * t - lift * 4 * t * (1 - t)}px) translate(-50%, -50%) scale(${scale})`,
    opacity,
    offset: t,
  });
  const a = badge.animate([at(0, 0.6, 0), at(0.12, 1.08, 1), at(0.35, 1, 1), at(0.6, 0.94, 1), at(0.85, 0.8, 1), at(1, 0.45, 0.4)], { duration: FLY_MS * speed, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' });
  a.onfinish = () => {
    badge.remove();
    land();
  };
  a.oncancel = () => badge.remove();
  return true;
}
