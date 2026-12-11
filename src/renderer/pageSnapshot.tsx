import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ID } from '@shared/types';
import { COVER_FALLBACK_MS, SNAPSHOT_MIN_GAP_MS, SnapshotCache, canCapture, coverMatches, pageKey } from '@shared/snapshots';
import { now } from './platform';

/** One picture per page per tab, for the whole window; nothing is written to disk. */
export const snapshotCache = new SnapshotCache();

/** A woken or stepped-back page is covered this long after its document is ready, so the cover goes when the page has drawn. */
const PAINT_GRACE_MS = 80;
/** Safety net for the fade: the cover is gone by now even where transitions do not run. */
const FADE_MS = 600;
/** A settled page is pictured this long after it stops loading. */
const SETTLE_MS = 500;

interface Cover {
  url: string;
  src: string;
  leaving: boolean;
}

export interface SnapshotLayer {
  /** The picture over the page, or nothing. Render it inside the tab's slot. */
  node: ReactNode;
  /** Picture the page on screen, if it is worth one (see canCapture). */
  remember(grab: () => Promise<string | null>, url: string): void;
  /** Cover the page with the picture of `url`, if there is a fresh one. */
  cover(url: string): boolean;
  /** The page committed at `url`: it is the one pictured, or the cover goes. */
  committed(url: string): void;
  /** The page's document is ready or it stopped loading: the cover fades once it has drawn. */
  ready(immediate?: boolean): void;
  /** The page finished loading: picture it once it settles. */
  settled(grab: () => Promise<string | null>, url: () => string): void;
}

/**
 * The picture layer of one tab: shows the last picture of a page over its slot while the live page comes
 * back (Back, Forward, waking a slept tab), then fades it out when the page has drawn. It can never
 * stick: a timer ends it whatever the page does.
 */
export function usePageSnapshots(id: ID, enabled: boolean, visible: boolean, initialUrl: string): SnapshotLayer {
  const [cover, setCover] = useState<Cover | null>(() => {
    const src = enabled && visible ? snapshotCache.get(id, initialUrl, now()) : null;
    return src ? { url: initialUrl, src, leaving: false } : null;
  });
  const live = useRef({ enabled, visible, cover, committed: false, epoch: 0, busy: false, lastAt: new Map<string, number>() });
  live.current.enabled = enabled;
  live.current.visible = visible;
  live.current.cover = cover;
  const timers = useRef<{ fallback?: ReturnType<typeof setTimeout>; grace?: ReturnType<typeof setTimeout>; fade?: ReturnType<typeof setTimeout>; settle?: ReturnType<typeof setTimeout> }>({});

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
    setCover(null);
  };
  const arm = () => {
    clearTimers();
    live.current.committed = false;
    timers.current.fallback = setTimeout(leave, COVER_FALLBACK_MS);
  };

  const layer = useRef<SnapshotLayer>(null as never);
  layer.current = {
    node: cover && (
      <img
        className="page-snapshot"
        data-testid="page-snapshot"
        data-leaving={cover.leaving || undefined}
        src={cover.src}
        alt=""
        aria-hidden="true"
        draggable={false}
        onTransitionEnd={() => cover.leaving && drop()}
      />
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
    cover(url) {
      const l = live.current;
      if (!l.enabled) return false;
      const src = snapshotCache.get(id, url, now());
      if (!src) return false;
      arm();
      setCover({ url, src, leaving: false });
      return true;
    },
    committed(url) {
      const l = live.current;
      l.epoch++;
      l.committed = true;
      if (l.cover && !coverMatches(l.cover.url, url)) drop();
    },
    ready(immediate) {
      const l = live.current;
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
      for (const k of ['fallback', 'grace', 'fade', 'settle'] as const) clearTimeout(t[k]);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Not on screen: nothing to keep covered.
  useEffect(() => {
    if (!visible && live.current.cover) drop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  return layer.current;
}
