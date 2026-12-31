import type { Page } from '@playwright/test';

/** One movement seen on the command bar, a menu or a toast. */
export interface Move {
  /** The first class of the element that moved. */
  on: string;
  /** The transitioned property, the keyframes' name, or a Web Animation's id. */
  what: string;
  /** From its start to its end, delay included. */
  ms: number;
}

/**
 * The movements the overlays start from now on. These last a few frames, so they are noted as the
 * browser starts them; asking afterwards what is still running would miss them on a busy machine.
 */
export async function watchMoves(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __moves?: Move[] };
    const listening = !!w.__moves;
    w.__moves = [];
    if (listening) return;
    const note = () => {
      for (const a of document.getAnimations()) {
        const el = (a.effect as KeyframeEffect).target;
        if (!el?.closest('.cb-scrim, .menu, .ext-menu, .toast')) continue;
        const move = { on: el.classList[0], what: a instanceof CSSTransition ? a.transitionProperty : a instanceof CSSAnimation ? a.animationName : a.id, ms: Math.round(Number(a.effect!.getComputedTiming().endTime)) };
        if (!w.__moves!.some((m) => m.on === move.on && m.what === move.what && m.ms === move.ms)) w.__moves!.push(move);
      }
    };
    for (const type of ['transitionrun', 'animationstart']) document.addEventListener(type, note, true);
  });
}

/** What has moved since `watchMoves`, once the browser has had the frames to start it. */
export const moves = (page: Page): Promise<Move[]> =>
  page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    return (window as unknown as { __moves: Move[] }).__moves;
  });

/** The properties that moved on elements of one class, sorted. */
export const movedOn = async (page: Page, on: string) => [...new Set((await moves(page)).filter((m) => m.on === on).map((m) => m.what))].sort();
