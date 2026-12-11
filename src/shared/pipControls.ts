// Pure rules for the floating video: playback speed steps, the keyboard map,
// volume steps, and where the window rests (clamped to a screen, snapped to a corner).

import type { Rect } from './pipFrame';

/** The speeds the speed button steps through. */
export const SPEED_STEPS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 2];
export const MIN_RATE = 0.25;
export const MAX_RATE = 4;

/** Is this a playback speed we would apply to a video? */
export const isRate = (r: unknown): r is number => typeof r === 'number' && Number.isFinite(r) && r >= MIN_RATE && r <= MAX_RATE;

/** The next step up (or down), staying on the ends. A speed between steps moves to the nearest step in that direction. */
export function stepRate(rate: number, dir: 1 | -1): number {
  const r = isRate(rate) ? rate : 1;
  if (dir > 0) return SPEED_STEPS.find((s) => s > r + 1e-6) ?? SPEED_STEPS[SPEED_STEPS.length - 1];
  return [...SPEED_STEPS].reverse().find((s) => s < r - 1e-6) ?? SPEED_STEPS[0];
}

/** The speed button's next speed: up through the steps, back to 0.5x after the last. */
export const cycleRate = (rate: number): number => (rate >= SPEED_STEPS[SPEED_STEPS.length - 1] - 1e-6 ? SPEED_STEPS[0] : stepRate(rate, 1));

/** "1x", "1.25x", "0.5x". */
export const formatRate = (rate: number): string => `${Number(rate.toFixed(2))}x`;

export const VOLUME_STEP = 0.1;
export const clampVolume = (v: number): number => Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;

/** Seconds the arrow keys and J / L jump. */
export const KEY_SKIP = 5;
export const BUTTON_SKIP = 15;

export type PipKeyAction =
  | { kind: 'media'; cmd: { cmd: 'toggle' } | { cmd: 'skip'; by: number } | { cmd: 'volume'; by: number } | { cmd: 'mute' } | { cmd: 'rate'; rate: number } | { cmd: 'replay' } }
  | { kind: 'frame'; action: 'close' | 'back' | 'minimize' };

export interface PipKeyContext {
  /** The video has a length (not a live stream). */
  seekable: boolean;
  ended: boolean;
  rate: number;
}

/**
 * What a key does in the floating video, or null to leave the key alone.
 * Space / K play and pause (replay once it ended), arrows and J / L skip,
 * Up / Down change the volume, M mutes, < and > change speed, Esc closes.
 */
export function mapPipKey(key: string, shift: boolean, ctx: PipKeyContext): PipKeyAction | null {
  const k = key.length === 1 ? key.toLowerCase() : key;
  const media = (cmd: Extract<PipKeyAction, { kind: 'media' }>['cmd']): PipKeyAction => ({ kind: 'media', cmd });
  switch (k) {
    case ' ':
    case 'k':
      return media(ctx.ended ? { cmd: 'replay' } : { cmd: 'toggle' });
    case 'ArrowLeft':
      return ctx.seekable ? media({ cmd: 'skip', by: -KEY_SKIP }) : null;
    case 'ArrowRight':
      return ctx.seekable ? media({ cmd: 'skip', by: KEY_SKIP }) : null;
    case 'j':
      return ctx.seekable ? media({ cmd: 'skip', by: -BUTTON_SKIP }) : null;
    case 'l':
      return ctx.seekable ? media({ cmd: 'skip', by: BUTTON_SKIP }) : null;
    case 'ArrowUp':
      return media({ cmd: 'volume', by: VOLUME_STEP });
    case 'ArrowDown':
      return media({ cmd: 'volume', by: -VOLUME_STEP });
    case 'm':
      return media({ cmd: 'mute' });
    case '>':
      return media({ cmd: 'rate', rate: stepRate(ctx.rate, 1) });
    case '<':
      return media({ cmd: 'rate', rate: stepRate(ctx.rate, -1) });
    case 'Escape':
      return { kind: 'frame', action: 'close' };
    default:
      return shift && k === '.' ? media({ cmd: 'rate', rate: stepRate(ctx.rate, 1) }) : shift && k === ',' ? media({ cmd: 'rate', rate: stepRate(ctx.rate, -1) }) : null;
  }
}

// ---- Where the window rests ----------------------------------------------------

/** How close to a screen edge a dropped window must be to settle into the corner margin. */
export const SNAP_DISTANCE = 28;
export const EDGE_MARGIN = 12;

/** Keep a window fully on the screen (shrinks it, keeping its shape, if it is bigger than the screen). */
export function clampToArea(r: Rect, area: Rect): Rect {
  const maxW = Math.max(1, area.width);
  const ratio = r.height / Math.max(1, r.width);
  let { width, height } = r;
  if (width > maxW) {
    width = maxW;
    height = Math.round(width * ratio);
  }
  if (height > area.height) {
    height = area.height;
    width = Math.round(height / ratio);
  }
  const x = Math.max(area.x, Math.min(area.x + area.width - width, r.x));
  const y = Math.max(area.y, Math.min(area.y + area.height - height, r.y));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

/**
 * A soft edge: within SNAP_DISTANCE of a screen edge the window settles at EDGE_MARGIN from it,
 * independently on each axis, so near a corner it lands in the corner.
 */
export function snapToEdges(r: Rect, area: Rect): Rect {
  const snap = (pos: number, size: number, lo: number, len: number) => {
    const nearLo = pos - lo;
    const nearHi = lo + len - (pos + size);
    if (nearLo <= SNAP_DISTANCE && nearLo <= nearHi) return lo + EDGE_MARGIN;
    if (nearHi <= SNAP_DISTANCE) return lo + len - size - EDGE_MARGIN;
    return pos;
  };
  return clampToArea({ ...r, x: snap(r.x, r.width, area.x, area.width), y: snap(r.y, r.height, area.y, area.height) }, area);
}

/** Where a window of this size first opens: the bottom-right of the screen, as Arc does. */
export function defaultPlacement(size: { width: number; height: number }, area: Rect): Rect {
  return clampToArea({ x: area.x + area.width - size.width - EDGE_MARGIN, y: area.y + area.height - size.height - EDGE_MARGIN, ...size }, area);
}

/** What is remembered for one display: the window's size and where it sits, as fractions of the screen so a changed resolution still fits. */
export interface RememberedFrame {
  width: number;
  /** Position of the window's centre, 0..1 of the work area. */
  cx: number;
  cy: number;
}

export const isRememberedFrame = (v: unknown): v is RememberedFrame => {
  const o = v as RememberedFrame | null;
  return !!o && typeof o === 'object' && [o.width, o.cx, o.cy].every((n) => typeof n === 'number' && Number.isFinite(n)) && o.width > 0 && o.width <= 1 && o.cx >= 0 && o.cx <= 1 && o.cy >= 0 && o.cy <= 1;
};

export function rememberFrame(r: Rect, area: Rect): RememberedFrame {
  return {
    width: Math.max(0.01, Math.min(1, r.width / Math.max(1, area.width))),
    cx: Math.max(0, Math.min(1, (r.x + r.width / 2 - area.x) / Math.max(1, area.width))),
    cy: Math.max(0, Math.min(1, (r.y + r.height / 2 - area.y) / Math.max(1, area.height))),
  };
}

/** Put a remembered window back on `area`, keeping the video's shape (`ratio` = height / width) and staying on the screen. */
export function restoreFrame(m: RememberedFrame, ratio: number, area: Rect): Rect {
  const width = Math.round(Math.max(220, m.width * area.width));
  const height = Math.round(width * ratio);
  return clampToArea({ x: Math.round(area.x + m.cx * area.width - width / 2), y: Math.round(area.y + m.cy * area.height - height / 2), width, height }, area);
}
