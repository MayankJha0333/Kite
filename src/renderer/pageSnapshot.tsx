import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ID } from '@shared/types';
import { COVER_FALLBACK_MS, SNAPSHOT_MIN_GAP_MS, SnapshotCache, canCapture, coverMatches, pageKey } from '@shared/snapshots';
import { reduceMotion } from './flip';
import { now } from './platform';

/** One picture per page per tab, for the whole window; nothing is written to disk. */
export const snapshotCache = new SnapshotCache();

/** A woken or stepped-back page is covered this long after its document is ready, so the cover goes when the page has drawn. */
const PAINT_GRACE_MS = 80;
/** Safety net for the fade: the cover is gone by now even where transitions do not run. */
const FADE_MS = 600;
/** A settled page is pictured this long after it stops loading. */
const SETTLE_MS = 500;
/** Back and Forward wait this long for a picture of the page being left before making do with an older one. */
const GRAB_WAIT_MS = 90;
/** A page that lands later than this after Back was pressed just appears: the push would no longer read as the press. */
const PUSH_LATE_MS = 1500;
/** The page left is held over the new one until that is ready, and no longer than this. */
const HOLD_MS = 500;
/** Safety net: the picture of the page left is gone by now even where animations do not run. */
const MOVE_MS = 1500;
/** A second report of the same departure within this long (a load asked for, then started) is the same one. */
const SAME_DEPARTURE_MS = 500;

interface Cover {
  url: string;
  src: string;
  leaving: boolean;
}

/** The picture of the page being left, drawn over the one coming: pushed aside (`back`, `forward`) or faded off (`arrive`). */
interface Move {
  kind: 'back' | 'forward' | 'arrive';
  src: string;
  /** Lying still until the new page is ready. */
  hold: boolean;
  n: number;
}

/** A navigation asked for and not yet drawn. `step`: history steps (negative Back), 0 for a new page. */
interface Departure {
  from: string;
  to: string | null;
  step: number;
  src: string | null;
  at: number;
  played: boolean;
}

export interface SnapshotLayer {
  /** The pictures over the page, or nothing. Render it inside the tab's slot, after the page. */
  node: ReactNode;
  /** Picture the page on screen, if it is worth one (see canCapture). */
  remember(grab: () => Promise<string | null>, url: string): void;
  /** A navigation is about to leave the page at `from`: keep its picture, and for Back and Forward cover with that of `to`. */
  depart(grab: () => Promise<string | null>, from: string, step: number, to?: string | null): void;
  /** The page committed at `url`: the movement starts; the cover stays if it pictures this page. */
  committed(url: string): void;
  /** The page's document is ready or it stopped loading: the cover fades once it has drawn. */
  ready(immediate?: boolean): void;
  /** The page finished loading: picture it once it settles. */
  settled(grab: () => Promise<string | null>, url: () => string): void;
}

/**
 * The picture layer of one tab: shows the last picture of a page over its slot while the live page comes
 * back (Back, Forward, waking a slept tab), then fades it out when the page has drawn. It also moves the
 * page being left off the one that comes (page.css `.page-left`). Neither can stick: a timer ends each
 * whatever the page does.
 */
export function usePageSnapshots(id: ID, enabled: boolean, visible: boolean, initialUrl: string): SnapshotLayer {
  const [cover, setCover] = useState<Cover | null>(() => {
    const src = enabled && visible ? snapshotCache.get(id, initialUrl, now()) : null;
    return src ? { url: initialUrl, src, leaving: false } : null;
  });
  const [move, setMove] = useState<Move | null>(null);
  const live = useRef({ enabled, visible, cover, committed: false, epoch: 0, busy: false, lastAt: new Map<string, number>(), departure: null as Departure | null, moves: 0 });
  live.current.enabled = enabled;
  live.current.visible = visible;
  live.current.cover = cover;
  type Timer = ReturnType<typeof setTimeout>;
  const timers = useRef<{ fallback?: Timer; grace?: Timer; fade?: Timer; settle?: Timer; grab?: Timer; hold?: Timer; move?: Timer }>({});

  const clearTimers = () => {
    for (const k of ['fallback', 'grace', 'fade'] as const) clearTimeout(timers.current[k]);
  };
  const leave = () => {
    if (!live.current.cover || live.current.cover.leaving) return;
    clearTimeout(timers.current.grace);
    clearTimeout(timers.current.fallback);
    setCover((c) => c && { ...c, leaving: true });
    timers.current.fade = setTimeout(() => setCover(null), FADE_MS);
  };
  const drop = () => {
    clearTimers();
    live.current.cover = null;
    setCover(null);
  };
  const arm = () => {
    clearTimers();
    live.current.committed = false;
    timers.current.fallback = setTimeout(leave, COVER_FALLBACK_MS);
  };
  const showCover = (url: string) => {
    const src = snapshotCache.get(id, url, now());
    if (!src) return drop();
    arm();
    // Known at once, not at the next render: a commit in this same turn must see it.
    live.current.cover = { url, src, leaving: false };
    setCover(live.current.cover);
  };
  const still = () => {
    clearTimeout(timers.current.hold);
    clearTimeout(timers.current.move);
    setMove(null);
  };
  const release = () => {
    clearTimeout(timers.current.hold);
    setMove((m) => (m?.hold ? { ...m, hold: false } : m));
  };
  /** The movement of the departure under way, once. */
  const play = () => {
    const l = live.current;
    const d = l.departure;
    if (!d || d.played) return;
    d.played = true;
    clearTimeout(timers.current.grab);
    if (d.to) showCover(d.to);
    if (!d.src || !l.visible || now() - d.at > PUSH_LATE_MS) return;
    setMove({ kind: d.step < 0 ? 'back' : d.step > 0 ? 'forward' : 'arrive', src: d.src, hold: d.step === 0, n: ++l.moves });
    clearTimeout(timers.current.move);
    timers.current.move = setTimeout(still, MOVE_MS);
    if (d.step === 0) timers.current.hold = setTimeout(release, HOLD_MS);
  };

  const layer = useRef<SnapshotLayer>(null as never);
  layer.current = {
    node: (
      <>
        {cover && (
          <img
            // A new picture for each page covered, so its way in starts over.
            key={cover.url}
            className="page-snapshot"
            data-testid="page-snapshot"
            data-leaving={cover.leaving || undefined}
            src={cover.src}
            alt=""
            aria-hidden="true"
            draggable={false}
            onTransitionEnd={(e) => e.propertyName === 'opacity' && cover.leaving && drop()}
          />
        )}
        {move && (
          <img
            key={move.n}
            className="page-left"
            data-testid="page-left"
            data-move={move.kind}
            data-hold={move.hold || undefined}
            src={move.src}
            alt=""
            aria-hidden="true"
            draggable={false}
            // The last to finish: the push's travel can end before its fade.
            onAnimationEnd={(e) => e.animationName === 'fade-out' && still()}
          />
        )}
      </>
    ),
    remember(grab, url) {
      const l = live.current;
      if (!canCapture({ url, claude: !l.enabled, visible: l.visible }) || l.busy) return;
      const key = pageKey(url);
      if (now() - (l.lastAt.get(key) ?? -Infinity) < SNAPSHOT_MIN_GAP_MS) return;
      l.lastAt.set(key, now());
      l.busy = true;
      const epoch = l.epoch;
      void grab()
        .catch(() => null)
        .then((src) => {
          l.busy = false;
          // A navigation that committed while the picture was taken: it may show the next page, not this one.
          if (src && epoch === l.epoch) snapshotCache.put(id, url, src, now());
        });
    },
    depart(grab, from, step, to = null) {
      const l = live.current;
      if (!l.enabled) return;
      const was = l.departure;
      // A navigation's own start, after it was asked for. A step that never landed stops counting once it is too late to draw.
      if (was && step === 0 && (was.step ? now() - was.at < PUSH_LATE_MS : was.from === from && now() - was.at < SAME_DEPARTURE_MS)) return;
      // Back again before the last one landed: what is on screen is its cover, not the page under it.
      const covering = step !== 0 && l.cover && !l.cover.leaving && !l.committed ? l.cover : null;
      still();
      clearTimeout(timers.current.grab);
      const pictured = canCapture({ url: from, claude: false, visible: l.visible });
      const known = pictured ? snapshotCache.get(id, from, now()) : null;
      const d: Departure = { from: covering?.url ?? from, to: step ? to : null, step, src: covering?.src ?? known, at: now(), played: false };
      l.departure = d;
      const coverNow = () => {
        d.played = true;
        if (d.to) showCover(d.to);
        else drop();
      };
      if (!pictured) return coverNow();
      const epoch = l.epoch;
      const fresh = covering
        ? Promise.resolve()
        : grab()
            .catch(() => null)
            .then((src) => {
              // A navigation that committed while the picture was taken: it may show the next page, not this one.
              if (!src || epoch !== l.epoch) return;
              snapshotCache.put(id, from, src, now());
              d.src = src;
            });
      // Nothing travels: the cover alone, at once.
      if (reduceMotion()) return coverNow();
      // With a picture of where it is going, the push starts as soon as there is one of the page left;
      // without, the page stays until the new one lands.
      if (d.to && snapshotCache.get(id, d.to, now())) {
        // Still no picture at the timer: leave it to the grab, or to the commit.
        const start = () => l.departure === d && d.src && play();
        void fresh.then(start);
        timers.current.grab = setTimeout(start, GRAB_WAIT_MS);
      } else if (step) drop();
    },
    committed(url) {
      const l = live.current;
      l.epoch++;
      const d = l.departure;
      // The same page again (a reload) moves nowhere.
      if (d && pageKey(d.from) !== pageKey(url)) play();
      l.departure = null;
      l.committed = true;
      if (l.cover && !coverMatches(l.cover.url, url)) drop();
    },
    ready(immediate) {
      const l = live.current;
      // Ready for the page left to fade off, unless another departure is already under way.
      if (!l.departure) {
        clearTimeout(timers.current.hold);
        if (immediate) release();
        else timers.current.hold = setTimeout(release, PAINT_GRACE_MS);
      }
      if (!l.cover || !l.committed) return;
      clearTimeout(timers.current.grace);
      if (immediate) return leave();
      timers.current.grace = setTimeout(leave, PAINT_GRACE_MS);
    },
    settled(grab, url) {
      clearTimeout(timers.current.settle);
      timers.current.settle = setTimeout(() => layer.current.remember(grab, url()), SETTLE_MS);
    },
  };

  // The cover that was there from the first frame (a woken tab) needs its safety net too.
  useEffect(() => {
    if (live.current.cover && !live.current.cover.leaving) arm();
    const t = timers.current;
    return () => {
      for (const k of ['fallback', 'grace', 'fade', 'settle', 'grab', 'hold', 'move'] as const) clearTimeout(t[k]);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Not on screen: nothing to keep covered.
  useEffect(() => {
    if (visible) return;
    live.current.departure = null;
    clearTimeout(timers.current.grab);
    still();
    if (live.current.cover) drop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  return layer.current;
}
