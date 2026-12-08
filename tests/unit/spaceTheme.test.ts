import { describe, expect, it } from 'vitest';
import { CALM_AIR, CALM_AIR_THEME, DEFAULT_THEME, THEME_VERSION, migrateTheme, MODES, defaultTheme, gradientPatch, pairFromColor, photoPatch, sanitizeGradient, sanitizeTheme, starterGradient, PLAIN, FIELD, MAX_DOTS, addedDot, colourAt, dotsOf, dotsPatch, grainOf, grainPatch, nudge, pointOf, THEME_PRESETS, presetOf, presetPatch, DEFAULT_VIVID, fieldOf, vividOf, gradientTone, gradientNeedsPlate } from '@shared/spaceTheme';
import { hexToHsl, hslToHex } from '@shared/designTokens';
import { createInitialState } from '@shared/defaults';
import { loadState } from '@shared/persistence';
import { setSpaceTheme } from '@shared/spaces';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { themeVars, readability, contrast, hexToRgb } from '../../src/renderer/theme';
import { fresh, run } from './helpers';

const hex = /^#[0-9a-f]{6}$/;
/** Swatch colours spread from pastel to near black, to check that any colour gives readable text. */
const SWATCHES = {
  pastel: ['#fdfbfa', '#fbeaf3', '#ecd2ea', '#f7cdd2', '#fae1d5', '#fef9e7', '#e4fcec', '#e0f2fb', '#c5c6e2'],
  muted: ['#4b3b58', '#623856', '#854444', '#a77048', '#d1b46a', '#cdcca8', '#84a885', '#34604b', '#2d4468'],
  grey: ['#ffffff', '#e6e6e6', '#cccccc', '#b2b2b2', '#808080', '#666666', '#333333', '#1a1a1a', '#000000'],
};
const wheelColors = (hue: number, offset: number, vivid: number): [string, string] => [hslToHex(hue, vivid * 0.9, 0.86), hslToHex(hue + offset, Math.min(1, vivid * 1.05), 0.5)];
const mix = (a: string, b: string, t: number) => `#${hexToRgb(a).map((x, i) => Math.round(x + (hexToRgb(b)[i] - x) * t).toString(16).padStart(2, '0')).join('')}`;
/** A see-through colour like rgba(20,33,31,0.66), as the solid colour it makes on a background. */
const over = (rgba: string, bg: string) => {
  const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number);
  return mix(bg, `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`, a);
};
const foundations = readFileSync(resolve(__dirname, '../../src/renderer/styles/foundations.css'), 'utf8');

describe('Space theme (Arc-style: colour, intensity, grain, light/dark/auto)', () => {
  it('every swatch colour gives a valid colour pair', () => {
    for (const c of Object.values(SWATCHES).flat()) {
      const pair = pairFromColor(c);
      expect(pair[0]).toBe(c.toLowerCase());
      expect(pair[1]).toMatch(hex);
    }
  });

  it('a new Kite starts on the Kite look (Arc\'s dark default); each new Space gets the same design in its own hue', () => {
    const s = createInitialState();
    expect(s.spaces[0].theme).toEqual(DEFAULT_THEME);
    expect(DEFAULT_THEME).toMatchObject({ mode: 'dark', intensity: 1, grain: true, arc: true });
    expect(DEFAULT_THEME.gradient?.colors).toHaveLength(4);
    expect(presetOf(DEFAULT_THEME)).toBe('kite');
    expect(s.settings.themeVersion).toBe(THEME_VERSION);
    expect(loadState(null).spaces[0].theme).toEqual(DEFAULT_THEME);
    const looks = [0, 1, 2, 3].map((i) => defaultTheme(i));
    expect(new Set(looks.map((t) => t.colors[0])).size).toBe(4);
    expect(new Set(looks.map((t) => t.gradient!.colors.join())).size).toBe(4);
    for (const t of looks) expect(t).toMatchObject({ mode: 'dark', intensity: 1, grain: true, arc: true });
  });

  it('a Space still on the old default (Calm Air) moves to the Kite look on loading; one you changed stays', () => {
    expect(migrateTheme(CALM_AIR_THEME, 3, 0)).toEqual(DEFAULT_THEME);
    const changed = { ...CALM_AIR_THEME, intensity: 0.5 };
    expect(migrateTheme(changed, 3, 0)).toBe(changed);
    const old = createInitialState();
    old.spaces[0].theme = CALM_AIR_THEME;
    old.settings.themeVersion = 3;
    expect(loadState(JSON.parse(JSON.stringify(old))).spaces[0].theme).toEqual(DEFAULT_THEME);
  });

  it('Calm Air is exactly sea-glass by day, night chart after dark, one flat tint', () => {
    const s = fresh();
    for (const [systemDark, look] of [[false, CALM_AIR.light], [true, CALM_AIR.dark]] as const) {
      const v = themeVars(CALM_AIR_THEME, s.settings, systemDark);
      // The frame is one colour, not a gradient.
      expect(v['--backdrop']).toBe(look.shell);
      expect([v['--chrome-a'], v['--chrome-b'], v['--chrome-mid']]).toEqual([look.shell, look.shell, look.shell]);
      // Kite's own pages take a faint tint of the Space's colour.
      expect(v['--card']).toMatch(hex);
      expect(contrast(v['--card'], look.card)).toBeLessThan(1.1);
      expect(v['--ink']).toBe(look.ink);
      expect(v['--accent']).toBe(look.accent);
      expect(v['--accent-ink']).toBe(look.accentInk);
      expect(v.colorScheme).toBe(systemDark ? 'dark' : 'light');
      // Each sheet of paper a label can lie on: the frame, the page card, and the raised surfaces of foundations.css.
      const block = systemDark ? foundations.slice(foundations.indexOf(".app[data-theme='dark'] {")) : foundations;
      const surfaces = [1, 2, 3].map((n) => block.match(new RegExp(`--surface-${n}: (#[0-9a-f]{6});`))![1]);
      for (const bg of [look.shell, v['--card'], ...surfaces]) {
        expect(contrast(look.ink, bg), `ink on ${bg}`).toBeGreaterThanOrEqual(7);
        // Secondary and tertiary text are still text; the accent works as a link.
        expect(contrast(over(v['--ink-2'], bg), bg), `ink-2 on ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(over(v['--ink-3'], bg), bg), `ink-3 on ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(look.accent, bg), `accent on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      // A hovered or selected row (the ink-tinted fills of foundations.css) on the frame or the page card: its small print still reads.
      const fill = (name: string) => Number(block.match(new RegExp(`--fill-${name}: color-mix\\(in srgb, var\\(--ink\\) (\\d+)%, transparent\\);`))![1]) / 100;
      expect(fill('hover')).toBeLessThan(fill('press'));
      expect(fill('press')).toBeLessThan(fill('selected'));
      for (const paper of [look.shell, v['--card']]) {
        for (const strength of [fill('hover'), fill('selected')]) {
          const row = mix(paper, look.ink, strength);
          expect(contrast(over(v['--ink-2'], row), row), `ink-2 on a ${strength} row on ${paper}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(over(v['--ink-3'], row), row), `ink-3 on a ${strength} row on ${paper}`).toBeGreaterThanOrEqual(4.5);
        }
        // And the selected row can be told from the paper it lies on.
        expect(contrast(mix(paper, look.ink, fill('selected')), paper)).toBeGreaterThanOrEqual(1.25);
      }
      // Four ink levels, each fainter than the last; the hairline comes from the ink.
      const strength = (name: string) => Number(v[name].match(/[\d.]+\)$/)![0].slice(0, -1));
      expect(strength('--ink-2')).toBeLessThan(1);
      expect(strength('--ink-3')).toBeLessThan(strength('--ink-2'));
      expect(strength('--ink-4')).toBeLessThan(strength('--ink-3'));
      expect(v['--line']).toBe(systemDark ? 'rgba(230,238,240,0.12)' : 'rgba(20,33,31,0.1)');
      expect(contrast(look.accentInk, look.accent)).toBeGreaterThanOrEqual(4.5);
    }
    // No warm creams left in what the window is painted with.
    const all = JSON.stringify([themeVars(CALM_AIR_THEME, s.settings, false), themeVars(CALM_AIR_THEME, s.settings, true)]);
    expect(all).not.toMatch(/f4f1ec|1e1c1a|f1efea|40,30,20|60,40,20/);
    // Names older rules still use are aliases in the stylesheet, so they are not set inline (inline would beat the tokens).
    const v = themeVars(CALM_AIR_THEME, s.settings, false);
    for (const name of ['--hover', '--active', '--overlay', '--shadow', '--blur']) {
      expect(v[name], name).toBeUndefined();
      expect(foundations).toMatch(new RegExp(`${name}: (var\\(--[a-z0-9-]+\\)|0px);`));
    }
  });

  it('the label on an accent-filled button always reads (4.5:1), whatever colour the Space picked', () => {
    const s = fresh();
    const picks = [...Object.values(SWATCHES).flat().map((c) => pairFromColor(c)), ...[0, 40, 80, 120, 160, 200, 240, 280, 320].map((h) => wheelColors(h, 32, 0.9)), ...[0, 1, 2, 3, 4, 5, 6].map((i) => defaultTheme(i).colors)];
    for (const colors of picks) {
      for (const mode of ['light', 'dark'] as const) {
        for (const intensity of [0, 0.2, 0.6, 1]) {
          const v = themeVars({ colors, mode, intensity, grain: false }, s.settings, false);
          expect(contrast(v['--accent-ink'], v['--accent']), `${colors} ${mode} ${intensity}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(v['--accent'], v['--chrome-mid']), `${colors} ${mode} ${intensity} accent`).toBeGreaterThanOrEqual(3);
          expect(contrast(over(v['--ink-3'], v['--chrome-mid']), v['--chrome-mid']), `${colors} ${mode} ${intensity} ink-3`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('keeps only the four fields: extras from older versions and bad values are dropped', () => {
    const fb = CALM_AIR_THEME;
    const t = sanitizeTheme({ colors: ['#ABCDEF', '#123456'], mode: 'dark', intensity: 7, grain: 'yes' as never, gradient: { kind: 'mesh' }, motion: { kind: 'drift' }, image: { id: 'x' } } as never, fb);
    expect(t).toEqual({ colors: ['#abcdef', '#123456'], mode: 'dark', intensity: 1, grain: false });
    const { gradient: _g, ...plainFb } = fb;
    expect(sanitizeTheme({ colors: ['red', '#000'] as never, mode: 'neon' as never }, fb)).toEqual(plainFb);
    expect(sanitizeTheme(undefined, fb)).toEqual(fb);
    expect(MODES).toEqual(['light', 'dark', 'system']);
    // Settings no longer carry a look, a font or custom CSS; an old file with them still loads.
    const loaded = loadState({ ...createInitialState(), settings: { ...createInitialState().settings, look: { style: 'halo' }, font: 'mono', chromeCss: 'x{}' } });
    expect((loaded.settings as unknown as Record<string, unknown>).look).toEqual({ style: 'halo' }); // kept as unknown data, never read
    expect(loaded.spaces[0].theme).toEqual(DEFAULT_THEME);
  });

  it('a change to a Space is checked the same way', () => {
    let s = fresh();
    const id = s.spaces[0].id;
    [s] = run(s, (d) => setSpaceTheme(d, id, { intensity: 3, colors: ['#FFEEDD', '#001122'], gradient: {} } as never));
    expect(s.spaces[0].theme).toEqual({ colors: ['#ffeedd', '#001122'], mode: DEFAULT_THEME.mode, intensity: 1, grain: DEFAULT_THEME.grain, grainAmount: DEFAULT_THEME.grainAmount });
  });

  it('paints the window from the Space\'s colours: the first tints the frame, one flat tint, stronger with intensity; the second is the accent', () => {
    const s = fresh();
    const v = themeVars({ colors: ['#f2c9a0', '#e58f65'], mode: 'light', intensity: 0.55, grain: true }, s.settings, false);
    // Kite's own pages (Settings, notes, the page card) take a faint tint of the Space's colour; the text does not change.
    const card = hexToRgb(v['--card']);
    expect(card[0]).toBeGreaterThan(card[2]);
    expect(contrast(v['--card'], CALM_AIR.light.card)).toBeLessThan(1.15);
    expect(contrast(v['--ink'], v['--card'])).toBeGreaterThanOrEqual(7);
    expect(v['--ink']).toBe(CALM_AIR.light.ink);
    // A plain colour is one tint, never a gradient.
    expect(v['--backdrop']).toMatch(hex);
    expect(v['--backdrop']).toBe(v['--chrome-mid']);
    expect(v['--tint-1']).toBe('#f2c9a0');
    expect(v['--tint-2']).toBe('#e58f65');
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(v['--backdrop'].slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(b); // the frame took the Space's warm hue
    expect(g).toBeGreaterThan(b);
    const faint = themeVars({ colors: ['#f2c9a0', '#e58f65'], mode: 'light', intensity: 0, grain: true }, s.settings, false);
    expect(contrast(faint['--backdrop'], '#ffffff')).toBeLessThan(contrast(v['--backdrop'], '#ffffff'));
    // San Francisco on a Mac; the bundled Figtree everywhere else.
    expect(v['--font']).toMatch(/^-apple-system, .*'Figtree'/);
    expect(v['--grain-opacity']).toBe('0.16');
    const dark = themeVars({ colors: ['#f2c9a0', '#e58f65'], mode: 'dark', intensity: 0.55, grain: false }, s.settings, false);
    expect(contrast(dark['--card'], CALM_AIR.dark.card)).toBeLessThan(1.15);
    expect(themeVars({ colors: ['#f2c9a0', '#e58f65'], mode: 'light', intensity: 1, grain: false }, s.settings, false)['--card']).not.toBe(v['--card']); // more intensity, more tint
    expect(dark['--grain-opacity']).toBe('0');
  });

  it('text stays readable on every swatch, both modes, at the default intensity', () => {
    const s = fresh();
    for (const c of Object.values(SWATCHES).flat()) {
      for (const mode of ['light', 'dark'] as const) {
        const theme = { colors: pairFromColor(c), mode, intensity: DEFAULT_THEME.intensity, grain: false };
        const r = readability(theme, s.settings, false);
        expect(r.text, `${c} ${mode}`).toBeGreaterThanOrEqual(4.5);
        expect(r.accent, `${c} ${mode} accent`).toBeGreaterThanOrEqual(3);
        const v = themeVars(theme, s.settings, false);
        expect(contrast(v['--ink'], v['--chrome-mid'])).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('built-in pictures', () => {
  it('each picture brings its colours and light or dark; none goes back to plain colours; only Kite\'s own ids are kept', async () => {
    const { BACKDROPS, backdropPatch, isBackdrop } = await import('@shared/backdrops');
    expect(BACKDROPS).toHaveLength(11);
    for (const b of BACKDROPS) {
      expect(b.colors.every((c) => hex.test(c))).toBe(true);
      expect(backdropPatch(b.id)).toEqual({ backdrop: b.id, colors: b.colors, mode: b.tone });
    }
    expect(backdropPatch(null)).toEqual({ backdrop: undefined });
    expect(isBackdrop('https://evil.example/x.jpg')).toBe(false);
    expect(sanitizeTheme({ ...DEFAULT_THEME, backdrop: 'dawn' }, DEFAULT_THEME).backdrop).toBe('dawn');
    expect(sanitizeTheme({ ...DEFAULT_THEME, backdrop: '../../etc' as never }, DEFAULT_THEME)).not.toHaveProperty('backdrop');
  });

  it('a home page "scene" saved by an earlier version becomes the Space\'s picture', () => {
    const old = { ...createInitialState(), home: { widgets: [], scene: 'ember', showGreeting: true, showFrequent: false, showHints: true } };
    const s = loadState(JSON.parse(JSON.stringify(old)));
    expect(s.spaces[0].theme).toMatchObject({ backdrop: 'ember', mode: 'dark' });
    expect(s.home).not.toHaveProperty('scene');
  });

  it('the window paints the picture behind a matching colour, and text on the chrome stays readable for every picture', async () => {
    const { BACKDROPS, backdropPatch } = await import('@shared/backdrops');
    const s = fresh();
    for (const b of BACKDROPS) {
      const theme = sanitizeTheme({ ...DEFAULT_THEME, ...backdropPatch(b.id) }, DEFAULT_THEME);
      const v = themeVars(theme, s.settings, false);
      expect(v['--backdrop']).toContain(`${b.id}.jpg") center / cover no-repeat, #`);
      expect(v['--wash']).toMatch(/^rgba\(/);
      expect(readability(theme, s.settings, false).text, b.id).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('your own gradient and picture; the new default for everyone', () => {
  it('a gradient keeps 2–4 valid colours and a whole angle; picking it sets the theme colours from its ends', () => {
    expect(sanitizeGradient({ colors: ['#AA0000', 'nope', '#00bb00', '#0000cc', '#111111', '#222222'], angle: 725.4 })).toEqual({ colors: ['#aa0000', '#00bb00', '#0000cc', '#111111'], angle: 5 });
    expect(sanitizeGradient({ colors: ['#aa0000'], angle: 0 })).toBeUndefined();
    expect(sanitizeGradient('x')).toBeUndefined();
    expect(gradientPatch({ colors: ['#101020', '#303060', '#5050a0'], angle: 90 })).toMatchObject({ gradient: { colors: ['#101020', '#303060', '#5050a0'], angle: 90 }, colors: ['#101020', '#5050a0'], backdrop: undefined, photo: undefined });
    const start = starterGradient({ colors: ['#ff0000', '#0000ff'] });
    expect(start.colors).toHaveLength(3);
    expect(start.colors[0]).toBe('#ff0000');
  });

  it('only one background at a time: your picture, else a built-in one, else your gradient', () => {
    const fb = DEFAULT_THEME;
    const all = { ...fb, photo: { id: 'img-abc123-xyz', tone: 'dark' as const }, backdrop: 'dawn' as const, gradient: { colors: ['#000000', '#ffffff'], angle: 10 } };
    expect(sanitizeTheme(all, fb)).toMatchObject({ photo: { id: 'img-abc123-xyz', tone: 'dark' } });
    expect(sanitizeTheme(all, fb)).not.toHaveProperty('backdrop');
    expect(sanitizeTheme({ ...all, photo: undefined }, fb)).not.toHaveProperty('gradient');
    expect(sanitizeTheme({ ...all, photo: { id: '../../x', tone: 'dark' } } as never, fb)).toMatchObject({ backdrop: 'dawn' });
    expect(photoPatch('img-1a2b3c', 0.8, ['#eeeeee', '#3366cc'])).toEqual({ ...PLAIN, photo: { id: 'img-1a2b3c', tone: 'light' }, colors: ['#eeeeee', '#3366cc'], mode: 'light' });
    expect(photoPatch('img-1a2b3c', 0.2, ['#111111', '#3366cc']).mode).toBe('dark');
  });

  it('every Space of a file from before theme versions moves to the default once; after that its theme is left alone', () => {
    const old = createInitialState();
    delete (old.settings as { themeVersion?: number }).themeVersion;
    old.spaces[0].theme = { colors: ['#cfe4ff', '#4a7fe0'], mode: 'light', intensity: 0.5, grain: false };
    const once = loadState(JSON.parse(JSON.stringify(old)));
    expect(once.spaces[0].theme).toEqual(DEFAULT_THEME);
    expect(once.settings.themeVersion).toBe(THEME_VERSION);
    once.spaces[0].theme = { colors: ['#cfe4ff', '#4a7fe0'], mode: 'light', intensity: 0.5, grain: false };
    expect(loadState(JSON.parse(JSON.stringify(once))).spaces[0].theme.mode).toBe('light');
  });

  it('moving to Calm Air: a Space still on the previous default moves to it in its own hue', () => {
    // What Kite saved before Calm Air: theme version 2, the first Space on "Quiet", the second on Quiet in the second Space's hue.
    const quiet = { colors: ['#7b82a8', '#8f8cff'], mode: 'dark', intensity: 0.2, grain: false } as const;
    const old = createInitialState();
    old.settings.themeVersion = 2;
    old.spaces[0].theme = { ...quiet, colors: [...quiet.colors] };
    old.spaces.push({ ...old.spaces[0], id: 'space-two', name: 'Work', theme: { ...quiet, colors: ['#7ba89a', '#8cffef'] } });
    const s = loadState(JSON.parse(JSON.stringify(old)));
    expect(s.spaces[0].theme).toEqual(DEFAULT_THEME);
    expect(s.spaces[1].theme).toEqual(defaultTheme(1));
    expect(s.settings.themeVersion).toBe(THEME_VERSION);
    // The hue goes with the Space, not with where it now is in the list.
    expect(migrateTheme({ ...quiet, colors: ['#7ba89a', '#8cffef'] }, 2, 0)).toEqual(defaultTheme(1));
    expect(migrateTheme({ ...quiet, colors: ['#a87b95', '#ff8cb9'] }, 2, 5)).toEqual(defaultTheme(2));
  });

  it('moving to Calm Air: a Space you changed in any way is left exactly as it was', () => {
    const quiet = { colors: ['#7b82a8', '#8f8cff'] as [string, string], mode: 'dark' as const, intensity: 0.2, grain: false };
    const changed = [
      { ...quiet, mode: 'light' as const },
      { ...quiet, intensity: 0.35 },
      { ...quiet, grain: true },
      { ...quiet, colors: ['#7b82a8', '#ff8a4c'] as [string, string] },
      { ...quiet, backdrop: 'dawn' as const },
      { ...quiet, gradient: { colors: ['#101020', '#5050a0'], angle: 90 } },
      { colors: ['#2d4468', '#1f3a7a'] as [string, string], mode: 'dark' as const, intensity: 0.6, grain: false },
    ];
    for (const theme of changed) {
      const old = createInitialState();
      old.settings.themeVersion = 2;
      old.spaces[0].theme = theme;
      const s = loadState(JSON.parse(JSON.stringify(old)));
      expect(s.spaces[0].theme, JSON.stringify(theme)).toEqual(theme);
      expect(s.settings.themeVersion).toBe(THEME_VERSION);
    }
    // Already on this version: nothing moves, even a theme that looks like the old default.
    expect(migrateTheme(quiet, THEME_VERSION, 0)).toBe(quiet);
  });

  it('text on the chrome stays readable on the default and every new Space hue, in both modes', () => {
    const s = fresh();
    for (let i = 0; i < 7; i++) {
      const theme = defaultTheme(i);
      for (const systemDark of [false, true]) {
        const v = themeVars(theme, s.settings, systemDark);
        expect(v['--backdrop']).toMatch(/^linear-gradient\(135deg, color\(display-p3/); // Arc's measured gradient
        expect(readability(theme, s.settings, systemDark).text, `space ${i}`).toBeGreaterThanOrEqual(4.5);
        expect(readability(theme, s.settings, systemDark).accent, `space ${i} accent`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('Theme presets', () => {
  it('offers the default (Kite) first, then Calm Air and the other looks; picking one sets its gradient, accent and mode in one go', () => {
    expect(THEME_PRESETS.slice(0, 8).map((p) => p.id)).toEqual(['kite', 'quiet', 'tide', 'ember', 'forest', 'rosewood', 'graphite', 'dawn']);
    let s = fresh();
    const id = s.spaces[0].id;
    // A new Kite is already on the first preset, Kite.
    expect(THEME_PRESETS[0].name).toBe('Kite');
    expect(THEME_PRESETS[1].name).toBe('Calm Air');
    expect(presetOf(s.spaces[0].theme)).toBe('kite');
    for (const p of THEME_PRESETS) {
      [s] = run(s, (d) => setSpaceTheme(d, id, presetPatch(p.id)));
      const t = s.spaces[0].theme;
      expect(t).toMatchObject({ mode: p.mode, intensity: p.intensity, colors: [p.gradient ? p.gradient.colors[0] : p.base, p.accent] });
      expect(t.gradient).toEqual(p.gradient);
      expect(t).not.toHaveProperty('pattern');
      if (p.grain !== undefined) expect(grainOf(t)).toBe(p.grain);
      expect(t.backdrop).toBeUndefined();
      expect(presetOf(t)).toBe(p.id);
      // Every preset stays readable at the default intensity.
      expect(readability(t, s.settings, false).ok, p.id).toBe(true);
    }
    expect(presetPatch('nope')).toEqual({});
    // Changing a colour by hand leaves the preset.
    [s] = run(s, (d) => setSpaceTheme(d, id, { ...PLAIN, colors: ['#112233', '#445566'] }));
    expect(presetOf(s.spaces[0].theme)).toBeNull();
  });

  it('every look is distinct, valid and readable in light and dark', () => {
    expect(THEME_PRESETS).toHaveLength(28);
    expect(new Set(THEME_PRESETS.map((p) => p.id)).size).toBe(THEME_PRESETS.length);
    expect(new Set(THEME_PRESETS.map((p) => p.name)).size).toBe(THEME_PRESETS.length);
    const s = fresh();
    for (const p of THEME_PRESETS) {
      for (const c of [...(p.gradient?.colors ?? [p.base ?? p.accent]), p.accent]) expect(c, p.id).toMatch(hex);
      expect(p.gradient ? p.gradient.colors.length : 2, p.id).toBeGreaterThanOrEqual(2);
      // Kite's own look keeps Arc's four measured corners; the others have two or three.
      expect(p.gradient?.colors.length ?? 2, p.id).toBeLessThanOrEqual(p.id === 'kite' ? 4 : 3);
      const t = { ...s.spaces[0].theme, ...presetPatch(p.id) };
      // The page it is on follows the look's own mode; the accent is readable on the sidebar either way.
      const r = readability(t, s.settings, p.mode === 'dark');
      expect(r.accent, `${p.id} accent`).toBeGreaterThanOrEqual(4.5);
      expect(r.text, `${p.id} text`).toBeGreaterThanOrEqual(4.5);
    }
    expect(THEME_PRESETS.slice(8).some((p) => p.mode === 'light') && THEME_PRESETS.slice(8).some((p) => p.mode === 'dark')).toBe(true);
    expect(THEME_PRESETS.slice(8).some((p) => p.grain)).toBe(true);
  });

  it('a saved theme with the old pattern fields loads without them and is otherwise unchanged', () => {
    const fb = DEFAULT_THEME;
    const saved = { colors: ['#112233', '#445566'] as [string, string], mode: 'dark' as const, intensity: 0.5, grain: true, gradient: { colors: ['#101020', '#5050a0'], angle: 90 } };
    const loaded = sanitizeTheme({ ...saved, pattern: 'dots', patternStrength: 0.8 } as never, fb);
    expect(loaded).toEqual(sanitizeTheme(saved, fb));
    expect(loaded).toMatchObject(saved);
    expect(loaded).not.toHaveProperty('pattern');
    expect(loaded).not.toHaveProperty('patternStrength');
  });
});

describe('the colour field and its dots', () => {
  it('a point and its colour are the same thing: a colour from the field goes back to where it was', () => {
    for (const x of [0, 0.1, 0.37, 0.62, 0.9]) {
      for (const y of [0, 0.25, 0.5, 0.75, 1]) {
        const c = colourAt({ x, y });
        expect(c).toMatch(hex);
        const p = pointOf(c);
        expect(p.x).toBeCloseTo(x, 1);
        expect(p.y).toBeCloseTo(y, 1);
      }
    }
  });

  it('the right edge is its own hue, not the left edge again, and the arrow keys never wrap', () => {
    const right = pointOf(colourAt({ x: 1, y: 0.5 }));
    expect(right.x).toBeCloseTo(1, 2);
    expect(colourAt({ x: 1, y: 0.5 })).not.toBe(colourAt({ x: 0, y: 0.5 }));
    expect(nudge(right, 'ArrowRight', 0.1).x).toBe(1);
    expect(nudge({ x: 0, y: 0.5 }, 'ArrowLeft', 0.1).x).toBe(0);
  });

  it('across is the hue, down goes from light to dark, and points outside the field are held at its edge', () => {
    expect(hexToHsl(colourAt({ x: 0.5, y: 0.5 }))[0]).toBeCloseTo(180, -1);
    expect(hexToHsl(colourAt({ x: 0.5, y: 0 }))[2]).toBeCloseTo(FIELD.lightest, 1);
    expect(hexToHsl(colourAt({ x: 0.5, y: 1 }))[2]).toBeCloseTo(FIELD.darkest, 1);
    expect(colourAt({ x: 3, y: -2 })).toBe(colourAt({ x: 1, y: 0 }));
    expect(pointOf('#ffffff').y).toBe(0);
    expect(pointOf('#000000').y).toBe(1);
  });

  it('a point goes back to where it was at every Vivid, grey included, away from the extremes', () => {
    for (const vivid of [0, 0.25, DEFAULT_VIVID, 1]) {
      for (const x of [0.05, 0.3, 0.62, 0.95]) {
        for (const y of [0.15, 0.5, 0.85]) {
          const p = pointOf(colourAt({ x, y }, vivid));
          expect(Math.abs(p.x - x), `vivid ${vivid} at ${x},${y}`).toBeLessThan(vivid === 0 ? 0.04 : 0.02);
          expect(p.y).toBeCloseTo(y, 1);
        }
      }
    }
  });

  it('Vivid reads back from the colours alone, and a colour from the old field (saturation 0.6) reads as the default', () => {
    for (const vivid of [0, 0.3, 0.6, 1]) {
      expect(vividOf([colourAt({ x: 0.4, y: 0.5 }, vivid), colourAt({ x: 0.8, y: 0.3 }, vivid)])).toBeCloseTo(vivid, 1);
    }
    expect(vividOf([hslToHex(200, 0.6, 0.5)])).toBeCloseTo(DEFAULT_VIVID, 1);
  });

  it('at Vivid 0 the whole field is grey, and white and black are reachable at the top and bottom', () => {
    for (const x of [0, 0.4, 1]) {
      const [h, s] = [0, hexToHsl(colourAt({ x, y: 0.5 }, 0))[1]];
      expect(h).toBe(0);
      expect(s).toBeLessThan(0.1);
    }
    const [tr, tg, tb] = [1, 3, 5].map((i) => parseInt(colourAt({ x: 0.3, y: 0 }, 0).slice(i, i + 2), 16));
    expect(Math.min(tr, tg, tb)).toBeGreaterThanOrEqual(0xf0);
    const [br, bg, bb] = [1, 3, 5].map((i) => parseInt(colourAt({ x: 0.3, y: 1 }, 0).slice(i, i + 2), 16));
    expect(Math.max(br, bg, bb)).toBeLessThanOrEqual(0x0f);
    expect(hexToHsl(colourAt({ x: 0.3, y: 0 }, 1))[2]).toBeCloseTo(FIELD.lightest, 1);
  });

  it('dots keep their hue when Vivid goes to 0 and back up, at any lightness, including white and black', () => {
    for (const y of [0, 0.5, 1]) {
      const points = [{ x: 0.2, y }, { x: 0.75, y }];
      const grey = fieldOf(points.map((p) => colourAt(p, 0)), { vivid: 0, points });
      expect(grey.points).toEqual(points);
      const again = points.map((p) => colourAt(p, 0.6));
      expect(again).toEqual(fieldOf(again, { vivid: 0.6, points }).points.map((p) => colourAt(p, 0.6)));
    }
    const unknown = fieldOf([colourAt({ x: 0.5, y: 0.5 }, 0.8)]);
    expect(unknown.vivid).toBeCloseTo(0.8, 1);
    expect(unknown.points[0].x).toBeCloseTo(0.5, 1);
  });

  it('arrow keys move a point by a step and stop at the edge', () => {
    expect(nudge({ x: 0.5, y: 0.5 }, 'ArrowRight', 0.1)).toEqual({ x: 0.6, y: 0.5 });
    expect(nudge({ x: 0.5, y: 0.5 }, 'ArrowUp', 0.1)).toEqual({ x: 0.5, y: 0.4 });
    expect(nudge({ x: 0, y: 1 }, 'ArrowLeft', 0.1)).toEqual({ x: 0, y: 1 });
    expect(nudge({ x: 0, y: 1 }, 'ArrowDown', 0.1)).toEqual({ x: 0, y: 1 });
    expect(nudge({ x: 0.2, y: 0.2 }, 'Enter', 0.1)).toEqual({ x: 0.2, y: 0.2 });
  });

  it('one dot is a plain colour and two or three are a gradient, both read back as the same dots', () => {
    const base = { ...CALM_AIR_THEME, gradient: { colors: ['#000000', '#111111'], angle: 45 } };
    const one = dotsPatch(['#2b3a67'], base);
    expect(one).toMatchObject({ colors: pairFromColor('#2b3a67'), gradient: undefined, backdrop: undefined, photo: undefined });
    expect(dotsOf({ ...CALM_AIR_THEME, ...one })).toEqual(['#2b3a67']);
    const three = dotsPatch(['#2b3a67', '#a83a8a', '#f6c9b0'], base);
    expect(three.gradient).toEqual({ colors: ['#2b3a67', '#a83a8a', '#f6c9b0'], angle: 45 });
    expect(dotsOf({ ...CALM_AIR_THEME, ...three })).toEqual(['#2b3a67', '#a83a8a', '#f6c9b0']);
    // A four-stop gradient (the default look) shows at most MAX_DOTS dots: first, middle, last.
    const four = { gradient: { colors: ['#111111', '#222222', '#333333', '#444444'], angle: 135 } };
    expect(dotsOf({ ...CALM_AIR_THEME, ...four })).toEqual(['#111111', '#333333', '#444444']);
    expect(dotsOf(DEFAULT_THEME).length).toBeLessThanOrEqual(MAX_DOTS);
    expect(dotsPatch(['#2b3a67', '#a83a8a'], CALM_AIR_THEME).gradient?.angle).toBe(160);
    expect(MAX_DOTS).toBe(3);
  });

  it('a dot added after the last is a turn round the hue at the same lightness', () => {
    const [h1, , l1] = hexToHsl('#2b3a67');
    const [h2, , l2] = hexToHsl(addedDot(['#2b3a67']));
    expect(h2 - h1).toBeCloseTo(50, -1);
    expect(l2).toBeCloseTo(l1, 1);
  });

  it('grain reads the old on/off switch until a level is set, and the switch follows the level', () => {
    expect(grainOf({ grain: false })).toBe(0);
    expect(grainOf({ grain: true })).toBe(0.5);
    expect(grainOf({ grain: false, grainAmount: 0.8 })).toBe(0.8);
    expect(grainPatch(0.8)).toEqual({ grainAmount: 0.8, grain: true });
    expect(grainPatch(0)).toEqual({ grainAmount: 0, grain: false });
    const s = fresh();
    expect(themeVars({ ...CALM_AIR_THEME, grain: true }, s.settings, false)['--grain-opacity']).toBe('0.16');
    expect(themeVars({ ...CALM_AIR_THEME, ...grainPatch(1) }, s.settings, false)['--grain-opacity']).toBe('0.32');
    expect(themeVars({ ...CALM_AIR_THEME, ...grainPatch(1), mode: 'dark' }, s.settings, false)['--grain-opacity']).toBe('0.2');
    expect(sanitizeTheme({ ...CALM_AIR_THEME, grainAmount: 7 }, CALM_AIR_THEME).grainAmount).toBe(1);
    expect(sanitizeTheme({ ...CALM_AIR_THEME, grainAmount: 'lots' as never }, CALM_AIR_THEME).grainAmount).toBeUndefined();
  });

  it('picks the ink by relative luminance and asks for a plate where neither ink reaches 5:1', () => {
    expect(gradientTone({ colors: ['#ffffff', '#f0f0f0'] })).toBe('light');
    expect(gradientTone({ colors: ['#101820', '#202830'] })).toBe('dark');
    // The mid-green Forest look: light ink, but only about 4.4:1 against its average colour.
    const forest = { colors: ['#1f6b5c', '#2f8a5a', '#5a9a3a'] };
    expect(gradientTone(forest)).toBe('dark');
    expect(gradientNeedsPlate(forest)).toBe(true);
    expect(gradientNeedsPlate({ colors: ['#101820', '#202830'] })).toBe(false);
    expect(gradientNeedsPlate({ colors: ['#ffffff', '#f4f1ec'] })).toBe(false);
  });
});
