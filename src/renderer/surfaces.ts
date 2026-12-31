// Live handles to the web pages on screen, so commands (back, reload, zoom…)
// can reach the right page.

import type { ID } from '@shared/types';

export interface SurfaceHandle {
  load(url: string): void;
  back(): void;
  forward(): void;
  reload(): void;
  /** Reload, ignoring cached files. */
  hardReload(): void;
  stop(): void;
  zoom(delta: number | 'reset'): void;
  find(text: string, forward?: boolean): void;
  stopFind(): void;
  /** The system print dialog. */
  print(): void;
  exec(js: string): Promise<unknown>;
  /** Run Kite's own helper code where the page's scripts can't see or change it. */
  execHidden(js: string): Promise<unknown>;
  insertCSS(css: string): Promise<string | null>;
  removeCSS(key: string): Promise<void>;
  webContentsId(): number | null;
  focus(): void;
  /** Pop the playing video out into a floating window. True if one popped out. */
  popOutVideo(): Promise<boolean>;
  returnVideo(): Promise<void>;
  setMuted(muted: boolean): void;
  /** Take a picture of the page as it is now, for the cover shown when it comes back (pageSnapshot.tsx). */
  snapshot(): void;
}

const surfaces = new Map<ID, SurfaceHandle>();

export function registerSurface(id: ID, h: SurfaceHandle) {
  surfaces.set(id, h);
  return () => {
    if (surfaces.get(id) === h) surfaces.delete(id);
  };
}

export function surface(id: ID | null | undefined): SurfaceHandle | undefined {
  return id ? surfaces.get(id) : undefined;
}

/** Where a link was just pressed, in window pixels: a page cannot say so itself, so its surface notes it for Peek to grow from. */
let pressed: { x: number; y: number; at: number } | null = null;
/** A press older than this did not open what is opening now (a link followed from the keyboard). */
const PRESS_MS = 1000;

export function notePress(x: number, y: number) {
  pressed = { x, y, at: Date.now() };
}

/** The press that just happened, if one did. */
export function recentPress(): { x: number; y: number } | null {
  return pressed && Date.now() - pressed.at < PRESS_MS ? pressed : null;
}
