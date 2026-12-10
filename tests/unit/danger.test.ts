import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { THEME_PRESETS, DEFAULT_THEME, presetPatch } from '@shared/spaceTheme';
import type { SpaceTheme } from '@shared/types';
import { fresh } from './helpers';
import { contrast, hexToRgb, themeVars } from '../../src/renderer/theme';

const css = readFileSync(join(__dirname, '../../src/renderer/styles/foundations.css'), 'utf8');
/** The `--danger` of the dark block and of the light one. */
const NIGHT_DANGER = css.match(/\[data-theme='dark'\] \{[^}]*--danger: (#[0-9a-f]{6})/)![1];
/** How strong the red wash behind red text is, at night. */
const NIGHT_WASH = Number(css.match(/\[data-theme='dark'\] \{[^}]*--danger-soft: rgba\([^)]*, ([\d.]+)\)/)![1]);
const DAY_DANGER = css.match(/\.app \{[^}]*?--danger: (#[0-9a-f]{6})/s)![1];

const hex = (c: number[]) => `#${c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
/** `fg` at `alpha` laid over `bg`. */
const over = (fg: string, alpha: number, bg: string) => {
  const f = hexToRgb(fg);
  const b = hexToRgb(bg);
  return hex(b.map((v, i) => v + (f[i] - v) * alpha));
};
const mixAll = (colors: string[]): number[] => colors.map(hexToRgb).reduce<number[]>((acc, c, i) => (i ? acc.map((v, k) => v + (c[k] - v) / (i + 1)) : c), [0, 0, 0]);

/** Every plain background red text sits on in a dark look: the frame, the page card, the raised sheets, and a field or a red wash on them. */
function dark(theme: SpaceTheme): { name: string; bg: string; wash?: boolean }[] {
  const s = fresh();
  const v = themeVars({ ...theme, mode: 'dark' }, s.settings, true);
  const arc = !!theme.arc && !!theme.gradient;
  const frame = arc ? hex(mixAll(theme.gradient!.colors)) : v['--chrome-mid'];
  const sheets = { frame, card: v['--card'], s1: v['--surface-1'], s2: v['--surface-2'], s3: v['--surface-3'] };
  const ink = arc ? '#dedffd' : v['--ink'].match(/#[0-9a-f]{6}/)?.[0] ?? '#ffffff';
  return Object.entries(sheets).flatMap(([name, bg]) => [
    { name, bg },
    { name: `${name}+field`, bg: over(ink, 0.07, bg) },
    { name: `${name}+red wash`, bg: over(NIGHT_DANGER, NIGHT_WASH, bg), wash: true },
  ]);
}

describe('the night red', () => {
  it('is text (4.5:1) on every dark look: frame, card, sheets, fields and the red wash', () => {
    const themes: SpaceTheme[] = [DEFAULT_THEME, ...THEME_PRESETS.filter((p) => p.mode === 'dark').map((p) => ({ ...DEFAULT_THEME, ...presetPatch(p.id) } as SpaceTheme))];
    const worst: { ratio: number; where: string }[] = [];
    for (const t of themes) {
      for (const intensity of [0, 0.65, 1]) {
        for (const { name, bg } of dark({ ...t, intensity })) worst.push({ ratio: contrast(NIGHT_DANGER, bg), where: `${t.colors[0]} ${intensity} ${name} ${bg}` });
      }
    }
    worst.sort((a, b) => a.ratio - b.ratio);
    expect(worst[0].ratio, worst[0].where).toBeGreaterThanOrEqual(4.5);
  });

  it('leaves the day red as DESIGN.md has it', () => {
    expect(DAY_DANGER).toBe('#b3261e');
    expect(contrast(DAY_DANGER, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});
