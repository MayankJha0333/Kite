import { describe, expect, it } from 'vitest';
import { ARC_SPRINGS, SPRINGS, hexToHsl, hslToHex, p3, springAt, springDamping, springDuration, springEasing, springStiffness } from '../../src/shared/designTokens';
import { createInitialState } from '../../src/shared/defaults';
import { CALM_AIR_THEME, DEFAULT_THEME, presetPatch } from '../../src/shared/spaceTheme';
import { themeVars } from '../../src/renderer/theme';

describe('design tokens', () => {
  it('the window carries no neutral grey or indigo scales: every colour comes from the Space or a Calm Air token', () => {
    const s = createInitialState();
    for (const dark of [false, true]) {
      const names = Object.keys(themeVars(DEFAULT_THEME, s.settings, dark));
      expect(names.filter((n) => /^--(gray|indigo)-/.test(n))).toEqual([]);
      // Under fifty named variables are set on the window (the springs and the backdrop's pieces are most of them), so a token in the stylesheet is rarely shadowed by an inline one.
      expect(names.length).toBeLessThan(50);
    }
  });
});

describe('springs', () => {
  it('start at 0, end at rest, and a bouncy spring overshoots while a damped one does not', () => {
    for (const s of Object.values(SPRINGS)) {
      expect(springAt(s, 0)).toBeCloseTo(0, 6);
      expect(Math.abs(springAt(s, springDuration(s) / 1000) - 1)).toBeLessThan(0.005);
    }
    const peak = (s: { response: number; damping: number }) => Math.max(...Array.from({ length: 200 }, (_, i) => springAt(s, i / 200)));
    expect(peak(SPRINGS.press)).toBeGreaterThan(1.05);
    expect(peak({ response: 0.3, damping: 1 })).toBeLessThanOrEqual(1);
  });

  it('settle times are interface-length, and quicker springs settle sooner', () => {
    for (const s of Object.values(SPRINGS)) {
      expect(springDuration(s)).toBeGreaterThan(150);
      expect(springDuration(s)).toBeLessThan(800);
    }
    expect(springDuration({ response: 0.2, damping: 0.8 })).toBeLessThan(springDuration({ response: 0.5, damping: 0.8 }));
  });

  it('becomes a CSS linear() easing that starts at 0 and ends exactly at 1', () => {
    const e = springEasing(SPRINGS.default, 16);
    expect(e).toMatch(/^linear\(0, .*, 1\)$/);
    expect(e.split(',')).toHaveLength(17);
  });
});

describe('colour wheel', () => {
  it('converts between hex and HSL', () => {
    expect(hslToHex(0, 1, 0.5)).toBe('#ff0000');
    expect(hslToHex(240, 1, 0.5)).toBe('#0000ff');
    expect(hslToHex(-120, 1, 0.5)).toBe('#0000ff');
    const [h, s, l] = hexToHsl('#3138f9');
    expect(hslToHex(h, s, l)).toBe('#3138f9');
    expect(hexToHsl('#808080')).toEqual([0, 0, 128 / 255]);
  });
});

describe("Arc's springs and colours", () => {
  it('the presets keep Arc\'s numbers and turn into the CASpringAnimation physics', () => {
    expect(ARC_SPRINGS.firm).toEqual({ response: 0.25, damping: 0.9 });
    expect(ARC_SPRINGS.springyExtraFast).toEqual({ response: 0.08, damping: 0.8 });
    expect(Object.keys(ARC_SPRINGS)).toHaveLength(8); // Arc's seven presets plus rowPress
    expect(springStiffness(ARC_SPRINGS.firm)).toBeCloseTo((2 * Math.PI / 0.25) ** 2, 6);
    expect(springDamping(ARC_SPRINGS.firm)).toBeCloseTo((4 * Math.PI * 0.9) / 0.25, 6);
    // Underdamped ones overshoot, the firm ones do not; the extra slow one is the longest.
    const peak = (s: { response: number; damping: number }) => Math.max(...Array.from({ length: 400 }, (_, i) => springAt(s, (i / 400) * springDuration(s) / 1000)));
    expect(peak(ARC_SPRINGS.springy)).toBeGreaterThan(1.05);
    expect(peak(ARC_SPRINGS.firm)).toBeLessThan(1.02);
    expect(springDuration(ARC_SPRINGS.firmExtraSlow)).toBeGreaterThan(springDuration(ARC_SPRINGS.firmSlow));
  });

  it('writes a hex colour as Display P3 with the same numbers', () => {
    expect(p3('#dedffd')).toBe('color(display-p3 0.8706 0.8745 0.9922)');
    expect(p3('#ffffff', 0.15)).toBe('color(display-p3 1 1 1 / 0.15)');
  });

  it("a dark Arc Space paints the measured gradient in P3 with Arc's lavender ink; light falls back to the normal look", () => {
    const s = createInitialState();
    const arc = { ...DEFAULT_THEME, ...presetPatch('kite') };
    const v = themeVars(arc, s.settings, false);
    expect(v['--backdrop']).toBe('linear-gradient(135deg, color(display-p3 0.1451 0.1451 0.2118) 0%, color(display-p3 0.1765 0.1451 0.2157) 38%, color(display-p3 0.1843 0.1451 0.2157) 62%, color(display-p3 0.2 0.1412 0.2157) 100%)');
    expect(v['--ink']).toBe('color(display-p3 0.8706 0.8745 0.9922)');
    expect(v['--ink-icon']).toBe(p3('#a6a6ad'));
    expect(v.colorScheme).toBe('dark');
    expect(themeVars({ ...arc, mode: 'light' }, s.settings, false)['--ink']).not.toContain('display-p3');
  });
});

describe('the backdrop as pieces that fade', () => {
  const s = createInitialState();
  const stops = (v: Record<string, string>) => [0, 1, 2, 3, 4].map((i) => v[`--bd-${i}`]);

  it('a gradient is sampled at five stops that start and end on its own, and its angle is kept', () => {
    const g = { ...DEFAULT_THEME, ...presetPatch('tide'), mode: 'dark' as const, intensity: 0.5 };
    const v = themeVars(g, s.settings, true);
    expect(v['--bd-angle']).toBe('160deg');
    expect(stops(v).every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
    // The first and last stops are the gradient's own first and last colours as the window paints them.
    const [a, b] = [v['--chrome-a'], v['--chrome-b']];
    expect([stops(v)[0], stops(v)[4]]).toEqual([a, b]);
    expect(v['--bd-base']).toBe(v['--chrome-mid']);
  });

  it('a flat Space has clear stops, so a gradient fades in and out of it, and its colour is the colour under them', () => {
    const v = themeVars(CALM_AIR_THEME, s.settings, false);
    expect(stops(v)).toEqual(Array(5).fill('transparent'));
    expect(v['--bd-base']).toBe(v['--backdrop']);
  });

  it("Arc's look keeps its P3 colours at the ends", () => {
    const v = themeVars({ ...DEFAULT_THEME, ...presetPatch('kite') }, s.settings, true);
    expect(stops(v)[0]).toBe('color(display-p3 0.1451 0.1451 0.2118)');
    expect(stops(v)[4]).toBe('color(display-p3 0.2 0.1412 0.2157)');
  });

  it('a picture is its own layer; no gradient shows over it', () => {
    const v = themeVars({ ...CALM_AIR_THEME, backdrop: 'aurora' }, s.settings, false);
    expect(v['--bd-pic']).toMatch(/^url\(".*aurora.*"\) center \/ cover no-repeat$/);
    expect(stops(v)).toEqual(Array(5).fill('transparent'));
  });
});
