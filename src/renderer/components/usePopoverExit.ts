// A popover that fades out as it goes. `leave(then)` plays the exit (the `[data-leaving]` rule in
// CSS), then calls `then` to unmount it, on the opacity transition ending or, failing that, after
// a short wait. Spread `props` on the popover.

import { useCallback, useEffect, useRef, useState, type TransitionEvent } from 'react';

const FALLBACK_MS = 400;

export function usePopoverExit() {
  const [leaving, setLeaving] = useState(false);
  const then = useRef<(() => void) | null>(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const finish = useCallback(() => {
    clearTimeout(timer.current);
    const done = then.current;
    then.current = null;
    done?.();
  }, []);

  const leave = useCallback(
    (done: () => void) => {
      if (then.current) return;
      then.current = done;
      setLeaving(true);
      timer.current = window.setTimeout(finish, FALLBACK_MS);
    },
    [finish],
  );

  /** It is wanted after all (the person came back to it): stay. */
  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    then.current = null;
    setLeaving(false);
  }, []);

  const props = {
    'data-leaving': leaving || undefined,
    onTransitionEnd(e: TransitionEvent<HTMLElement>) {
      if (e.target === e.currentTarget && e.propertyName === 'opacity') finish();
    },
  };

  return { leaving, leave, cancel, props };
}
