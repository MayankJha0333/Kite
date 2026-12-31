// Motion helpers every surface shares. The curves and times live in foundations.css (the
// --t-* and --ease-* tokens) and theme.ts (the springs); this file holds what a stylesheet
// cannot do alone: number the children of a group that arrives in turn, slide one highlight
// to whichever item is chosen, rest a page's loops when nobody is watching, and say whether
// the window plays its entrance.

import { useLayoutEffect, useRef, type CSSProperties, type DependencyList, type RefObject } from 'react';
import { isElectron } from './platform';

/**
 * The style for child `i` of a `[data-stagger]` group: it rises a beat after child `i - 1`
 * (foundations.css). Spread it into the child's `style`.
 */
export const stagger = (i: number): CSSProperties => ({ '--i': i }) as CSSProperties;

/**
 * Slides one highlight (a `.glider` element, drawn by the caller as the first child of
 * `container`) to sit exactly behind the child that matches `selector`. Where no child
 * matches, the highlight fades out and the next one it finds is taken without a slide.
 *
 * `container` must be the highlight's offset parent (position: relative) and, where the
 * list scrolls, the thing that scrolls: the highlight then scrolls with the items.
 * `deps` is everything that can change which item is chosen or where it lies.
 *
 * The first placement, and any placement under Reduce Motion, happens in one frame: the
 * slide is a CSS transition that `data-placed` switches on (foundations.css), and
 * motion.css leaves no transform transition when motion is reduced.
 */
export function useGlider<C extends HTMLElement>(container: RefObject<C | null>, selector: string, deps: DependencyList): RefObject<HTMLDivElement> {
  const glider = useRef<HTMLDivElement>(null!);
  useLayoutEffect(() => {
    const root = container.current;
    const el = glider.current;
    if (!root || !el) return;
    const place = () => {
      const target = root.querySelector<HTMLElement>(selector);
      if (!target) {
        delete el.dataset.placed;
        return;
      }
      // Laid-out places, not drawn ones: a surface that is still scaling in would otherwise put the highlight a little off.
      let x = 0;
      let y = 0;
      for (let n: HTMLElement | null = target; n && n !== root; n = n.offsetParent as HTMLElement | null) {
        x += n.offsetLeft;
        y += n.offsetTop;
      }
      el.style.width = `${target.offsetWidth}px`;
      el.style.height = `${target.offsetHeight}px`;
      el.style.transform = `translate(${x}px, ${y}px)`;
      if (el.dataset.placed === undefined) {
        // Not shown until now: take the place at once, then let later moves slide.
        void el.offsetWidth;
        el.dataset.placed = '';
      }
    };
    place();
    // The items can change size without the choice changing (the window, the text size).
    const watch = new ResizeObserver(place);
    watch.observe(root);
    return () => watch.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return glider;
}

/** With no pointer or key for this long, a page's loops rest. */
const IDLE_MS = 20_000;

/**
 * A loop keeps the screen being redrawn for as long as it runs, so it rests when nobody is
 * there to see it: after a while with no pointer or key, and while another app is in front.
 * Marks `page` with `data-ambient-idle` for its stylesheet to pause the loops under it.
 * Returns the way to stop watching.
 */
export function restWhenUnwatched(page: HTMLElement): () => void {
  let idle = 0;
  const rest = () => void (page.dataset.ambientIdle = '');
  const wake = () => {
    delete page.dataset.ambientIdle;
    window.clearTimeout(idle);
    idle = window.setTimeout(rest, IDLE_MS);
  };
  const away = (e: Event) => e.target === window && rest();
  const signs = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'focus'] as const;
  wake();
  signs.forEach((type) => window.addEventListener(type, wake, { passive: true }));
  window.addEventListener('blur', away);
  return () => {
    signs.forEach((type) => window.removeEventListener(type, wake));
    window.removeEventListener('blur', away);
    window.clearTimeout(idle);
    delete page.dataset.ambientIdle;
  };
}

/**
 * Whether the window plays its entrance at launch (`data-intro` on .app): always in the
 * desktop app; in a plain browser only when asked with `?intro=1`, so the simulated app that
 * the UI tests drive starts at rest unless a test is about the entrance.
 */
export const playsIntro = (): boolean => isElectron || new URLSearchParams(location.search).get('intro') === '1';
