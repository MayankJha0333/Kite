import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ARC_SPRINGS, springDuration, springEasing } from '@shared/designTokens';
import { activeItemId } from '@shared/ops';
import { useKite, setUi, type Toast } from '../store';
import { motionScale } from '../theme';

/** After the pointer leaves a toast (or the window comes back), it stays at least this long. */
const GRACE_MS = 1200;
/** If the exit cannot play (a hidden window draws nothing), the toast is removed after this. */
const EXIT_FALLBACK_MS = 400;
/** How the others move over when a toast arrives or goes. */
const GLIDE = { ms: springDuration(ARC_SPRINGS.firm), easing: springEasing(ARC_SPRINGS.firm, 48) };

const leave = (id: number) => setUi((u) => ({ toasts: u.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
const remove = (id: number) => setUi((u) => ({ toasts: u.toasts.filter((t) => t.id !== id || !t.leaving) }));

/** True while the window cannot be seen (minimized, hidden, another tab of a browser in web mode). */
function useHidden() {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return hidden;
}

function ToastItem({ t, hidden }: { t: Toast; hidden: boolean }) {
  // Under the pointer or holding keyboard focus: someone is reading it or about to act on it.
  const [held, setHeld] = useState(false);
  const left = useRef(t.ms);
  const line = useRef<HTMLSpanElement>(null);

  // Shown again (the same message, or a new one in its place): the clock starts over.
  useEffect(() => {
    left.current = t.ms;
  }, [t.shown, t.ms]);

  // The clock only runs while the toast can be read and nobody is on it.
  useEffect(() => {
    if (t.leaving || held || hidden) return;
    const started = performance.now();
    const timer = setTimeout(() => leave(t.id), left.current);
    // The line drains in step with the clock and is paused with it. Real time, so no speed setting.
    line.current?.getAnimations().forEach((a) => a.cancel());
    const drain = line.current?.animate([{ transform: `scaleX(${Math.min(1, left.current / t.ms)})` }, { transform: 'scaleX(0)' }], { duration: left.current, fill: 'forwards' });
    return () => {
      drain?.pause();
      clearTimeout(timer);
      left.current = Math.max(GRACE_MS, left.current - (performance.now() - started));
    };
  }, [t.id, t.shown, t.leaving, held, hidden]);

  useEffect(() => {
    if (!t.leaving) return;
    const timer = setTimeout(() => remove(t.id), EXIT_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [t.id, t.leaving]);

  return (
    <div
      className="toast"
      data-testid="toast"
      data-toast-id={t.id}
      data-leaving={t.leaving || undefined}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      onTransitionEnd={(e) => t.leaving && e.target === e.currentTarget && e.propertyName === 'opacity' && remove(t.id)}
    >
      <span className="toast-text">{t.text}</span>
      {t.action && (
        <button
          className="toast-action"
          onClick={() => {
            t.action!();
            leave(t.id);
          }}
        >
          {t.actionLabel}
        </button>
      )}
      <button className="toast-close" aria-label="Dismiss" onClick={() => leave(t.id)}>
        <X size={12} aria-hidden="true" />
      </button>
      <span ref={line} className="toast-time" aria-hidden="true" />
    </div>
  );
}

/** `full`: a window with no sidebar (the little window), so the stack centres on the whole window. */
export function Toasts({ full = false }: { full?: boolean }) {
  const toasts = useKite((st) => st.ui.toasts);
  // Centered on the page, not on the window: the stack keeps clear of the sidebar.
  const sidebar = useKite((st) => (st.s.settings.sidebarCollapsed ? 0 : st.s.settings.sidebarWidth));
  const side = useKite((st) => st.s.settings.sidebarSide);
  const onNote = useKite((st) => st.s.items[activeItemId(st.s) ?? '']?.kind === 'note');
  // A sheet that dims the window keeps its buttons along the bottom edge, exactly where a toast would land.
  const onSheet = useKite((st) => !!st.ui.panel && !['settings', 'downloads', 'welcome', 'customize'].includes(st.ui.panel));
  const hidden = useHidden();
  // When a toast arrives or goes, the others settle into their new places instead of hopping.
  const root = useRef<HTMLDivElement>(null);
  const tops = useRef(new Map<number, number>());
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const settings = useKite.getState().s.settings;
    const still = settings.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const next = new Map<number, number>();
    el.querySelectorAll<HTMLElement>('[data-toast-id]').forEach((n) => {
      const id = Number(n.dataset.toastId);
      // The stack hangs from the bottom, so its own top moves too: measure from the window's frame.
      const top = el.offsetTop + n.offsetTop;
      const was = tops.current.get(id);
      next.set(id, top);
      // `translate` (not `transform`) so it adds to the entrance's own transform.
      if (!still && was !== undefined) {
        // A glide still running starts the next one from where the toast is drawn, so it never hops.
        const gliding = n.getAnimations().filter((a) => a.id === 'toast-flip');
        const cur = gliding.length ? parseFloat(getComputedStyle(n).translate.split(' ')[1] ?? '0') || 0 : 0;
        gliding.forEach((a) => a.cancel());
        const from = was - top + cur;
        if (Math.abs(from) >= 1) n.animate([{ translate: `0 ${from}px` }, { translate: '0 0' }], { id: 'toast-flip', duration: GLIDE.ms * motionScale(settings), easing: GLIDE.easing });
      }
    });
    tops.current = next;
  }, [toasts]);
  return (
    <div ref={root} className="toasts" role="status" aria-live="polite" data-over={onNote ? 'note' : onSheet ? 'sheet' : undefined} style={{ left: !full && side === 'left' ? sidebar : 0, right: !full && side === 'right' ? sidebar : 0 }}>
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} hidden={hidden} />
      ))}
    </div>
  );
}
