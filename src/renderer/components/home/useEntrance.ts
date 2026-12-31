// The home page's entrance, once each time a home page is shown: a new tab, a launch.
//
// A tab's page is unmounted while another tab is on screen (Stage.tsx), so "it mounted" is
// not "it is new": which pages have already made their entrance is remembered here.

import { useEffect, useState, type RefObject } from 'react';
import { reduceMotion } from '../../flip';

const shown = new Set<string>();

/**
 * `entrance` while the page is arriving (home.css staggers it in); `live` once it is at rest,
 * from when something switched on or added afterwards may fade in. `covered` (the first run
 * over the page) holds the entrance until the page can be seen.
 */
export function useEntrance(root: RefObject<HTMLElement | null>, key: string, covered: boolean) {
  const [fresh] = useState(() => !shown.has(key) && !reduceMotion());
  const [live, setLive] = useState(false);
  const entrance = fresh && !live && !covered;

  useEffect(() => {
    if (!covered) shown.add(key);
  }, [key, covered]);

  useEffect(() => {
    if (covered || live) return;
    let current = true;
    const rest = () => current && setLive(true);
    // A frame first, so what is on the page now has its style before `live` can fade anything in.
    const frame = requestAnimationFrame(() => {
      const arriving = entrance ? (root.current?.getAnimations({ subtree: true }) ?? []).filter((a) => a.effect?.getComputedTiming().iterations !== Infinity) : [];
      void Promise.all(arriving.map((a) => a.finished.catch(() => undefined))).then(rest);
    });
    return () => {
      current = false;
      cancelAnimationFrame(frame);
    };
  }, [root, entrance, covered, live]);

  return { entrance, live };
}
