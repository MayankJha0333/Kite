import { describe, expect, it } from 'vitest';
import { storeDetailId } from '../../src/shared/storeUrl';

const ID = 'abcdefghijklmnopabcdefghijklmnop';

describe('Chrome Web Store detail pages', () => {
  it('accepts the current and the old address', () => {
    expect(storeDetailId(`https://chromewebstore.google.com/detail/dark-reader/${ID}`)).toBe(ID);
    expect(storeDetailId(`https://chromewebstore.google.com/detail/dark-reader/${ID}?hl=en#x`)).toBe(ID);
    expect(storeDetailId(`https://chromewebstore.google.com/detail/dark-reader/${ID}/`)).toBe(ID);
    expect(storeDetailId(`https://chromewebstore.google.com/detail/${ID}`)).toBe(ID);
    expect(storeDetailId(`https://chrome.google.com/webstore/detail/dark-reader/${ID}`)).toBe(ID);
  });

  it('rejects lookalike hosts, other schemes and ports', () => {
    for (const bad of [
      `https://chromewebstore.google.com.evil.com/detail/x/${ID}`,
      `https://evil.com/chromewebstore.google.com/detail/x/${ID}`,
      `https://evil-chromewebstore.google.com/detail/x/${ID}`,
      `https://www.chromewebstore.google.com/detail/x/${ID}`,
      `https://chromewebstore.google.com@evil.com/detail/x/${ID}`,
      `https://user@chromewebstore.google.com/detail/x/${ID}`,
      `https://chromewebstore.google.com:8443/detail/x/${ID}`,
      `http://chromewebstore.google.com/detail/x/${ID}`,
      `http://chrome.google.com/webstore/detail/x/${ID}`,
      `ftp://chromewebstore.google.com/detail/x/${ID}`,
      `https://chrome.google.com/detail/x/${ID}`,
      `https://chromewebstore.google.com/webstore/detail/x/${ID}`,
    ]) expect(storeDetailId(bad), bad).toBe('');
  });

  it('rejects other pages and malformed ids', () => {
    for (const bad of [
      'https://chromewebstore.google.com/',
      'https://chromewebstore.google.com/category/extensions',
      'https://chromewebstore.google.com/detail/x',
      `https://chromewebstore.google.com/detail/x/${ID}/reviews`,
      `https://chromewebstore.google.com/detail/x/${ID.slice(1)}`,
      `https://chromewebstore.google.com/detail/x/${ID}a`,
      `https://chromewebstore.google.com/detail/x/${ID.replace('a', 'q')}`,
      `https://chromewebstore.google.com/detail/x/${ID.toUpperCase()}`,
      `https://chromewebstore.google.com/detail/a/b/${ID}`,
      'not a url',
      '',
    ]) expect(storeDetailId(bad), bad).toBe('');
  });
});
