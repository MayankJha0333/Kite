// Things on the home page that are added, removed or closed up: a new one arrives, a removed
// one fades where it was, and the rest glide into the room.
//
// The change itself happens at once (the state, Undo and the keyboard never wait). What fades
// is a copy of the removed element, which nothing can click, focus or read.

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useKite } from '../../store';
import { motionScale } from '../../theme';
import { reduceMotion } from '../../flip';

// --ease-out, --t-settle and --t-exit (the Web Animations API cannot read them from the stylesheet).
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
const SETTLE_MS = 240;
const EXIT_MS = 140;

interface Seen {
  node: HTMLElement;
  parent: HTMLElement;
  left: number;
  top: number;
  width: number;
  height: number;
}

function leaveGhost(was: Seen, ms: number) {
  if (!was.parent.isConnected) return;
  const ghost = was.node.cloneNode(true) as HTMLElement;
  for (const el of [ghost, ...ghost.querySelectorAll<HTMLElement>('*')]) {
    el.removeAttribute('data-testid');
    el.removeAttribute('data-fav-id');
    el.removeAttribute('id');
  }
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  ghost.dataset.ghost = '';
  Object.assign(ghost.style, { position: 'absolute', left: `${was.left}px`, top: `${was.top}px`, width: `${was.width}px`, height: `${was.height}px`, margin: '0', pointerEvents: 'none' });
  was.parent.append(ghost);
  const gone = ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.92)' }], { duration: ms, easing: EASE, fill: 'forwards' });
  gone.onfinish = gone.oncancel = () => ghost.remove();
}

/**
 * Watches the `selector` elements under `root`, told apart by their `data-key`. Their parent
 * must be positioned. `resetKey` changing (another Space) is a different list, not a change to
 * this one. `arrive`: whether a new one is animated here (widgets bring their own, in home.css).
 */
export function useListMotion(root: RefObject<HTMLElement | null>, selector: string, resetKey: unknown, arrive: boolean) {
  const last = useRef<{ key: unknown; items: Map<string, Seen> } | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return void (last.current = null);
    const items = new Map<string, Seen>();
    for (const node of el.querySelectorAll<HTMLElement>(selector)) {
      if (node.dataset.ghost !== undefined) continue;
      items.set(node.dataset.key!, { node, parent: node.parentElement!, left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight });
    }
    const before = last.current;
    last.current = { key: resetKey, items };
    if (!before || before.key !== resetKey || reduceMotion()) return;
    // Only a change of members or of their order moves anything: a resized window must not trail.
    if ([...before.items.keys()].join('\n') === [...items.keys()].join('\n')) return;
    const k = motionScale(useKite.getState().s.settings);
    before.items.forEach((was, key) => void (items.has(key) || leaveGhost(was, EXIT_MS * k)));
    items.forEach((now, key) => {
      const was = before.items.get(key);
      if (!was) {
        if (arrive) now.node.animate([{ opacity: 0, transform: 'scale(0.94)' }, { opacity: 1, transform: 'none' }], { duration: SETTLE_MS * k, easing: EASE });
        return;
      }
      // Carry on from where a glide still playing has it.
      const running = now.node.getAnimations().filter((a) => a.id === 'home-glide');
      const held = running.length ? new DOMMatrixReadOnly(getComputedStyle(now.node).transform) : null;
      const dx = was.left - now.left + (held?.m41 ?? 0);
      const dy = was.top - now.top + (held?.m42 ?? 0);
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      running.forEach((a) => a.cancel());
      now.node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: SETTLE_MS * k, easing: EASE }).id = 'home-glide';
    });
  });
}
