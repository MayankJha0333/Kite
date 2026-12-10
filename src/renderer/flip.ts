// The sidebar is a physical list: when a row changes place (pinned, unpinned, moved,
// dropped, or the rows above it close), it glides there instead of teleporting.
//
// FLIP over the Web Animations API: remember where every `[data-flip]` element rests,
// look again after React commits, and animate the difference away. A row that moves
// again mid-flight carries on from where it is on screen (interruptible, no jump).
// Nothing here runs under Reduce Motion or while a drag is in progress (drag draws its
// own ghost).
//
// Two kinds of movement, timed differently:
// - a reorder (the same rows in a new order: pinning, unpinning, a drop) travels across
//   the list, easing both ways;
// - making or closing room (a tab closed, a folder opened) answers at once and lands
//   softly, like everything else that responds to the pointer.
// A row that is new fades in only when the pointer made it; from the keyboard it is
// simply there.

import { useLayoutEffect, useReducer, useRef, type RefObject } from 'react';
import { useKite } from './store';
import { motionScale } from './theme';

// The same curves and times as --ease-in-out / --t-move and --ease-out / --t-pop in
// foundations.css (the Web Animations API cannot read them from there).
const TRAVEL = { easing: 'cubic-bezier(0.77, 0, 0.175, 1)', ms: 280 };
const SETTLE = { easing: 'cubic-bezier(0.23, 1, 0.32, 1)', ms: 180 };
const ENTER_MS = 160;
/** A closing folder or a closed tab shifts rows below it by one row's height times this at most; the rest settle from that close. */
const SETTLE_REACH = 3;
/** A row that crosses more than this many of its own heights in a reorder rides above its neighbours. */
const FLY_ROWS = 1.5;

/** Whether the last thing the user did was with the pointer (not a key). */
let byPointer = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (byPointer = true), true);
  window.addEventListener('wheel', () => (byPointer = true), true); // the two-finger swipe between Spaces
  window.addEventListener('keydown', () => (byPointer = false), true);
}

/** Where a dropped row starts its glide: under the drag ghost it was let go from, not in its old slot. */
const dropFrom = new Map<string, DOMRect>();
export function glideFromRect(key: string, rect: DOMRect) {
  dropFrom.set(key, rect);
  // Dropped where nothing re-renders (the same place): do not let it colour a later change.
  setTimeout(() => dropFrom.delete(key), 100);
}

/** Closing a folder: its rows fold up under the folder's own row, the mirror of the reveal when it opens. */
export function hideFolderBody(body: HTMLElement): Animation {
  return body.animate([{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(0 0 100% 0)' }], { duration: Math.round(140 * speed()), easing: SETTLE.easing, fill: 'forwards' });
}

/** Ask the list to look again: a change that React makes below the list's own render (a folder's rows leaving after their exit). */
const wanting = new Set<() => void>();
export const requestFlip = () => wanting.forEach((w) => w());

/** Whether the last input was the pointer (or the trackpad): a Space switch from the keyboard does not slide. */
export const lastInputWasPointer = () => byPointer;

export function reduceMotion(): boolean {
  if (useKite.getState().s.settings.reduceMotion) return true;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** How fast the user asked animations to run (Settings → Motion). */
function speed(): number {
  return motionScale(useKite.getState().s.settings);
}

/**
 * Keep the `[data-flip]` elements under `root` in motion across re-renders.
 * `resetKey` changing (another Space) measures afresh without animating anything:
 * that change already has its own transition.
 */
/** Where an element is laid out inside `root`, ignoring any transform on it or around it and how far the list is scrolled. */
function placeIn(root: HTMLElement, node: HTMLElement): { left: number; top: number } {
  let left = 0;
  let top = 0;
  for (let n: HTMLElement | null = node; n && n !== root; n = n.offsetParent as HTMLElement | null) {
    left += n.offsetLeft;
    top += n.offsetTop;
  }
  return { left, top };
}

/** Mark a row as travelling over the others until its glide is over (a glide that replaces it keeps the mark). */
function lift(node: HTMLElement, a: Animation) {
  node.dataset.flying = '';
  const done = () => {
    if (!node.getAnimations().some((x) => x.id === 'flip')) delete node.dataset.flying;
  };
  a.onfinish = a.oncancel = done;
}

/** How far a glide in flight currently holds the element from its resting place. */
function inFlight(node: HTMLElement): { x: number; y: number } {
  if (!node.getAnimations().some((a) => a.id === 'flip')) return { x: 0, y: 0 };
  const t = getComputedStyle(node).transform;
  if (!t || t === 'none') return { x: 0, y: 0 };
  const m = new DOMMatrixReadOnly(t);
  return { x: m.m41, y: m.m42 };
}

export function useFlip(root: RefObject<HTMLElement | null>, resetKey: unknown) {
  const last = useRef<Map<string, { left: number; top: number }>>(new Map());
  const lastKey = useRef(resetKey);
  const [, ask] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    wanting.add(ask);
    return () => void wanting.delete(ask);
  }, []);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const next = new Map<string, { left: number; top: number }>();
    // Rows of a folder that is closing are still drawn for its exit but are already gone as far as the list goes:
    // they keep the place they were remembered at, so a folder opened again mid-exit has nothing new to reveal.
    const leaving = (n: HTMLElement) => !!n.closest('.folder-children[data-leaving]');
    const all = el.querySelectorAll<HTMLElement>('[data-flip]');
    const nodes = [...all].filter((n) => !leaving(n));
    all.forEach((n) => leaving(n) && last.current.has(n.dataset.flip!) && next.set(n.dataset.flip!, last.current.get(n.dataset.flip!)!));
    // Mid-drag the list is rearranged for the pointer (drop zones open, the dragged row
    // is a ghost): nothing measured then is a real resting place, so it is neither
    // animated nor remembered. After the drop, rows glide from where they were before it.
    if (document.body.classList.contains('dragging')) return;
    const fresh = lastKey.current !== resetKey || last.current.size === 0;
    lastKey.current = resetKey;
    const still = reduceMotion();
    const k = speed();
    // The same rows as before, only rearranged? Then this is a reorder.
    const reorder = nodes.length === last.current.size && nodes.every((n) => last.current.has(n.dataset.flip!));
    // A drop is the pointer answering: the dropped row settles, and so do the neighbours making room for it.
    const dropping = dropFrom.size > 0;
    const glide = reorder && !dropping ? TRAVEL : SETTLE;
    // Everything that makes room in this pass starts the same distance away, whatever its own height, so the divider,
    // New Tab and the rows keep their spacing all the way.
    const reach = SETTLE_REACH * (el.querySelector<HTMLElement>('.row:not(.new-tab)')?.offsetHeight || 28);
    // A folder that has just opened: its rows were not there at all, so the container is
    // revealed once, in step with the rows below it making way, not row by row over them.
    const revealed = new Set<Element>();
    const newFolderBody = (node: HTMLElement): HTMLElement | null => {
      let found: HTMLElement | null = null;
      for (let c = node.closest<HTMLElement>('.folder-children'); c; c = c.parentElement?.closest<HTMLElement>('.folder-children') ?? null) {
        const head = c.parentElement?.querySelector<HTMLElement>(':scope > .folder-row');
        const rows = c.querySelectorAll<HTMLElement>('[data-flip]');
        if (head && last.current.has(head.dataset.flip!) && [...rows].every((r) => !last.current.has(r.dataset.flip!))) found = c;
      }
      return found;
    };
    const band = { top: el.scrollTop, bottom: el.scrollTop + el.clientHeight };
    const offscreen = (a: number, b: number, h: number) => (a + h < band.top || a > band.bottom) && (b + h < band.top || b > band.bottom);
    nodes.forEach((node) => {
      const key = node.dataset.flip!;
      // Resting places are compared, inside the list (root is their offset parent: see
      // .sb-scroll). So the list moving, scrolling, or sliding in with its Space is not
      // mistaken for every row moving, and a render that changes nothing leaves a glide
      // in flight alone.
      const at = placeIn(el, node);
      next.set(key, at);
      const from = dropFrom.get(key);
      if (fresh || still) return;
      if (from) {
        // Let go of a row: it settles from under the pointer into its place.
        const r = node.getBoundingClientRect();
        node.getAnimations().forEach((a) => a.id === 'flip' && a.cancel());
        const a = node.animate([{ transform: `translate(${from.left - r.left}px, ${from.top - r.top}px)` }, { transform: 'none' }], { duration: SETTLE.ms * k, easing: SETTLE.easing });
        a.id = 'flip';
        lift(node, a);
        return;
      }
      const before = last.current.get(key);
      if (!before) {
        // A folder's rows are revealed whoever opened it: the rows below make way for them either way.
        const body = newFolderBody(node);
        if (body) {
          if (!revealed.has(body)) {
            revealed.add(body);
            body.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: SETTLE.ms * k, easing: SETTLE.easing });
          }
          return;
        }
        // A row the pointer just made settles in; one made from the keyboard is simply there.
        if (!byPointer) return;
        node.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: ENTER_MS * k, easing: SETTLE.easing });
        return;
      }
      if (Math.abs(before.left - at.left) < 1 && Math.abs(before.top - at.top) < 1) return;
      // Rows nowhere near the viewport, before or after, have nothing to show.
      if (offscreen(before.top, at.top, node.offsetHeight)) return;
      // Replace any glide still playing: the new one starts from where the row is on
      // screen right now, so a second change carries on without a jump.
      const held = inFlight(node);
      let dx = before.left + held.x - at.left;
      let dy = before.top + held.y - at.top;
      // Making room is a short nudge: rows shifted by a long list closing settle from a few rows away, not from off screen.
      if (glide === SETTLE && !dropping) {
        dy = Math.sign(dy) * Math.min(Math.abs(dy), reach);
        dx = Math.sign(dx) * Math.min(Math.abs(dx), reach);
      }
      node.getAnimations().forEach((a) => a.id === 'flip' && a.cancel());
      delete node.dataset.flying;
      const a = node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: glide.ms * k, easing: glide.easing });
      a.id = 'flip';
      // A row crossing the list in a reorder passes over its neighbours, not through them (see .row[data-flying]).
      if (reorder && Math.abs(dy) > node.offsetHeight * FLY_ROWS) lift(node, a);
    });
    dropFrom.clear();
    last.current = next;
  });
}
