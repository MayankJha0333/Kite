import { describe, expect, it } from 'vitest';
import { colorAlpha, isClickTrap, type ClickTrapCandidate } from '@shared/clickTrap';

// The trap a video site lays after you press play: an empty, see-through link over the whole window.
const trap: ClickTrapCandidate = {
  tag: 'A',
  position: 'fixed',
  width: 1280,
  height: 800,
  viewportWidth: 1280,
  viewportHeight: 800,
  hasContent: false,
  backgroundAlpha: 0,
  backgroundImage: false,
  opacity: 1,
};

describe('click traps', () => {
  it('an empty, see-through link over the whole page is one', () => {
    expect(isClickTrap(trap)).toBe(true);
    expect(isClickTrap({ ...trap, position: 'absolute' })).toBe(true);
    // Visible colour, but faded out to nothing.
    expect(isClickTrap({ ...trap, backgroundAlpha: 1, opacity: 0 })).toBe(true);
  });

  it('anything you can see, or that covers only part of the page, is not', () => {
    expect(isClickTrap({ ...trap, hasContent: true })).toBe(false); // a full-page banner with text or a picture
    expect(isClickTrap({ ...trap, backgroundAlpha: 0.6 })).toBe(false); // a dimmed backdrop you can see
    expect(isClickTrap({ ...trap, backgroundImage: true })).toBe(false);
    expect(isClickTrap({ ...trap, width: 300, height: 250 })).toBe(false); // an ad-sized box
    expect(isClickTrap({ ...trap, height: 400 })).toBe(false); // half the page
    expect(isClickTrap({ ...trap, position: 'static' })).toBe(false); // part of the page's flow
    expect(isClickTrap({ ...trap, tag: 'DIV' })).toBe(false); // not a link: modals and backdrops stay
    expect(isClickTrap({ ...trap, viewportWidth: 0, viewportHeight: 0 })).toBe(false);
  });

  it('reads the alpha of computed colours', () => {
    expect(colorAlpha('transparent')).toBe(0);
    expect(colorAlpha('rgba(0, 0, 0, 0)')).toBe(0);
    expect(colorAlpha('rgba(0, 0, 0, 0.5)')).toBe(0.5);
    expect(colorAlpha('rgb(255 255 255 / 20%)')).toBeCloseTo(0.2);
    expect(colorAlpha('rgb(10, 20, 30)')).toBe(1);
  });
});
