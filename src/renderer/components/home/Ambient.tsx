// The home page's living background: three soft lights in the Space's own colours, drifting
// on long loops of their own and leaning a few pixels toward the pointer.
//
// Everything that moves is a transform on a layer already painted, so a frame costs compositing
// only (home.css). A home page is drawn only while its tab is the one on screen (Stage.tsx), so
// a hidden tab runs nothing; the loops start partway through, by the clock, so coming back does
// not show them starting over. StartPage draws none of it when Settings → ambient motion is off,
// motion is reduced, or the Space has a picture.
//
// A loop keeps the screen being redrawn for as long as it runs, so it rests when nobody is
// there to see it: after a while with no pointer or key, and while another app is in front
// (`data-ambient-idle` on the page, home.css). It carries on from where it stopped.

import { useEffect, useRef, useState } from 'react';

/** How far the lights lean, at most, and how much of that each one takes (the near ones more). */
const LEAN = 12;
const DEPTH = [1, 0.65, 0.4];
/** A soft, slightly overdamped spring: it follows the pointer late and never passes it. */
const STIFFNESS = 24;
const DAMPING = 11;
/** With no pointer or key for this long, the drift rests. */
const IDLE_MS = 20_000;

export function Ambient() {
  const root = useRef<HTMLDivElement>(null);
  const [since] = useState(() => performance.now() / 1000);

  useEffect(() => {
    const layers = [...root.current!.children] as HTMLElement[];
    const page = root.current!.parentElement!;
    let frame = 0;
    let at = 0;
    const pos = { x: 0, y: 0 };
    const speed = { x: 0, y: 0 };
    const to = { x: 0, y: 0 };
    const step = (now: number) => {
      const dt = Math.max(0, Math.min(0.032, (now - at) / 1000));
      at = now;
      for (const axis of ['x', 'y'] as const) {
        speed[axis] += (STIFFNESS * (to[axis] - pos[axis]) - DAMPING * speed[axis]) * dt;
        pos[axis] += speed[axis] * dt;
      }
      layers.forEach((l, i) => void (l.style.transform = `translate3d(${pos.x * DEPTH[i]}px, ${pos.y * DEPTH[i]}px, 0)`));
      // At rest: no more frames until the pointer moves again.
      const moving = Math.abs(to.x - pos.x) + Math.abs(to.y - pos.y) + Math.abs(speed.x) + Math.abs(speed.y) > 0.2;
      frame = moving ? requestAnimationFrame(step) : 0;
    };
    const move = (e: PointerEvent) => {
      const r = page.getBoundingClientRect();
      to.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1)) * LEAN;
      to.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1)) * LEAN;
      if (frame) return;
      at = performance.now();
      frame = requestAnimationFrame(step);
    };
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
    page.addEventListener('pointermove', move);
    signs.forEach((type) => window.addEventListener(type, wake, { passive: true }));
    window.addEventListener('blur', away);
    return () => {
      page.removeEventListener('pointermove', move);
      signs.forEach((type) => window.removeEventListener(type, wake));
      window.removeEventListener('blur', away);
      window.clearTimeout(idle);
      delete page.dataset.ambientIdle;
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="ambient" ref={root} aria-hidden="true" data-testid="ambient">
      {DEPTH.map((_, i) => (
        <div key={i} className="ambient-lean">
          <div className="ambient-glow" data-ambient style={{ animationDelay: `-${since}s` }} />
        </div>
      ))}
    </div>
  );
}
