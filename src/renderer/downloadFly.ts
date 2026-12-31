// A download has started, told in three beats: a chip with the file's type pops out where it
// was asked for, flies an arc to Downloads in the sidebar with a short trail behind it, and is
// caught: the button squashes, springs back and rings once. What happens while the file comes
// down is the button's own (components/rail/downloadStatus.tsx). With Reduce Motion nothing
// pops, flies or bounces.

import { extOf, type DownloadEntry } from '@shared/downloads';
import { useKite } from './store';
import { SPRING_VARS } from './theme';

const TARGET = '[data-testid="rail-downloads"]';

/** The chip's pop, then its time in the air, before the speed setting. */
export const POP_MS = 180;
export const FLY_MS = 620;
/** The trail: how far behind the chip each ghost of it flies, and how faint it is. */
const TRAIL = [
  { after: 35, opacity: 0.34 },
  { after: 70, opacity: 0.2 },
  { after: 105, opacity: 0.1 },
];
/** Downloads that start together leave one after another, and only so many are drawn. */
const BETWEEN_MS = 110;
const MOST = 4;
/** A press in Kite's own window this recently is where the download was asked for. */
const PRESS_MS = 800;

interface Point {
  x: number;
  y: number;
}

const center = (r: DOMRect): Point => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** The downloads that were not in the list a moment ago: one flight each. */
let started: DownloadEntry[] = [];
useKite.subscribe((st, prev) => {
  if (st.ui.downloads === prev.ui.downloads) return;
  const had = new Set(prev.ui.downloads.map((d) => d.id));
  const added = st.ui.downloads.filter((d) => !had.has(d.id) && d.state === 'progressing');
  if (added.length) started = added;
});

/** The last press in Kite's own window (a page's presses do not reach here). */
let pressed: (Point & { at: number }) | null = null;
if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => (pressed = { x: e.clientX, y: e.clientY, at: e.timeStamp }), true);

/** How long the rail stays out after the chip lands, when Kite called it. */
const RAIL_STAY_MS = 1100;
let railTimer = 0;

/**
 * Where the chip lands: the Downloads button, or the sidebar's edge when the sidebar is put
 * away. On your tabs the rail is out of sight: it is called out for the landing, and the
 * chip aims at where the button will be once the rail has slid in.
 */
function landing(app: HTMLElement, ms: number): { at: Point; el: HTMLElement | null } {
  const right = app.getAttribute('data-side') === 'right';
  const el = app.querySelector<HTMLElement>(TARGET);
  if (!el || !el.getClientRects().length) return { at: { x: right ? innerWidth - 14 : 14, y: innerHeight - 28 }, el: null };
  const at = center(el.getBoundingClientRect());
  const rail = el.closest<HTMLElement>('.sb-rail');
  const hidden = !!rail && getComputedStyle(rail).opacity === '0';
  if (rail && (hidden || rail.hasAttribute('data-call'))) {
    rail.setAttribute('data-call', '');
    window.clearTimeout(railTimer);
    railTimer = window.setTimeout(() => rail.removeAttribute('data-call'), ms + RAIL_STAY_MS);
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

/** Downloads catches it: the button squashes and springs back, and a ring bursts from it once. */
function caught(app: HTMLElement, el: HTMLElement | null, at: Point, speed: number) {
  el?.animate(
    [
      { transform: 'none', easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      { transform: 'scale(1.2, 0.76)', offset: 0.2, easing: SPRING_VARS['--spring-springy'] },
      { transform: 'none' },
    ],
    { duration: 420 * speed },
  );
  const r = document.createElement('span');
  r.className = 'dl-ring';
  r.style.left = `${at.x}px`;
  r.style.top = `${at.y}px`;
  app.append(r);
  const a = r.animate([{ transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0.9 }, { transform: 'translate(-50%, -50%) scale(1.9)', opacity: 0 }], { duration: 420 * speed, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  a.onfinish = a.oncancel = () => r.remove();
}

/**
 * The chip's way from `start` to `end`, sampled: a springy pop where it stands, then an arc
 * that lifts a little first and drops, turning and shrinking as it goes.
 */
function path(start: Point, end: Point): Keyframe[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lift = Math.min(64, 24 + Math.abs(dx) * 0.06);
  const turn = dx < 0 ? -16 : 16;
  const pop = POP_MS / (POP_MS + FLY_MS);
  const at = (offset: number, x: number, y: number, scale: number, rotate: number, opacity: number): Keyframe => ({ offset, opacity, transform: `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${rotate}deg) scale(${scale})` });
  const frames = [at(0, start.x, start.y, 0.5, 0, 0), at(pop * 0.55, start.x, start.y, 1.14, 0, 1), at(pop * 0.8, start.x, start.y, 0.96, 0, 1), at(pop, start.x, start.y, 1, 0, 1)];
  const steps = 20;
  for (let i = 1; i <= steps; i++) {
    const u = i / steps;
    // Away gently and in gently.
    const t = u * u * (3 - 2 * u) * 0.6 + u * 0.4;
    frames.push(at(pop + (1 - pop) * u, start.x + dx * t, start.y + dy * t * t - lift * 4 * t * (1 - t), 1 - 0.55 * u * u, turn * Math.sin((u * Math.PI) / 2), u < 0.9 ? 1 : 1 - (u - 0.9) * 6));
  }
  return frames;
}

/** The chip: a file, and its type in small capitals when the name says one. */
function chip(ext: string): HTMLElement {
  const el = document.createElement('span');
  el.className = 'dl-fly';
  el.setAttribute('data-testid', 'dl-fly');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2H4.5A1.5 1.5 0 0 0 3 3.5v9A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V6zM9 2v4h4"/></svg>';
  if (ext) {
    const label = document.createElement('b');
    label.textContent = ext.toUpperCase();
    el.append(label);
  }
  return el;
}

/** One download's flight: the chip and the ghosts of it that trail behind. */
function fly(app: HTMLElement, start: Point, ext: string, delay: number, speed: number) {
  const { at: end, el } = landing(app, delay + (POP_MS + FLY_MS) * speed);
  const frames = path(start, end);
  const timing: KeyframeAnimationOptions = { duration: (POP_MS + FLY_MS) * speed, delay };
  const lead = chip(ext);
  // Faintest first, so each nearer ghost, and the chip itself, is drawn over it.
  for (const t of [...TRAIL].reverse()) {
    const ghost = chip(ext);
    ghost.className = 'dl-fly dl-trail';
    ghost.removeAttribute('data-testid');
    app.append(ghost);
    // A ghost waits out the pop unseen: it is only ever behind something in the air.
    const a = ghost.animate(
      frames.map((f) => ({ ...f, opacity: f.offset! <= POP_MS / (POP_MS + FLY_MS) ? 0 : Number(f.opacity) * t.opacity })),
      { ...timing, delay: delay + t.after * speed },
    );
    a.onfinish = a.oncancel = () => ghost.remove();
  }
  app.append(lead);
  const a = lead.animate(frames, timing);
  a.onfinish = () => {
    lead.remove();
    caught(app, el, end, speed);
  };
  a.oncancel = () => lead.remove();
}

/**
 * Play it for what has just started. `from` is a point in the window (the button that was
 * pressed on a page), when it is known. Returns false when there was nothing to draw on.
 */
export function flyToDownloads(from?: Point | null): boolean {
  const app = document.querySelector<HTMLElement>('.app');
  const files = started.slice(0, MOST);
  started = [];
  if (!app || typeof app.animate !== 'function') return false;
  const speed = Number(getComputedStyle(app).getPropertyValue('--speed')) || 1;
  if (app.getAttribute('data-motion') === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // Nothing flies; the rail still comes out to show the ring.
    landing(app, 0);
    return true;
  }
  const start = from ?? (pressed && performance.now() - pressed.at < PRESS_MS ? pressed : takeoff(app));
  (files.length ? files : [null]).forEach((d, i) => fly(app, start, d ? extOf(d.name) : '', i * BETWEEN_MS * speed, speed));
  return true;
}
