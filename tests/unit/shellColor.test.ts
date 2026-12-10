import { describe, expect, it } from 'vitest';
import { DEFAULT_SHELL, shellHex } from '@shared/shellColor';
import { p3 } from '@shared/designTokens';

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
