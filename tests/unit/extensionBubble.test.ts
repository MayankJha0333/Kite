// Where an extension's pop-up bubble goes: under its icon, sized to its content, always on screen.
import { describe, expect, it } from 'vitest';
import { placeBubble } from '../../src/shared/bubble';

const screen = { x: 0, y: 25, width: 1440, height: 875 };
const icon = (x: number, y: number) => ({ x, y, width: 28, height: 28 });

describe('the pop-up bubble', () => {
  it('sits just under the icon, lined up with its left edge, at the size the pop-up asks for', () => {
    expect(placeBubble(icon(100, 60), { width: 360, height: 480 }, screen)).toEqual({ x: 100, y: 94, width: 360, height: 480 });
  });

  it("keeps to Chrome's limits: at least 25 × 25, at most 800 × 600", () => {
    expect(placeBubble(icon(100, 60), { width: 5, height: 5 }, screen)).toMatchObject({ width: 25, height: 25 });
    expect(placeBubble(icon(100, 60), { width: 2000, height: 2000 }, screen)).toMatchObject({ width: 800, height: 600 });
  });

  it('slides left instead of running off the right edge (a sidebar on the right)', () => {
    const b = placeBubble(icon(1400, 60), { width: 400, height: 300 }, screen);
    expect(b.x + b.width).toBeLessThanOrEqual(screen.x + screen.width - 6);
    expect(b.y).toBe(94);
  });

  it('opens above the icon when there is no room below (an icon near the bottom)', () => {
    const b = placeBubble(icon(100, 820), { width: 400, height: 500 }, screen);
    expect(b.y + b.height).toBeLessThanOrEqual(820 - 6);
  });

  it('never goes off a small screen', () => {
    const small = { x: 0, y: 0, width: 300, height: 200 };
    const b = placeBubble(icon(250, 150), { width: 800, height: 600 }, small);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(300);
    expect(b.y + b.height).toBeLessThanOrEqual(200);
  });
});

describe('the bubble beside a sidebar on the right', () => {
  it("lines up with the icon's right edge, so it grows into the window", () => {
    const b = placeBubble(icon(1300, 60), { width: 400, height: 300 }, screen, 'right');
    expect(b.x + b.width).toBe(1328);
    expect(b.y).toBe(94);
  });

  it('still stays on screen', () => {
    const b = placeBubble(icon(20, 60), { width: 400, height: 300 }, screen, 'right');
    expect(b.x).toBeGreaterThanOrEqual(6);
  });
});
