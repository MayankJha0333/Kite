import { describe, expect, it } from 'vitest';
import { withInlineCompletion, type Suggestion } from '@shared/commandbar';

const tab = (url: string): Suggestion => ({ kind: 'tab', key: `tab:${url}`, title: url, url, itemId: 'i1', spaceId: null, spaceName: 'Home' });
const history = (url: string): Suggestion => ({ kind: 'history', key: `hist:${url}`, title: url, url });
const search: Suggestion = { kind: 'search', key: 'search', title: 'wiki', url: 'https://www.google.com/search?q=wiki', engine: 'Google' };

describe('withInlineCompletion', () => {
  it('puts an open tab on the completed site first, so Enter switches instead of opening a duplicate', () => {
    const rows = withInlineCompletion([history('https://wikipedia.org/'), search, tab('https://en.wikipedia.org/wiki/Kite')], 'wikipedia.org', 'Google');
    expect(rows[0].kind).toBe('tab');
    expect(rows.map((r) => r.kind)).toEqual(['tab', 'history', 'search']);
  });

  it('keeps the tab at exactly that address first, and history when no tab is on the site', () => {
    expect(withInlineCompletion([history('https://example.com/'), tab('https://example.com/')], 'example.com', 'Google')[0].kind).toBe('tab');
    expect(withInlineCompletion([search, history('https://example.com/')], 'example.com', 'Google')[0].kind).toBe('history');
  });

  it('does not take a tab on an unrelated site whose host merely ends the same way', () => {
    const rows = withInlineCompletion([history('https://kite.com/'), tab('https://notkite.com/')], 'kite.com', 'Google');
    expect(rows[0].kind).toBe('history');
  });
});
