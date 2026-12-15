// Work that a page's changes ask for, done when the page is not busy.
//
// A MutationObserver's callback runs before the page's next frame. Work there that reads
// styles (getComputedStyle, getBoundingClientRect) makes the browser lay the page out again
// right then, once for every burst of changes: a feed that keeps adding posts, or a video
// player that keeps changing, pays for it in dropped frames. This collects the things to
// look at and looks at them together, in the page's idle time.

export interface IdleDeadline {
  timeRemaining(): number;
}

export interface IdleHost {
  /** window.requestIdleCallback, or a timer where it is missing. */
  request(run: (deadline?: IdleDeadline) => void, timeoutMs: number): void;
}

/** The longest a queued item waits, however busy the page is. */
export const IDLE_TIMEOUT_MS = 300;
/** Stop a pass when less than this much idle time is left; the rest waits for the next pass. */
const MIN_REMAINING_MS = 2;

/**
 * A queue of items handed to `work` in idle time. An item queued twice before its turn is
 * worked once. `work` is never called from inside `add`.
 */
export function idleBatch<T>(host: IdleHost, work: (item: T) => void) {
  const pending = new Set<T>();
  let scheduled = false;
  const run = (deadline?: IdleDeadline) => {
    scheduled = false;
    for (const item of pending) {
      pending.delete(item);
      try {
        work(item);
      } catch {
        // one bad item does not stop the rest
      }
      if (deadline && pending.size && deadline.timeRemaining() < MIN_REMAINING_MS) break;
    }
    if (pending.size) schedule();
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    host.request(run, IDLE_TIMEOUT_MS);
  };
  return {
    add(item: T) {
      pending.add(item);
      schedule();
    },
    size: () => pending.size,
  };
}
