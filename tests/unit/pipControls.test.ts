import { describe, expect, it } from 'vitest';
import { clampToArea, cycleRate, defaultPlacement, formatRate, isRememberedFrame, mapPipKey, rememberFrame, restoreFrame, snapToEdges, stepRate } from '../../src/shared/pipControls';

const area = { x: 0, y: 0, width: 1440, height: 900 };
const ctx = { seekable: true, ended: false, rate: 1 };

describe('speed', () => {
  it('steps through 0.5 to 2 and stays on the ends', () => {
    expect(stepRate(1, 1)).toBe(1.25);
    expect(stepRate(1, -1)).toBe(0.75);
    expect(stepRate(2, 1)).toBe(2);
    expect(stepRate(0.5, -1)).toBe(0.5);
    expect(stepRate(1.1, 1)).toBe(1.25);
    expect(stepRate(1.1, -1)).toBe(1);
  });
  it('the button cycles and wraps to 0.5x', () => {
    expect(cycleRate(1)).toBe(1.25);
    expect(cycleRate(2)).toBe(0.5);
    expect(formatRate(1.25)).toBe('1.25x');
    expect(formatRate(1)).toBe('1x');
  });
});

describe('keys', () => {
  it('maps the playback keys', () => {
    expect(mapPipKey(' ', false, ctx)).toEqual({ kind: 'media', cmd: { cmd: 'toggle' } });
    expect(mapPipKey('ArrowRight', false, ctx)).toEqual({ kind: 'media', cmd: { cmd: 'skip', by: 5 } });
    expect(mapPipKey('L', false, ctx)).toEqual({ kind: 'media', cmd: { cmd: 'skip', by: 15 } });
    expect(mapPipKey('ArrowUp', false, ctx)).toEqual({ kind: 'media', cmd: { cmd: 'volume', by: 0.1 } });
    expect(mapPipKey('m', false, ctx)).toEqual({ kind: 'media', cmd: { cmd: 'mute' } });
    expect(mapPipKey('>', true, ctx)).toEqual({ kind: 'media', cmd: { cmd: 'rate', rate: 1.25 } });
    expect(mapPipKey('Escape', false, ctx)).toEqual({ kind: 'frame', action: 'close' });
    expect(mapPipKey('x', false, ctx)).toBeNull();
  });
  it('a live stream does not skip, and Space replays an ended video', () => {
    expect(mapPipKey('ArrowLeft', false, { ...ctx, seekable: false })).toBeNull();
    expect(mapPipKey(' ', false, { ...ctx, ended: true })).toEqual({ kind: 'media', cmd: { cmd: 'replay' } });
  });
});

describe('where the window rests', () => {
  it('clamps onto the screen and shrinks a window bigger than it, keeping its shape', () => {
    expect(clampToArea({ x: 1400, y: -30, width: 400, height: 225 }, area)).toEqual({ x: 1040, y: 0, width: 400, height: 225 });
    const big = clampToArea({ x: 0, y: 0, width: 3000, height: 1500 }, area);
    expect(big.width).toBe(1440);
    expect(big.height).toBe(720);
  });
  it('settles into the corner margin near an edge, and leaves a window in the open alone', () => {
    expect(snapToEdges({ x: 1000, y: 640, width: 400, height: 225 }, area)).toEqual({ x: 1028, y: 663, width: 400, height: 225 });
    expect(snapToEdges({ x: 5, y: 8, width: 400, height: 225 }, area)).toMatchObject({ x: 12, y: 12 });
    expect(snapToEdges({ x: 500, y: 300, width: 400, height: 225 }, area)).toMatchObject({ x: 500, y: 300 });
  });
  it('opens bottom right', () => {
    expect(defaultPlacement({ width: 400, height: 225 }, area)).toEqual({ x: 1028, y: 663, width: 400, height: 225 });
  });
  it('remembers the frame as fractions and restores it on a different screen', () => {
    const m = rememberFrame({ x: 1028, y: 663, width: 400, height: 225 }, area);
    expect(isRememberedFrame(m)).toBe(true);
    const small = { x: 0, y: 0, width: 1000, height: 700 };
    const back = restoreFrame(m, 225 / 400, small);
    expect(back.x + back.width).toBeLessThanOrEqual(1000);
    expect(back.y + back.height).toBeLessThanOrEqual(700);
    expect(back.height / back.width).toBeCloseTo(225 / 400, 1);
    expect(restoreFrame(m, 0.5625, area)).toEqual({ x: 1028, y: 663, width: 400, height: 225 });
  });
  it('rejects odd saved data', () => {
    expect(isRememberedFrame({ width: 2, cx: 0.5, cy: 0.5 })).toBe(false);
    expect(isRememberedFrame(null)).toBe(false);
  });
});
