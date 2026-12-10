// The home page's column when Customize opens or closes. The page card makes room for the panel
// at once (a card never animates its width), and the column would jump with it; this plays the
// jump backwards so the column glides to its new place as the panel arrives.

import { useLayoutEffect, useRef, type RefObject } from 'react';

const movers = ['.start-inner', '.start-customize'];

export function useCustomizeGlide(root: RefObject<HTMLElement | null>, customizing: boolean) {
  const lefts = useRef<number[] | null>(null);
  const was = useRef(customizing);

  /** How far a glide in progress has already carried an element (0 when none). */
  const carried = (sel: string) => {
    const el = root.current?.querySelector(sel);
    return el ? new DOMMatrix(getComputedStyle(el).transform).m41 : 0;
  };
  /** Where each element sits in the layout, whatever glide is running. */
  const measure = () => movers.map((sel) => (root.current?.querySelector(sel)?.getBoundingClientRect().left ?? 0) - carried(sel));

  // Where the column sits now, kept current across window resizes so a toggle compares like with like.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    lefts.current = measure();
    const ro = new ResizeObserver(() => void (lefts.current = measure()));
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (was.current === customizing) return;
    was.current = customizing;
    const el = root.current;
    const before = lefts.current;
    lefts.current = measure();
    if (!el || !before) return;
    const app = el.closest('.app');
    if (!app || app.matches("[data-motion='reduced']") || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const style = getComputedStyle(app);
    const speed = parseFloat(style.getPropertyValue('--speed')) || 1;
    const easing = style.getPropertyValue('--ease-out').trim() || 'cubic-bezier(0.23, 1, 0.32, 1)';
    movers.forEach((sel, i) => {
      const dx = before[i] + carried(sel) - lefts.current![i];
      if (Math.abs(dx) < 1) return;
      el.querySelector(sel)?.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 240 * speed, easing });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customizing]);
}
