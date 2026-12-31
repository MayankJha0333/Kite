// A list that changes under you shows what happened: a new row rises in, a removed one fades
// out sideways, and the rest close up to fill its place (FLIP over the Web Animations API, as
// flip.ts does for the sidebar).
//
// Mark each row with `data-move="a key"` inside one container, and call the hook in the
// component that draws them. A card that holds rows may carry `data-move` too: its rows are
// then measured against it, so they do not travel twice. A container inside another one (a
// card with its own hook, in a sheet's body) keeps its rows to itself. The container must be positioned
// (`position: relative`): a removed row is put back there for the length of its exit. Whatever
// follows a marked thing (an "Add" button under the rows) glides with them, marked or not.

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { lastInputWasPointer, reduceMotion } from '../flip';
import { useKite } from '../store';
import { motionScale } from '../theme';

/** More rows than this changing at once is a different list, not a change to this one. */
const BULK = 12;
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
const TRAVEL = 'cubic-bezier(0.77, 0, 0.175, 1)';

/** The keys of the unmarked things that follow a row: they only ever move. */
const followers = new WeakMap<Element, string>();
let followerCount = 0;
const followerKey = (node: Element) => followers.get(node) ?? (followers.set(node, `~${++followerCount}`), followers.get(node)!);

interface Kept {
  node: HTMLElement;
  parent: HTMLElement | null;
  /** The nearest marked ancestor, by key. */
  owner: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where an element is laid out inside `root`, ignoring transforms on it and around it. */
function placeIn(root: HTMLElement, node: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (let n: HTMLElement | null = node; n && n !== root; n = n.offsetParent as HTMLElement | null) {
    x += n.offsetLeft;
    y += n.offsetTop;
  }
  return { x, y };
}

/** Puts a removed row back where it was, as a picture of itself: nothing can click it, focus it or find it. */
function ghost(root: HTMLElement, old: Kept, ms: number) {
  const node = old.node;
  for (const el of [node, ...node.querySelectorAll<HTMLElement>('*')]) {
    el.removeAttribute('data-testid');
    el.removeAttribute('data-move');
    el.removeAttribute('id');
    el.removeAttribute('autofocus');
  }
  node.inert = true;
  node.setAttribute('aria-hidden', 'true');
  node.dataset.ghost = '';
  const home = old.parent?.isConnected ? old.parent : root;
  Object.assign(node.style, { position: 'absolute', left: '0px', top: '0px', width: `${old.w}px`, height: `${old.h}px`, margin: '0', pointerEvents: 'none' });
  home.appendChild(node);
  const box = (node.offsetParent as HTMLElement | null) ?? root;
  const at = box === root ? { x: 0, y: 0 } : placeIn(root, box);
  node.style.left = `${old.x - at.x}px`;
  node.style.top = `${old.y - at.y}px`;
  const gone = node.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(16px)' }], { duration: ms, easing: EASE, fill: 'forwards' });
  gone.onfinish = gone.oncancel = () => node.remove();
}

/**
 * A card that changed height, drawn going from the old one to the new rather than snapping
 * there while its rows are still on their way. Only the drawing is clipped, never laid out.
 */
function resize(card: HTMLElement, from: number, to: number, ms: number) {
  const style = getComputedStyle(card);
  const round = `round ${style.borderRadius}`;
  if (to > from) {
    card.animate([{ clipPath: `inset(0 0 ${to - from}px 0 ${round})` }, { clipPath: `inset(0 0 0 0 ${round})` }], { duration: ms, easing: TRAVEL });
    return;
  }
  // Shorter: a blank sheet of the old height lies under it and draws up to meet it.
  const under = document.createElement('div');
  under.inert = true;
  under.setAttribute('aria-hidden', 'true');
  Object.assign(under.style, { position: 'absolute', left: `${card.offsetLeft}px`, top: `${card.offsetTop}px`, width: `${card.offsetWidth}px`, height: `${from}px`, borderRadius: style.borderRadius, background: style.backgroundColor, boxShadow: style.boxShadow, pointerEvents: 'none' });
  card.before(under);
  // The sheet wears the card's hairline and shadow meanwhile, so no edge is ruled across the rows still moving.
  card.animate([{ boxShadow: 'none' }, { boxShadow: 'none' }], { duration: ms });
  // (-2px keeps the hairline around the other three sides inside the clip.)
  const shrink = under.animate([{ clipPath: `inset(-2px -2px -2px -2px ${round})` }, { clipPath: `inset(-2px -2px ${from - to}px -2px ${round})` }], { duration: ms, easing: TRAVEL, fill: 'forwards' });
  shrink.onfinish = shrink.oncancel = () => under.remove();
}

/**
 * `resetKey` changing (a search, a filter, another scope) means the list is simply another
 * list: it is measured afresh and nothing moves.
 */
export function useListMotion(root: RefObject<HTMLElement | null>, resetKey: unknown = '') {
  const last = useRef<Map<string, Kept> | null>(null);
  const lastKey = useRef(resetKey);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) {
      last.current = null;
      return;
    }
    // Marks `el` as a list of its own. A child's effects run first, so an outer list sees the mark.
    el.dataset.moves = '';
    const measure = () => {
      const next = new Map<string, Kept>();
      const keep = (key: string, node: HTMLElement) => {
        const owner = node.parentElement?.closest<HTMLElement>('[data-move]')?.dataset.move ?? null;
        next.set(key, { node, parent: node.parentElement, owner, ...placeIn(el, node), w: node.offsetWidth, h: node.offsetHeight });
      };
      // Each parent's followers are found once, from its first row: a walk from every row grows with the square of the list.
      const walked = new Set<Element>();
      for (const node of el.querySelectorAll<HTMLElement>('[data-move]')) {
        const parent = node.parentElement!;
        // Another list's row: only that list knows when it changes, so one kept here would go stale.
        if (parent.closest('[data-moves]') !== el) continue;
        keep(node.dataset.move!, node);
        if (walked.has(parent)) continue;
        walked.add(parent);
        for (let n = node.nextElementSibling as HTMLElement | null; n; n = n.nextElementSibling as HTMLElement | null) {
          if (n.dataset.move === undefined && n.dataset.ghost === undefined) keep(followerKey(n), n);
        }
      }
      return next;
    };
    const before = last.current;
    const same = Object.is(lastKey.current, resetKey);
    lastKey.current = resetKey;
    last.current = null;
    // Nothing will move, so nothing is measured.
    if (reduceMotion()) return;
    if (!same) {
      // Another list. It is measured once the typing stops, for the next change to it.
      const t = setTimeout(() => (last.current = measure()), 250);
      return () => clearTimeout(t);
    }
    const next = measure();
    last.current = next;
    if (!before) return;
    const removed = [...before.keys()].filter((k) => !next.has(k) && !k.startsWith('~'));
    const added = [...next.keys()].filter((k) => !before.has(k) && !k.startsWith('~'));
    if (removed.length > BULK || added.length > BULK) return;
    const scale = motionScale(useKite.getState().s.settings);
    // A key press is answered sooner than a click.
    const [move, enter, exit] = (lastInputWasPointer() ? [240, 240, 140] : [150, 150, 100]).map((ms) => ms * scale);
    for (const [key, now] of next) {
      const old = before.get(key);
      // A row whose card is itself new or gone rides with the card.
      if (now.owner && !before.has(now.owner)) continue;
      if (!old) {
        if (key.startsWith('~')) continue;
        now.node.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: enter, easing: EASE });
        continue;
      }
      // A marked thing that holds marked rows is their card.
      if (Math.abs(old.h - now.h) >= 1 && now.node.querySelector('[data-move]')) resize(now.node, old.h, now.h, move);
      const from = old.owner ? before.get(old.owner) : undefined;
      const to = now.owner ? next.get(now.owner) : undefined;
      const dx = old.x - (from?.x ?? 0) - (now.x - (to?.x ?? 0));
      const dy = old.y - (from?.y ?? 0) - (now.y - (to?.y ?? 0));
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      now.node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: move, easing: TRAVEL });
    }
    for (const key of removed) {
      const old = before.get(key)!;
      // A card that went takes its rows with it.
      if (old.owner && !next.has(old.owner)) continue;
      // Drawn again under another parent (moved, not removed) or still on screen: nothing to show.
      if (!old.node.isConnected) ghost(el, old, exit);
    }
  });
}
