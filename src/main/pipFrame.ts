// Kite's floating video controls (design D): a panel window laid exactly over
// Chromium's video window. Chromium's window is told to ignore the mouse, so its
// own buttons never show; Kite draws Close / Minimize / Back to tab / play, skip and
// a seek slider, moves the video window when you drag it, and resizes it from its
// edges and corners.
//
// Minimize turns the same window into a mini player (the video keeps playing in its
// tab); "Show video" pops it out again.
// The video window itself is found and moved through macWindows.ts (macOS only).

import { BrowserWindow, screen } from 'electron';
import { clampToArea, isRememberedFrame, rememberFrame, restoreFrame, snapToEdges, type RememberedFrame } from '../shared/pipControls';
import { dragTo, fromCocoa, miniBounds, resizeTo, toCocoa, VIDEO_RADIUS, type PipFrameMode, type PipFrameState, type Rect, type ResizeEdge } from '../shared/pipFrame';

export interface PipMediaInfo {
  t: number;
  d: number;
  paused: boolean;
  muted?: boolean;
  rate?: number;
  volume?: number;
  ended?: boolean;
  waiting?: boolean;
  pip: boolean;
}

export interface PipFrameDeps {
  log(msg: string): void;
  /** Worth keeping in every build's error log. */
  report(msg: string): void;
  url(): string;
  webPreferences(): Electron.WebPreferences;
  /** The floating video's playback position, and its page's title and site. */
  media(): Promise<(PipMediaInfo & { title: string; host: string }) | null>;
  /** Mini player: a small snapshot of the video. */
  thumb(): Promise<string | null>;
  /** Kite's Reduce Motion switch, motion speed and the combined scale of speed and feel, as saved. */
  motion(): { reduceMotion: boolean; motionSpeed: number; motionScale: number };
  /** Where the window was left, per display (kept between runs). */
  memory: { load(): Record<string, unknown>; save(v: Record<string, RememberedFrame>): void };
  native: {
    find(): { addr: number; frame: Rect } | null;
    setFrame(addr: number, cocoaFrame: Rect, animate: boolean): void;
    /** Make the video window ignore the mouse (Kite's controls handle it all). */
    ignoreMouse(addr: number): void;
    /** Re-check that the video window still ignores the mouse; true if it had to be fixed. */
    keepIgnoringMouse(addr: number): boolean;
    /** Clicking the controls leaves the app you're in active: Kite isn't brought forward. */
    keepKiteInactiveOnClick(controls: BrowserWindow): void;
    /** If the video window has the keyboard, give it to Kite's controls; true if it did. */
    moveKeyboardOff(addr: number, controls: BrowserWindow): boolean;
    /** Put both windows back on desktops macOS dropped them from; how many the video was missing from. */
    rejoinDesktops(addr: number, controls: BrowserWindow): number;
    /** Round the video window's corners if that's safe; true if it did. */
    round(addr: number, radius: number): boolean;
    /** For the debug log: the video window's and the controls' state as macOS sees it. */
    describe?(addr: number, controls: BrowserWindow): string | null;
    /** Run a risky step under the crash safety net (logged; skipped if it crashed last time). */
    step<T>(name: string, fn: () => T, fallback: T): T;
  };
}

const same = (a: Rect | null, b: Rect | null) => !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export function createPipFrame(deps: PipFrameDeps) {
  let win: BrowserWindow | null = null;
  let mode: PipFrameMode | 'hidden' = 'hidden';
  let pipAddr = 0;
  /** The last state written to the debug log, to write only changes. */
  let lastState: string | null = null;
  /** The video window's own bounds (screen coordinates). */
  let pipBounds: Rect | null = null;
  let followTimer: ReturnType<typeof setInterval> | null = null;
  let mediaTimer: ReturnType<typeof setInterval> | null = null;
  let tries: ReturnType<typeof setTimeout>[] = [];
  let drag: { kind: 'move' | ResizeEdge; from: { x: number; y: number }; start: Rect; timer: ReturnType<typeof setInterval>; stopAt: number } | null = null;
  let thumbTimer: ReturnType<typeof setInterval> | null = null;
  let thumb: string | undefined;
  /** Did the video window get rounded corners (then the shade is curved to match)? */
  let rounded = false;
  let last: PipFrameState | null = null;
  /** When the mouse was last pressed on the controls. */
  let pressedAt = 0;

  const displayKey = (r: Rect) => String(screen.getDisplayMatching(r).id);
  let remembered: Record<string, RememberedFrame> | null = null;
  const memory = () => (remembered ??= Object.fromEntries(Object.entries(deps.memory.load()).filter(([, v]) => isRememberedFrame(v))) as Record<string, RememberedFrame>);

  /** Where a new video window should sit: where you left it on that screen, if it fits; otherwise where it opened. */
  function restored(opened: Rect): Rect {
    const display = screen.getDisplayMatching(opened);
    const m = memory()[String(display.id)];
    return m ? restoreFrame(m, opened.height / Math.max(1, opened.width), display.workArea) : opened;
  }

  const mainScreenHeight = () => screen.getPrimaryDisplay().bounds.height;
  /** Where the mouse is (tests swap in a pretend mouse to drive the same drag code). */
  let cursor = () => screen.getCursorScreenPoint();

  function ensureWindow(): BrowserWindow {
    if (win && !win.isDestroyed()) return win;
    win = new BrowserWindow({
      // A real macOS panel: floats over full-screen apps and never pulls Kite forward.
      type: process.platform === 'darwin' ? 'panel' : undefined,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      // Takes the keyboard when clicked, so the arrows, Space, J / L and M work on the video.
      // When Chromium's video window under it gets the keyboard, it moves here (follow, below):
      // focus there showed Chromium's own controls.
      focusable: true,
      acceptFirstMouse: true, // the first click on a button works even though Kite is in the background
      skipTaskbar: true,
      show: false,
      alwaysOnTop: true,
      title: 'Kite video controls',
      webPreferences: deps.webPreferences(),
    });
    // One level above the video window, so the controls always stay on top of it.
    // (Not pinned to it as a child window: moving the video from JavaScript would then
    // make macOS move this Electron window mid-call and re-enter JavaScript — a crash.)
    win.setAlwaysOnTop(true, 'floating', 1);
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('did-finish-load', () => last && send(last));
    // This window is kept for as long as Kite runs, so if its process dies its buttons would stay dead: load it again
    // (after a second, so one that dies at every start doesn't spin).
    const contents = win.webContents;
    contents.on('render-process-gone', (_e, d) => {
      deps.log(`frame: the controls' process went away (${d.reason})`);
      if (d.reason !== 'clean-exit') setTimeout(() => !contents.isDestroyed() && contents.reload(), 1000);
    });
    win.webContents.on('before-mouse-event', (_e, m) => {
      if (m.type === 'mouseDown') pressedAt = Date.now();
    });
    deps.native.keepKiteInactiveOnClick(win);
    win.loadURL(deps.url());
    win.on('closed', () => (win = null));
    return win;
  }

  function send(state: PipFrameState) {
    last = state;
    if (win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('pip-frame-state', state);
  }

  let checkedDesktops = 0;
  function checkDesktops() {
    if (!win || win.isDestroyed() || !pipAddr || Date.now() - checkedDesktops < 2000) return;
    checkedDesktops = Date.now();
    const n = deps.native.rejoinDesktops(pipAddr, win);
    if (n) deps.report(`floating video: macOS had dropped it from ${n} desktop${n === 1 ? '' : 's'}; put back`);
  }

  let missing = 0;
  async function pollMedia() {
    if (mode === 'hidden') return;
    const m = await deps.media();
    if (!m) {
      // The video's tab was closed or went elsewhere: don't leave stale controls behind.
      if (++missing >= 4) hide('video gone');
      return;
    }
    missing = 0;
    send({ mode: mode === 'mini' ? 'mini' : 'full', t: m.t, d: m.d, paused: m.paused, muted: !!m.muted, rate: m.rate, volume: m.volume, ended: m.ended, waiting: m.waiting, title: m.title, host: m.host, thumb, rounded, ...deps.motion() });
  }

  async function pollThumb() {
    if (mode !== 'mini') return;
    const t = await deps.thumb();
    if (t && t !== thumb) {
      thumb = t;
      if (last) send({ ...last, thumb });
    }
  }

  function startTimers() {
    if (!followTimer) followTimer = setInterval(follow, 150);
    if (!mediaTimer) mediaTimer = setInterval(() => void pollMedia(), 500);
    void pollMedia();
  }

  function stopTimers() {
    if (followTimer) clearInterval(followTimer);
    if (mediaTimer) clearInterval(mediaTimer);
    if (thumbTimer) clearInterval(thumbTimer);
    followTimer = mediaTimer = thumbTimer = null;
  }

  /** Put the controls over the video window at `cocoaFrame`. */
  function place(addr: number, cocoaFrame: Rect) {
    let outer = fromCocoa(cocoaFrame, mainScreenHeight());
    if (addr !== pipAddr || mode !== 'full') {
      // A video window that just opened goes back where you last left it on this screen.
      const back = restored(outer);
      if (!same(back, outer)) {
        deps.native.setFrame(addr, toCocoa(back, mainScreenHeight()), false);
        outer = back;
        deps.log(`frame: reopened where you left it (${back.x},${back.y} ${back.width}×${back.height})`);
      }
    }
    const inner = outer; // covers the whole video
    if (addr !== pipAddr || mode !== 'full') {
      const w = deps.native.step(
        'create and show',
        () => {
          const bw = ensureWindow();
          bw.setMovable(false);
          bw.setBounds(inner);
          bw.showInactive();
          return bw;
        },
        null,
      );
      if (!w) return;
      pipAddr = addr;
      pipBounds = outer;
      mode = 'full';
      deps.native.step('video window ignores the mouse', () => deps.native.ignoreMouse(addr), undefined);
      rounded = deps.native.step('round the video window', () => deps.native.round(addr, VIDEO_RADIUS), false);
      if (thumbTimer) clearInterval(thumbTimer);
      thumbTimer = null;
      deps.log(`frame: controls shown over the video (${outer.width}×${outer.height})`);
      if (last) send({ ...last, mode: 'full', rounded });
      startTimers();
    } else if (!same(outer, pipBounds)) {
      pipBounds = outer;
      win?.setBounds(inner);
    }
  }

  /** Follow the video window (resized, moved, closed). */
  function follow() {
    if (mode !== 'full' || !pipAddr || drag) return;
    const p = deps.native.find();
    if (!p || p.addr !== pipAddr) return hide('video window closed');
    checkDesktops();
    if (deps.native.keepIgnoringMouse(p.addr)) deps.log('frame: the video window was taking the mouse again — switched off');
    if (win && !win.isDestroyed() && deps.native.moveKeyboardOff(p.addr, win)) deps.log('frame: the video window had the keyboard — moved to Kite’s controls');
    const state = win && !win.isDestroyed() ? deps.native.describe?.(p.addr, win) : null;
    if (state && state !== lastState) deps.log(`frame: state ${state} at ${pipBounds ? `${pipBounds.x},${pipBounds.y} ${pipBounds.width}×${pipBounds.height}` : '?'}`);
    lastState = state ?? lastState;
    const before = pipBounds;
    place(p.addr, p.frame);
    if (before && pipBounds && (before.width !== pipBounds.width || before.height !== pipBounds.height)) {
      deps.log(`frame: video window resized to ${pipBounds.width}×${pipBounds.height}; controls follow`);
    }
  }

  function hide(why: string) {
    for (const t of tries) clearTimeout(t);
    tries = [];
    endDrag();
    stopTimers();
    if (mode !== 'hidden') deps.log(`frame: hidden (${why})`);
    mode = 'hidden';
    checkedDesktops = 0;
    pipAddr = 0;
    pipBounds = null;
    last = null;
    missing = 0;
    thumb = undefined;
    if (win && !win.isDestroyed()) win.hide();
  }

  /** The video window appears a moment after the pop-out starts: look a few times. */
  function showSoon() {
    for (const t of tries) clearTimeout(t);
    tries = [0, 150, 400, 900, 1600].map((ms) =>
      setTimeout(() => {
        const p = deps.native.find();
        if (p && (p.addr !== pipAddr || mode !== 'full')) place(p.addr, p.frame);
      }, ms),
    );
  }

  /** Minimize: the controls become the mini player in the corner of the same screen. */
  function toMini() {
    const w = win;
    if (!w || w.isDestroyed() || mode === 'hidden') return;
    endDrag();
    const near = pipBounds ?? w.getBounds();
    const bounds = miniBounds(screen.getDisplayMatching(near).workArea);
    pipAddr = 0;
    mode = 'mini';
    w.setBounds(bounds);
    w.setMovable(true); // drag the card itself
    w.showInactive();
    if (last) send({ ...last, mode: 'mini' });
    startTimers();
    void pollThumb();
    if (!thumbTimer) thumbTimer = setInterval(() => void pollThumb(), 4000);
    deps.log('frame: minimized to the mini player');
  }

  /**
   * Drag on the video: move the video window, and the controls with it.
   * Drag an edge or corner: resize it, keeping its shape.
   */
  function startDrag(kind: 'move' | ResizeEdge = 'move') {
    if (mode !== 'full' || !pipAddr || !pipBounds) return;
    endDrag();
    const addr = pipAddr;
    const start = pipBounds;
    const maxWidth = Math.round(screen.getDisplayMatching(start).workArea.width * 0.9);
    drag = {
      kind,
      from: cursor(),
      start,
      stopAt: Date.now() + 20_000, // never get stuck if the mouse-up is missed
      timer: setInterval(() => {
        if (!drag || Date.now() > drag.stopAt) return endDrag();
        const at = cursor();
        const next = drag.kind === 'move' ? dragTo(drag.start, drag.from, at) : resizeTo(drag.start, drag.kind, drag.from, at, maxWidth);
        if (same(next, pipBounds)) return;
        pipBounds = next;
        // The video window is Chromium's (moved through macOS); the controls are Kite's own
        // Electron window (moved through Electron) — never one through the other.
        deps.native.setFrame(addr, toCocoa(next, mainScreenHeight()), false);
        win?.setBounds(next);
      }, 16),
    };
  }

  function endDrag() {
    if (drag) clearInterval(drag.timer);
    drag = null;
  }

  /** You let go: a moved window settles into the edge margin near a screen edge, and the spot is remembered for this display. */
  function releaseDrag() {
    const d = drag;
    endDrag();
    if (!d || mode !== 'full' || !pipAddr || !pipBounds || same(pipBounds, d.start)) return;
    const area = screen.getDisplayMatching(pipBounds).workArea;
    const settled = d.kind === 'move' ? snapToEdges(pipBounds, area) : clampToArea(pipBounds, area);
    if (!same(settled, pipBounds)) {
      pipBounds = settled;
      deps.native.setFrame(pipAddr, toCocoa(settled, mainScreenHeight()), false);
      win?.setBounds(settled);
    }
    memory()[displayKey(settled)] = rememberFrame(settled, screen.getDisplayMatching(settled).workArea);
    deps.memory.save(memory());
  }

  return {
    showSoon,
    hide,
    toMini,
    startDrag,
    endDrag,
    releaseDrag,
    /** Refresh the time and play state right after a button press. */
    refresh: () => void pollMedia(),
    mode: () => mode,
    isFrameWindow: (w: BrowserWindow | null) => !!w && w === win,
    /** Was the mouse pressed on the controls a moment ago? */
    justPressed: () => Date.now() - pressedAt < 1000,
    /**
     * Tests: drag (or resize from an edge) by dx/dy with a pretend mouse, through the very
     * same code as a real drag (it moves the real video window on macOS). Resolves with the
     * video window's bounds afterwards.
     */
    async dragForTest(kind: 'move' | ResizeEdge, dx: number, dy: number): Promise<Rect | null> {
      const real = cursor;
      const from = real();
      let t = 0;
      cursor = () => ({ x: Math.round(from.x + (dx * t) / 10), y: Math.round(from.y + (dy * t) / 10) });
      startDrag(kind);
      for (t = 1; t <= 10; t++) await new Promise((r) => setTimeout(r, 40));
      await new Promise((r) => setTimeout(r, 80));
      endDrag();
      cursor = real;
      return pipBounds;
    },
    /** Tests: the controls window's bounds and the layout it shows. */
    frameInfo: () => ({ mode, bounds: win && !win.isDestroyed() && win.isVisible() ? win.getBounds() : null, pipBounds }),
    /** Tests: show the controls at these screen bounds without a real video window. */
    showForTest(b: Rect) {
      const w = ensureWindow();
      mode = 'full';
      pipBounds = b;
      w.setBounds(b);
      w.showInactive();
      startTimers();
      return w;
    },
  };
}

export type PipFrame = ReturnType<typeof createPipFrame>;
