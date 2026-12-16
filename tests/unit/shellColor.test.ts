import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BACKDROP_MEAN, DEFAULT_SHELL, encodeShell, parseShell, pickShell, shellHex } from '@shared/shellColor';
import { p3 } from '@shared/designTokens';
import { BACKDROPS } from '@shared/backdrops';

describe('the colour a window opens on', () => {
  it('takes a hex frame as it is', () => {
    expect(shellHex('#252536')).toBe('#252536');
    expect(shellHex('#E9F0EE')).toBe('#e9f0ee');
  });
  it('reads a Display P3 frame as the sRGB number it was written from', () => {
    expect(shellHex(p3('#252536'))).toBe('#252536');
  });
  it('refuses anything else, so a bad file never paints the window', () => {
    for (const bad of [undefined, null, 42, '', 'red', '#fff', 'url(x)', 'color(display-p3 2 0 0)', '#252536; x']) expect(shellHex(bad)).toBeNull();
  });
  it('opens a new profile on the dark Kite frame', () => {
    expect(shellHex(DEFAULT_SHELL)).toBe(DEFAULT_SHELL);
  });
});

describe('the page shell under the built app\'s policy', () => {
  it('runs no inline script: the policy is script-src \'self\', and a blocked script once left the window blank', () => {
    const html = readFileSync(join(__dirname, '../../src/renderer/index.html'), 'utf8');
    const scripts = html.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag, tag).toMatch(/\ssrc=/);
    expect(readFileSync(join(__dirname, '../../vite.config.ts'), 'utf8')).toContain("script-src 'self'");
  });

  it('the early paint script and the app agree on the default frame colour', () => {
    expect(readFileSync(join(__dirname, '../../src/renderer/public/shell-paint.js'), 'utf8')).toContain(`'${DEFAULT_SHELL}'`);
  });
});

describe('the frame a launch remembers', () => {
  const both = { light: '#e9f0ee', dark: p3('#141c22') };
  it('picks the Mac\u2019s appearance, and a picture\u2019s own colour over either', () => {
    expect(pickShell(both, false)).toBe('#e9f0ee');
    expect(pickShell(both, true)).toBe(p3('#141c22'));
    expect(pickShell({ ...both, image: '#335577' }, false)).toBe('#335577');
    expect(pickShell({ ...both, image: '#335577' }, true)).toBe('#335577');
  });
  it('round-trips, and reads what older versions saved', () => {
    expect(parseShell(encodeShell({ ...both, image: '#335577' }))).toEqual({ ...both, image: '#335577' });
    expect(parseShell('#252536')).toEqual({ light: '#252536', dark: '#252536' });
    expect(parseShell({ color: '#252536' })).toEqual({ light: '#252536', dark: '#252536' });
    expect(parseShell({ light: '#e9f0ee', color: '#252536' })).toEqual({ light: '#e9f0ee', dark: '#252536' });
  });
  it('drops anything that is not a colour', () => {
    for (const bad of [null, undefined, 3, '{', '{}', '[]', 'red', '{"light":"#e9f0ee"}', '{"light":"x","dark":"#fff000"}', { light: '#e9f0ee;x', dark: '#252536' }]) expect(parseShell(bad), String(bad)).toBeNull();
    expect(parseShell({ ...both, image: 'url(x)' })).toEqual(both);
  });
});

describe('the early paint script', () => {
  const source = readFileSync(join(__dirname, '../../src/renderer/public/shell-paint.js'), 'utf8');
  /** What the script puts in its style rule, given what localStorage holds, the Mac's appearance and the URL. */
  const classes: string[] = [];
  const paints = (saved: string | null | (() => never), dark = false, search = '') => {
    const styles: { textContent: string; id: string }[] = [];
    classes.length = 0;
    runInNewContext(source, {
      location: { search },
      localStorage: { getItem: () => (typeof saved === 'function' ? saved() : saved) },
      matchMedia: (q: string) => ({ matches: dark && q.includes('dark') }),
      document: { documentElement: { classList: { add: (c: string) => classes.push(c) } }, createElement: () => ({ textContent: '', id: '' }), head: { appendChild: (el: { textContent: string; id: string }) => styles.push(el) } },
    });
    return styles[0]?.textContent;
  };
  const rule = (c: string) => `html,body,#root{background:${c} !important}`;
  const saved = encodeShell({ light: '#e9f0ee', dark: '#141c22' });

  it('paints the frame for the Mac\u2019s appearance now, not the one it was saved in', () => {
    expect(paints(saved, false)).toBe(rule('#e9f0ee'));
    expect(paints(saved, true)).toBe(rule('#141c22'));
  });
  it('paints a picture Space over the picture\u2019s average colour in either appearance', () => {
    const pic = encodeShell({ light: '#e9f0ee', dark: '#141c22', image: '#335577' });
    expect(paints(pic, false)).toBe(rule('#335577'));
    expect(paints(pic, true)).toBe(rule('#335577'));
  });
  it('still reads the single colour an older Kite saved', () => {
    expect(paints('#aabbcc', true)).toBe(rule('#aabbcc'));
  });
  it('falls back to the default frame for a missing, damaged or hostile value, and never lets it into the rule', () => {
    for (const bad of [null, '', '{', '{}', '[1]', 'null', '{"light":"red","dark":"red"}', '{"light":"#e9f0ee;}body{display:none","dark":"#141c22"}', '{"image":"url(javascript:1)","light":1,"dark":null}', '"#fff"', () => { throw new Error('storage blocked'); }]) {
      expect(paints(bad as string), String(bad)).toBe(rule(DEFAULT_SHELL));
    }
  });
  it('leaves the little window and the floating video to paint their own', () => {
    expect(paints(saved, false, '?mode=little')).toBeUndefined();
    expect(classes).toEqual([]);
  });
  it('makes the floating video\u2019s controls see-through before anything is drawn (no dark box over the video)', () => {
    for (const search of ['?mode=pip', '?mode=pip&firstrun=0']) {
      expect(paints(saved, true, search)).toBeUndefined();
      expect(classes).toEqual(['pip-frame-doc']);
    }
  });
});

describe('the built-in pictures\u2019 average colours', () => {
  it('has a colour for every picture Kite ships', () => {
    expect(Object.keys(BACKDROP_MEAN).sort()).toEqual(BACKDROPS.map((b) => b.id).sort());
    for (const c of Object.values(BACKDROP_MEAN)) expect(shellHex(c)).toBe(c);
  });
});
