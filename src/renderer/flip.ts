// The sidebar is a physical list: when a row changes place (pinned, unpinned, moved,
// dropped, or the rows above it close), it glides there instead of teleporting.
//
// FLIP over the Web Animations API: remember where every `[data-flip]` element rests,
// look again after React commits, and animate the difference away. A row that moves
// again mid-flight carries on from where it is on screen (interruptible, no jump).
// Nothing here runs under Reduce Motion or while a drag is in progress (drag draws its
// own ghost).
//
// Three kinds of movement, timed differently:
// - a reorder (the same rows in a new order: pinning, unpinning, a drop) travels across
//   the list, easing both ways;
// - making or closing room (a tab closed, a folder opened) answers at once and lands
//   softly, like everything else that responds to the pointer;
// - arriving and leaving: the rows below make room and the new row drops into the gap with a
//   soft light crossing it once, a new Favorite pops in, and a closed row slides off toward
//   the sidebar's edge (a copy of it does: the row itself is already gone) while the rest close
//   up on a spring a beat later, so one is seen to cause the other.

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useKite } from './store';
import { useExit } from './components/Sheet';
import { SPRING_VARS, motionScale } from './theme';

// The same curves and times as --ease-in-out / --t-move and --ease-out / --t-pop in
// foundations.css (the Web Animations API cannot read them from there).
const TRAVEL = { easing: 'cubic-bezier(0.77, 0, 0.175, 1)', ms: 280 };
const SETTLE = { easing: 'cubic-bezier(0.23, 1, 0.32, 1)', ms: 180 };
/** A new row: how long it takes to land, how soon it shows, and how long it waits for the rows below to start making room. */
const LAND = { ms: 280, fadeMs: 140, wait: 60, drop: 14, scale: 0.94 };
/** A closed row: how long it takes to go, how far toward the sidebar's edge, and the beat before the others follow. */
const LEAVE = { ms: 200, slide: 28, scale: 0.9, beat: 60, easing: 'cubic-bezier(0, 0, 0.58, 1)' };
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

/** How far a row may start from its place when it makes room: three of the list's rows. One distance for everything in a pass. */
const settleReach = (list: HTMLElement) => SETTLE_REACH * (list.querySelector<HTMLElement>('.row:not(.new-tab)')?.offsetHeight || 28);

/**
 * Folding a list away (a folder, the Pinned section), the mirror of the reveal it has when it opens: its rows stay drawn a
 * little longer, out of the flow (see [data-leaving] in sidebar.css), and fold up under what is above as the rows below close up
 * (the same distance, time and curve, so the fold's edge and the first row below stay together). Beyond the glide's reach the
 * rows are simply gone, as the rows below are not tracked from further than that. Reduced motion has no such time.
 * Put `ref` on the container, draw it while `drawn`, and set `data-leaving` on it while `folding`.
 */
export function useFold<T extends HTMLElement>(open: boolean) {
  const [kept] = useExit(open);
  const drawn = open || (kept && !reduceMotion());
  const folding = !open && drawn;
  const ref = useRef<T>(null);
  const hiding = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const body = ref.current;
    if (folding && body) {
      const h = body.offsetHeight;
      const edge = Math.min(h, settleReach(body.closest<HTMLElement>('.sb-scroll') ?? body));
      hiding.current = body.animate([{ clipPath: `inset(0 0 ${h - edge}px 0)` }, { clipPath: `inset(0 0 ${h}px 0)` }], { duration: SETTLE.ms * speed(), easing: SETTLE.easing, fill: 'forwards' });
    } else if (open && hiding.current && (hiding.current.effect as KeyframeEffect | null)?.target === body) {
      // Opened again before it finished folding: it unfolds from where it is.
      const a = hiding.current;
      a.onfinish = () => a.cancel();
      a.reverse();
    }
    if (!drawn) {
      hiding.current?.cancel();
      hiding.current = null;
    }
  }, [folding, open, drawn]);
  return { ref, drawn, folding };
}

/** Whether the last input was the pointer (or the trackpad): what a key starts is over sooner. */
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

/** A -1 or 1: which way the sidebar's edge lies. */
const edgeSide = () => (useKite.getState().s.settings.sidebarSide === 'right' ? 1 : -1);

/** Where a row rested when last measured, and the element that was drawn there. */
interface Rest {
  left: number;
  top: number;
  width: number;
  height: number;
  node: HTMLElement;
}

/** What a copy of a row must not carry: it is a picture, not a row anything can find, name or reach. */
const UNCOPIED = /^(data-(?!tone|open)|aria-|role$|title$|tabindex$|id$)/;

/**
 * A row that has gone leaves as a picture of itself, laid where it was, beneath the rows that
 * close up over it. React has already let the element go, so a copy of it is drawn and removed.
 */
function ghost(root: HTMLElement, was: Rest, k: number) {
  const copy = was.node.cloneNode(true) as HTMLElement;
  for (const n of [copy, ...copy.querySelectorAll('*')]) for (const a of [...n.attributes]) if (UNCOPIED.test(a.name)) n.removeAttribute(a.name);
  if (was.node.hasAttribute('data-active')) copy.setAttribute('data-ghost-active', '');
  // Its words are drawn by the stylesheet, so a search of the sidebar's text does not find a row that has gone.
  for (const t of copy.querySelectorAll<HTMLElement>('.row-title')) {
    t.dataset.text = t.textContent ?? '';
    t.textContent = '';
  }
  copy.classList.add('row-ghost');
  copy.setAttribute('aria-hidden', 'true');
  copy.setAttribute('inert', '');
  Object.assign(copy.style, { left: `${was.left}px`, top: `${was.top}px`, width: `${was.width}px`, height: `${was.height}px` });
  // Closing tab after tab empties the same slot again and again: only the latest is drawn leaving it.
  root.querySelectorAll<HTMLElement>(':scope > .row-ghost').forEach((g) => g.style.left === copy.style.left && g.style.top === copy.style.top && g.remove());
  root.appendChild(copy);
  // It stays solid for the first half of the way, so it is seen to go somewhere.
  const a = copy.animate([{ opacity: 1, transform: 'none' }, { opacity: 0.7, offset: 0.45 }, { opacity: 0, transform: `translateX(${edgeSide() * LEAVE.slide}px) scale(${LEAVE.scale})` }], { duration: LEAVE.ms * k, easing: LEAVE.easing, fill: 'forwards' });
  a.onfinish = a.oncancel = () => copy.remove();
}

/**
 * A new row drops into the gap the rows below have opened for it, a little past its place and
 * back, and a soft light crosses it once (see [data-landed] in sidebar.css). The drop is a
 * 'flip' like any glide, so another change mid-fall carries on from where it is; the fade is
 * its own animation, so that change does not cut it short.
 */
function land(node: HTMLElement, k: number) {
  const delay = LAND.wait * k;
  const fall = node.animate([{ transform: `translateY(${-LAND.drop}px) scale(${LAND.scale})` }, { transform: 'none' }], { duration: LAND.ms * k, delay, easing: SPRING_VARS['--spring-springy'], fill: 'backwards' });
  fall.id = 'flip';
  node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: LAND.fadeMs * k, delay, easing: SETTLE.easing, fill: 'backwards' });
  node.dataset.landed = '';
  const swept = (e: AnimationEvent) => {
    if (e.animationName !== 'row-sweep') return;
    delete node.dataset.landed;
    node.removeEventListener('animationend', swept);
  };
  node.addEventListener('animationend', swept);
}

export function useFlip(root: RefObject<HTMLElement | null>, resetKey: unknown) {
  const last = useRef<Map<string, Rest>>(new Map());
  const lastKey = useRef(resetKey);
  const lastRoot = useRef<HTMLElement | null>(null);
  /** Rows of a fold in progress, by the element that was remembered: a row drawn afresh under the same key (the fold has ended, and it opens again) is new. */
  const folding = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const next = new Map<string, Rest>();
    // Rows of a folder (or the Pinned section) that is folding away are still drawn for its exit but are already gone as far as the list goes:
    // they keep the place they were remembered at, so a folder opened again mid-exit has nothing new to reveal.
    const leaving = (n: HTMLElement) => !!n.closest('[data-leaving]');
    folding.current.forEach((n, key) => n.isConnected || (folding.current.delete(key), last.current.delete(key)));
    const known = (n: HTMLElement) => last.current.has(n.dataset.flip!) && (folding.current.get(n.dataset.flip!) ?? n) === n;
    const all = el.querySelectorAll<HTMLElement>('[data-flip]');
    const nodes = [...all].filter((n) => !leaving(n));
    const stillFolding = new Map<string, HTMLElement>();
    all.forEach((n) => {
      const key = n.dataset.flip!;
      if (!leaving(n) || !known(n)) return;
      next.set(key, last.current.get(key)!);
      stillFolding.set(key, n);
    });
    folding.current = stillFolding;
    // Mid-drag the list is rearranged for the pointer (drop zones open, the dragged row
    // is a ghost): nothing measured then is a real resting place, so it is neither
    // animated nor remembered. After the drop, rows glide from where they were before it.
    if (document.body.classList.contains('dragging')) return;
    // Also afresh when the list itself is new (back from a tool in the rail): what came and went meanwhile is not news.
    const fresh = lastKey.current !== resetKey || lastRoot.current !== el || last.current.size === 0;
    lastKey.current = resetKey;
    lastRoot.current = el;
    if (fresh) el.querySelectorAll(':scope > .row-ghost').forEach((n) => n.remove());
    const still = reduceMotion();
    const k = speed();
    // The same rows as before, only rearranged? Then this is a reorder.
    const reorder = nodes.length === last.current.size && nodes.every(known);
    // A drop is the pointer answering: the dropped row settles, and so do the neighbours making room for it.
    const dropping = dropFrom.size > 0;
    const glide = reorder && !dropping ? TRAVEL : SETTLE;
    // Everything that makes room in this pass starts the same distance away, whatever its own height, so the divider,
    // New Tab and the rows keep their spacing all the way.
    const reach = settleReach(el);
    // A folder that has just opened: its rows were not there at all, so the container is
    // revealed once, in step with the rows below it making way, not row by row over them.
    const revealed = new Set<Element>();
    const newFolderBody = (node: HTMLElement): HTMLElement | null => {
      // The Pinned section opening again: everything in it is new.
      const pinned = node.closest<HTMLElement>('.sb-section[aria-label="Pinned"]');
      if (pinned && [...pinned.querySelectorAll<HTMLElement>('[data-flip]')].every((r) => !known(r))) return pinned;
      let found: HTMLElement | null = null;
      for (let c = node.closest<HTMLElement>('.folder-children'); c; c = c.parentElement?.closest<HTMLElement>('.folder-children') ?? null) {
        const head = c.parentElement?.querySelector<HTMLElement>(':scope > .folder-row');
        const rows = c.querySelectorAll<HTMLElement>('[data-flip]');
        if (head && known(head) && [...rows].every((r) => !known(r))) found = c;
      }
      return found;
    };
    const band = { top: el.scrollTop, bottom: el.scrollTop + el.clientHeight };
    const offscreen = (a: number, b: number, h: number) => (a + h < band.top || a > band.bottom) && (b + h < band.top || b > band.bottom);
    // Rows that have gone for good: not after a drop (the drag drew its own movement), and not a row only drawn elsewhere now.
    const drawnNow = new Set([...all].map((n) => n.dataset.flip));
    const gone = fresh || still || dropping ? [] : [...last.current].filter(([key, was]) => !drawnNow.has(key) && !was.node.isConnected && was.node.matches('.row:not(.new-tab), .fav') && !offscreen(was.top, was.top, was.height));
    nodes.forEach((node) => {
      const key = node.dataset.flip!;
      // Resting places are compared, inside the list (root is their offset parent: see
      // .sb-scroll). So the list moving, scrolling, or sliding in with its Space is not
      // mistaken for every row moving, and a render that changes nothing leaves a glide
      // in flight alone.
      const at = placeIn(el, node);
      next.set(key, { ...at, width: node.offsetWidth, height: node.offsetHeight, node });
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
      const before = known(node) ? last.current.get(key) : undefined;
      // A new Favorite, or a tab just made one, pops into its tile.
      if (node.classList.contains('fav') && !before?.node.classList.contains('fav')) {
        node.animate([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'none' }], { duration: parseFloat(SPRING_VARS['--spring-springy-dur']) * k, easing: SPRING_VARS['--spring-springy'] });
        return;
      }
      if (!before) {
        // A folder's rows are revealed whoever opened it: the rows below make way for them either way.
        const body = newFolderBody(node);
        if (body) {
          if (!revealed.has(body)) {
            revealed.add(body);
            // The rows below start at most `reach` above their place, so the reveal starts that far above the end too: its edge and the
            // first row below stay together (a body taller than that shows its first rows at once, as the rows below are not tracked further).
            const h = body.offsetHeight;
            body.animate([{ clipPath: `inset(0 0 ${Math.min(h, reach)}px 0)` }, { clipPath: 'inset(0 0 0 0)' }], { duration: SETTLE.ms * k, easing: SETTLE.easing });
          }
          return;
        }
        // Only a row that is news lands: a drop has drawn its own movement, and a hint just appears.
        if (node.classList.contains('row') && !dropping) land(node, k);
        else node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: LAND.fadeMs * k, easing: SETTLE.easing });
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
      // Closing up over a row that has gone waits a beat for it to move off, then springs shut. A row already on its way does not stop to wait.
      const after = gone.length > 0 && !reorder;
      const timing = after
        ? { duration: parseFloat(SPRING_VARS['--spring-firm-dur']) * k, easing: SPRING_VARS['--spring-firm'], delay: held.x || held.y ? 0 : LEAVE.beat * k, fill: 'backwards' as const }
        : { duration: glide.ms * k, easing: glide.easing };
      const a = node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], timing);
      a.id = 'flip';
      // A row crossing the list in a reorder passes over its neighbours, not through them (see .row[data-flying]).
      if (reorder && Math.abs(dy) > node.offsetHeight * FLY_ROWS) lift(node, a);
    });
    gone.forEach(([, was]) => ghost(el, was, k));
    dropFrom.clear();
    last.current = next;
  });
}
