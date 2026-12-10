import { describe, expect, it } from 'vitest';
import { clearHistory, exportBackup, readBackup, resetAppearance, resetShortcuts, setShortcut, shortcutConflict, updateSettings, reservedShortcuts } from '@shared/settings';
import { DEFAULT_SHORTCUTS } from '@shared/defaults';
import { DEFAULT_THEME, presetPatch } from '@shared/spaceTheme';
import { newTab } from '@shared/ops';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Settings } from '@shared/types';
import { ARC_SPRINGS, springDuration } from '@shared/designTokens';
import { themeVars, contrast, motionScale } from '../../src/renderer/theme';
import { fresh, run, T0 } from './helpers';

describe('settings', () => {
  it('keeps numbers within limits and rejects bad search templates', () => {
    let s = fresh();
    [s] = run(s, (d) => updateSettings(d, { sidebarWidth: 9999, fontScale: 0.1, radius: -4, gap: 12.6, favoritesColumns: 10 }));
    expect(s.settings).toMatchObject({ sidebarWidth: 440, fontScale: 0.85, radius: 0, gap: 13, favoritesColumns: 6 });
    [s] = run(s, (d) => updateSettings(d, { sidebarWidth: NaN }));
    expect(s.settings.sidebarWidth).toBe(228);
    const before = s.settings.searchEngine;
    [s] = run(s, (d) => updateSettings(d, { searchEngine: 'https://no-placeholder.com' }));
    expect(s.settings.searchEngine).toBe(before);
    [s] = run(s, (d) => updateSettings(d, { searchEngine: 'javascript:%s' }));
    expect(s.settings.searchEngine).toBe(before);
    [s] = run(s, (d) => updateSettings(d, { searchEngine: 'https://search.example/?q=%s' }));
    expect(s.settings.searchEngine).toBe('https://search.example/?q=%s');
  });

  it('search suggestions are off unless switched on, and only ever a boolean', () => {
    let s = fresh();
    expect(s.settings.searchSuggestions).toBe(false);
    [s] = run(s, (d) => updateSettings(d, { searchSuggestions: true }));
    expect(s.settings.searchSuggestions).toBe(true);
    [s] = run(s, (d) => updateSettings(d, { searchSuggestions: 'yes' as unknown as boolean }));
    expect(s.settings.searchSuggestions).toBe(true);
    [s] = run(s, (d) => updateSettings(d, { searchSuggestions: undefined as unknown as boolean }));
    expect(s.settings.searchSuggestions).toBe(false);
  });

  it('reset appearance keeps other choices', () => {
    let s = fresh();
    [s] = run(s, (d) => updateSettings(d, { sidebarSide: 'right', radius: 2, archiveAfterMs: null }));
    [s] = run(s, (d) => resetAppearance(d));
    expect(s.settings).toMatchObject({ sidebarSide: 'left', radius: 5, archiveAfterMs: null });
  });
});

describe('shortcuts', () => {
  it('detects conflicts and moves a shortcut from the other action', () => {
    let s = fresh();
    expect(shortcutConflict(s, 'newNote', 'mod+t')).toBe('commandBar');
    let cleared: string | null;
    [s, cleared] = run(s, (d) => setShortcut(d, 'newNote', 'mod+t'));
    expect(cleared).toBe('commandBar');
    expect(s.settings.shortcuts).toMatchObject({ newNote: 'mod+t', commandBar: '' });
  });

  it('the little window shortcut is also the global hotkey', () => {
    let s = fresh();
    [s] = run(s, (d) => setShortcut(d, 'littleWindow', 'mod+shift+l'));
    expect(s.settings.littleHotkey).toBe('mod+shift+l');
  });

  it('resets one or all', () => {
    let s = fresh();
    [s] = run(s, (d) => setShortcut(d, 'newNote', 'mod+t'));
    [s] = run(s, (d) => resetShortcuts(d, 'commandBar'));
    expect(s.settings.shortcuts.commandBar).toBe('mod+t');
    expect(s.settings.shortcuts.newNote).toBe(''); // gave its keys back
    [s] = run(s, (d) => resetShortcuts(d));
    expect(s.settings.shortcuts).toEqual(DEFAULT_SHORTCUTS);
  });
});

describe('backup', () => {
  it('round-trips everything and rejects other files', () => {
    let s = fresh();
    [s] = run(s, (d) => newTab(d, { url: 'https://a.com', now: T0 }));
    const back = readBackup(exportBackup(s));
    expect(back.state.items).toEqual(s.items);
    expect(back.state.spaces).toEqual(s.spaces);
    expect(back).toMatchObject({ spaces: 1, tabs: 1, notes: 0, boosts: 0, scriptsRemoved: 0 });
    expect(() => readBackup('{"kind":"other"}')).toThrow(/isn’t a Kite backup/);
    expect(() => readBackup('garbage')).toThrow(/isn’t a Kite backup/);
    expect(() => readBackup('{"kind":"kite-backup","state":null}')).toThrow(/isn’t a Kite backup/);
    expect(() => readBackup('{"kind":"kite-backup","state":{"hello":1}}')).toThrow(/damaged or empty/);
  });

  it('a motion feel an older version saved (Smooth, Springy) comes back as Calm, whether it is set or restored', () => {
    for (const old of ['smooth', 'spring'] as const) {
      let s = fresh();
      [s] = run(s, (d) => updateSettings(d, { motionFeel: old }));
      expect(s.settings.motionFeel, old).toBe('style');
      const saved = JSON.parse(exportBackup(s));
      saved.state.settings.motionFeel = old;
      expect(readBackup(JSON.stringify(saved)).state.settings.motionFeel, old).toBe('style');
    }
    let s = fresh();
    [s] = run(s, (d) => updateSettings(d, { motionFeel: 'bouncy' }));
    expect(s.settings.motionFeel).toBe('bouncy');
  });

  it('restoring never brings Boost scripts in', () => {
    let s = fresh();
    [s] = run(s, (d) => {
      d.boosts.push({ id: 'b', name: 'x', domain: 'bank.example', enabled: true, css: 'p{}', js: 'steal()', zaps: [], createdAt: 0, updatedAt: 0 });
    });
    const back = readBackup(exportBackup(s));
    expect(back.scriptsRemoved).toBe(1);
    expect(back.state.boosts[0]).toMatchObject({ css: 'p{}', js: '' });
  });

  it('clears history', () => {
    let s = fresh();
    [s] = run(s, (d) => newTab(d, { url: 'https://a.com', now: T0 }));
    expect(s.history).toHaveLength(1);
    [s] = run(s, (d) => clearHistory(d));
    expect(s.history).toEqual([]);
  });
});

describe('theme colors', () => {
  it('accent stays readable on the sidebar for every preset, light and dark', () => {
    const s = fresh();
    for (const colors of [['#f2c9a0', '#e58f65'], ['#fbe38e', '#f29e4c'], ['#3a4256', '#141824'], ['#ffffff', '#ffffff']] as [string, string][]) {
      for (const mode of ['light', 'dark'] as const) {
        const v = themeVars({ colors, mode, intensity: 0.55, grain: true }, s.settings, false);
        expect(contrast(v['--accent'], v['--chrome-mid'])).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe('the default Kite look', () => {
  // Display P3 numbers read as sRGB, which is how the look's inks were measured.
  const hex = (p3: string) => '#' + p3.replace('display-p3', '').match(/[\d.]+/g)!.slice(0, 3).map((n) => Math.round(Number(n) * 255).toString(16).padStart(2, '0')).join('');

  it('secondary and tertiary text reach 4.5:1 on the raised sheets and the URL pill', () => {
    const s = fresh();
    const v = themeVars({ ...DEFAULT_THEME, ...presetPatch('kite') }, s.settings, false);
    // The URL pill is the lightest paper the inks sit on: the frame with the field fill over it.
    const pill = '#40384f';
    for (const paper of [v['--surface-1'], v['--surface-2'], v['--surface-3'], v['--card'], pill]) {
      expect(contrast(hex(v['--ink-2']), paper)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex(v['--ink-3']), paper)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('motion feel', () => {
  /** The furthest a CSS easing travels (1 = its resting place; above 1 it overshoots). */
  const peak = (ease: string) => {
    const n = ease.match(/-?[\d.]+/g)!.map(Number);
    if (ease.startsWith('linear(')) return Math.max(...n);
    // cubic-bezier(x1, y1, x2, y2): sample the curve's y.
    const [, y1, , y2] = n;
    return Math.max(...Array.from({ length: 101 }, (_, i) => i / 100).map((u) => 3 * (1 - u) ** 2 * u * y1 + 3 * (1 - u) * u ** 2 * y2 + u ** 3));
  };

  it('no feel sends a press past its resting place unless it is Bouncy, and the feel is one length factor on every duration', () => {
    const s = fresh();
    const vars = (motionFeel: typeof s.settings.motionFeel, motionSpeed = 1) => themeVars(s.spaces[0].theme, { ...s.settings, motionFeel, motionSpeed }, false);
    // A feel an older version saved (smooth, spring) is Calm: it settles straight back like Calm does.
    for (const feel of ['style', 'smooth', 'spring', 'snappy'] as const) expect(peak(vars(feel)['--press-ease']), feel).toBeLessThanOrEqual(1);
    expect(peak(vars('bouncy')['--press-ease'])).toBeGreaterThan(1.02);
    // Nothing that arrives or leaves has its own curve any more: no feel sets --ease or --dur.
    expect(vars('bouncy')).not.toHaveProperty('--ease');
    expect(vars('bouncy')).not.toHaveProperty('--dur');
    // The default is the stylesheet's own timing, and the speed setting divides every length.
    expect(vars('style')).toMatchObject({ '--speed': '1', '--press-dur': '120ms', '--press-ease': 'cubic-bezier(0.23, 1, 0.32, 1)' });
    expect(vars('style', 2)).toMatchObject({ '--speed': '0.5', '--press-dur': '60ms' });
    expect(vars('style', 0.5)['--speed']).toBe('2');
  });

  it('each of the three feels is felt: Snappy is clearly quicker than Calm and Bouncy clearly longer, at every speed, and a saved Smooth or Springy runs as Calm', () => {
    for (const speed of [0.5, 1, 2]) {
      const k = (motionFeel: Settings['motionFeel']) => motionScale({ motionFeel, motionSpeed: speed });
      expect(k('snappy')).toBeLessThan(k('style') * 0.7);
      expect(k('bouncy')).toBeGreaterThan(k('style') * 1.4);
      expect(k('smooth')).toBe(k('style'));
      expect(k('spring')).toBe(k('style'));
      expect(k('style')).toBeCloseTo(1 / speed, 6);
    }
    // Sheets (140 ms exit, 180 ms pop), glides and Space changes all multiply by --speed: Snappy halves a 280 ms move to 168 ms.
    expect(280 * motionScale({ motionFeel: 'snappy', motionSpeed: 1 })).toBeCloseTo(168, 6);
  });

  it('spring settle times follow the feel and the speed, so the sidebar and Peek slow down with the slider', () => {
    const s = fresh();
    const dur = (motionFeel: Settings['motionFeel'], motionSpeed: number, name = 'firmFast') =>
      parseInt(themeVars(s.spaces[0].theme, { ...s.settings, motionFeel, motionSpeed }, false)[`--spring-${name}-dur`]);
    const base = springDuration(ARC_SPRINGS.firmFast);
    expect(dur('style', 1)).toBe(base);
    expect(dur('style', 0.5)).toBe(base * 2);
    expect(dur('style', 2)).toBe(Math.round(base / 2));
    expect(dur('snappy', 1)).toBeLessThan(base * 0.7);
    expect(dur('bouncy', 1)).toBeGreaterThan(base * 1.15);
    for (const name of Object.keys(ARC_SPRINGS)) expect(dur('style', 0.5, name), name).toBe(Math.round(springDuration(ARC_SPRINGS[name as keyof typeof ARC_SPRINGS]) * 2));
  });

  it('no stylesheet multiplies a spring duration by --speed again: the token already carries it', () => {
    const dir = join(__dirname, '../../src/renderer/styles');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.css'))) {
      const css = readFileSync(join(dir, f), 'utf8');
      expect(css.match(/[^;{}]*--spring-[A-Za-z]+-dur[^;{}]*var\(--speed[^;{}]*/g) ?? [], f).toEqual([]);
    }
  });
});

describe('reserved shortcuts', () => {
  it('on Mac: Cmd+1…9 are tabs and Ctrl+1…9 are Spaces', () => {
    const r = reservedShortcuts(true);
    expect(r['mod+c']).toBe('Copy');
    expect(r['mod+1']).toBe('Tab 1');
    expect(r['ctrl+9']).toBe('Space 9');
    expect(r['alt+9']).toBeUndefined();
    expect(r['mod+h']).toBe('Hide Kite');
    for (const [action, combo] of Object.entries(DEFAULT_SHORTCUTS)) expect(r[combo], action).toBeUndefined();
  });

  it('on Windows and Linux: Ctrl+1…9 are tabs and Alt+1…9 are Spaces', () => {
    const r = reservedShortcuts(false);
    expect(r['mod+c']).toBe('Copy');
    expect(r['mod+1']).toBe('Tab 1');
    expect(r['alt+9']).toBe('Space 9');
    expect(r['ctrl+9']).toBeUndefined();
    expect(r['mod+h']).toBeUndefined();
    expect(r['mod+m']).toBeUndefined();
    for (const [action, combo] of Object.entries(DEFAULT_SHORTCUTS)) expect(r[combo], action).toBeUndefined();
  });
});
