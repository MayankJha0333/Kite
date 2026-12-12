// The Customize panel: the handful of look-and-layout choices people change most, as named
// steps instead of raw numbers. Each one maps onto a setting that already exists, so the
// full Settings page and this panel always agree.

import { ARC_PAGE_RADIUS } from './arcLayout';
import { defaultSettings } from './defaults';
import type { Density, MotionFeel, Settings, UiStyle } from './types';

export type CornerId = 'square' | 'soft' | 'round';
export const CORNERS: readonly { id: CornerId; name: string; radius: number }[] = [
  { id: 'square', name: 'Square', radius: 0 },
  { id: 'soft', name: 'Soft', radius: ARC_PAGE_RADIUS },
  { id: 'round', name: 'Round', radius: 20 },
];

export type MarginId = 'edge' | 'float' | 'airy';
/** `short` is the name where there is little room (the Customize panel). */
export const MARGINS: readonly { id: MarginId; name: string; short: string; gap: number }[] = [
  { id: 'edge', name: 'Edge to edge', short: 'Edge', gap: 0 },
  { id: 'float', name: 'Floating', short: 'Floating', gap: 10 },
  { id: 'airy', name: 'Airy', short: 'Airy', gap: 14 },
];

/** Kite's own text size (web pages keep theirs), as four steps inside the limits of the setting. */
export type TextSizeId = 'small' | 'regular' | 'large' | 'larger';
export const TEXT_SIZES: readonly { id: TextSizeId; name: string; scale: number }[] = [
  { id: 'small', name: 'Small', scale: 0.9 },
  { id: 'regular', name: 'Regular', scale: 1 },
  { id: 'large', name: 'Large', scale: 1.1 },
  { id: 'larger', name: 'Larger', scale: 1.2 },
];

export const DENSITIES: readonly { id: Density; name: string }[] = [
  { id: 'compact', name: 'Compact' },
  { id: 'comfortable', name: 'Regular' },
  { id: 'roomy', name: 'Roomy' },
];

/** Kite's two styles: Studio, calm raised paper; Halo, deeper and rounder with a soft glow (see looks.css). */
export const STYLES: readonly { id: UiStyle; name: string }[] = [
  { id: 'studio', name: 'Studio' },
  { id: 'halo', name: 'Halo' },
];

/** A saved or typed style that Kite knows, else Studio. */
export const styleOf = (v: unknown): UiStyle => (v === 'halo' ? 'halo' : 'studio');

export const FEELS: readonly { id: MotionFeel; name: string }[] = [
  { id: 'style', name: 'Calm' },
  { id: 'snappy', name: 'Snappy' },
  { id: 'bouncy', name: 'Bouncy' },
];

const nearest = <T extends { id: string }>(list: readonly T[], value: number, of: (x: T) => number): T => list.reduce((best, x) => (Math.abs(of(x) - value) < Math.abs(of(best) - value) ? x : best));

/** The named step closest to a radius set anywhere (the Settings slider can land between steps). */
export const cornerOf = (radius: number): CornerId => nearest(CORNERS, radius, (c) => c.radius).id;
export const marginOf = (gap: number): MarginId => nearest(MARGINS, gap, (m) => m.gap).id;
export const textSizeOf = (scale: number): TextSizeId => nearest(TEXT_SIZES, scale, (t) => t.scale).id;
/** The feel shown as picked, and the one that runs: a saved `smooth` or `spring` (older versions offered them; they felt like Calm and Bouncy) is Calm. */
export const feelOf = (feel: MotionFeel): MotionFeel => (FEELS.some((f) => f.id === feel) ? feel : 'style');

/**
 * How long each feel makes everything take: a factor on every duration. `smooth` and `spring` are kept
 * for saved values from older versions and run as Calm (see `feelOf`).
 */
export const FEEL_SCALE: Record<MotionFeel, number> = { style: 1, smooth: 1, spring: 1, snappy: 0.6, bouncy: 1.5 };

/** What “Reset” puts back: only the settings this panel can change. */
export function customizeDefaults(): Pick<Settings, 'uiStyle' | 'sidebarSide' | 'density' | 'radius' | 'gap' | 'motionFeel' | 'reduceMotion'> {
  const d = defaultSettings();
  return { uiStyle: d.uiStyle, sidebarSide: d.sidebarSide, density: d.density, radius: d.radius, gap: d.gap, motionFeel: d.motionFeel, reduceMotion: d.reduceMotion };
}

/**
 * Where the handles of the colour field step aside when they land on each other: a handle that
 * covers an earlier one moves by its radius toward the middle of the field (up when it is in the
 * lower half) and sideways, also inward, until the two centres are a whole handle apart, and
 * never leaves the field. `null` for a handle that stays put. Points are 0 to 1 across the field.
 */
export function stepAside(points: readonly { x: number; y: number }[], width: number, height: number, size: number): ({ dx: number; dy: number } | null)[] {
  const half = size / 2;
  const clamp = (v: number, hi: number) => Math.max(half, Math.min(hi - half, v));
  const placed: { x: number; y: number }[] = [];
  return points.map((p) => {
    const px = p.x * width;
    const py = p.y * height;
    let at = { x: px, y: py };
    let step: { dx: number; dy: number } | null = null;
    if (placed.some((q) => Math.hypot(q.x - px, q.y - py) < size)) {
      const y = clamp(py + (p.y > 0.5 ? -half : half), height);
      let x = px;
      for (let s = 0; s <= width && placed.some((q) => Math.hypot(q.x - x, q.y - y) < size); s++) x = clamp(px + (p.x > 0.5 ? -s : s), width);
      at = { x, y };
      step = { dx: x - px, dy: y - py };
    }
    placed.push(at);
    return step;
  });
}
