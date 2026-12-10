import { describe, expect, it } from 'vitest';
import { siteName, tileName } from '../../src/renderer/components/home/siteName';

describe('siteName: a tile is named after the site, never after one page of it', () => {
  it.each([
    ['https://developer.mozilla.org/en-US/docs/Web/CSS/transition', 'transition - CSS | MDN', 'Mozilla'],
    ['https://www.google.com/search?q=git+rebase+onto', 'git rebase onto - Google Search', 'Google'],
    ['https://www.google.co.in/search?q=x', 'x - Google Search', 'Google'],
    ['https://www.bbc.co.uk/news', 'BBC News - Home', 'BBC News'],
    ['https://github.com/kite/design-tokens', 'kite/design-tokens: Design tokens · GitHub', 'GitHub'],
    ['https://lobste.rs/', 'Lobsters', 'Lobsters'],
    ['https://example.com/dashboard', 'Dashboard', 'Example'],
    ['https://example.com/', '', 'Example'],
    ['https://example.com/', undefined, 'Example'],
    ['https://news.ycombinator.com/', 'Hacker News', 'Hacker News'],
  ])('%s %j -> %s', (url, title, want) => {
    expect(siteName(url, title)).toBe(want);
  });

  it('shows the name a person gave a tile as typed', () => {
    expect(tileName('https://example.com/', 'Whatever', ' My bank ')).toBe('My bank');
    expect(tileName('https://example.com/', 'Whatever', '')).toBe('Example');
  });
});
