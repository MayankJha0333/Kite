// Search suggestions: which engines are asked, what is kept from their answer, and when nothing is sent.
import { describe, expect, it } from 'vitest';
import { fetchSuggestions, readSuggestions, suggestionUrl, type SuggestFetch } from '../../src/main/searchSuggestions';

const GOOGLE = 'https://www.google.com/search?q=%s';
const answer = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'application/json' } });

describe('which engine is asked', () => {
  it('knows Google (any country), DuckDuckGo and Brave, and encodes the words', () => {
    expect(suggestionUrl(GOOGLE, 'pizza & beer')).toBe('https://suggestqueries.google.com/complete/search?client=firefox&ie=utf-8&oe=utf-8&q=pizza%20%26%20beer');
    expect(suggestionUrl('https://www.google.co.in/search?q=%s', 'x')).toContain('suggestqueries.google.com');
    expect(suggestionUrl('https://duckduckgo.com/?q=%s', 'x')).toBe('https://duckduckgo.com/ac/?type=list&q=x');
    expect(suggestionUrl('https://search.brave.com/search?q=%s', 'x')).toBe('https://search.brave.com/api/suggest?q=x');
  });

  it('asks nothing for engines without a public suggestion address, or a broken template', () => {
    for (const t of ['https://www.bing.com/search?q=%s', 'https://kagi.com/search?q=%s', 'https://my.search.example/?q=%s', 'not a url %s', '']) expect(suggestionUrl(t, 'x')).toBeNull();
  });
});

describe('reading an answer', () => {
  it('keeps at most five distinct, trimmed strings, without the words typed', () => {
    const body = JSON.stringify(['pizza', ['pizza', 'Pizza near me', 'pizza near me', '  pizza   hut ', 42, '', 'a', 'b', 'c', 'd']]);
    expect(readSuggestions(body, 'Pizza')).toEqual(['Pizza near me', 'pizza hut', 'a', 'b', 'c']);
  });

  it('keeps Hindi and other scripts as they are', () => {
    expect(readSuggestions(JSON.stringify(['समझ', ['समझो', 'समझना']]), 'समझ')).toEqual(['समझो', 'समझना']);
  });

  it('gives nothing for an answer in another shape', () => {
    for (const b of ['', 'nope', '{}', '["x"]', '["x", "y"]', 'null']) expect(readSuggestions(b, 'x')).toEqual([]);
  });
});

describe('asking', () => {
  it('returns what the engine suggests', async () => {
    let asked = '';
    const fetch: SuggestFetch = async (url) => ((asked = url), answer(JSON.stringify(['piz', ['pizza', 'pizza hut']])));
    expect(await fetchSuggestions(GOOGLE, ' piz ', fetch)).toEqual(['pizza', 'pizza hut']);
    expect(asked).toContain('q=piz');
  });

  it('sends nothing for an address, empty or very long words, or a non-string', async () => {
    let calls = 0;
    const fetch: SuggestFetch = async () => (calls++, answer('[]'));
    for (const q of ['github.com', 'https://a.com/x', '   ', 'x'.repeat(201), 42, null]) expect(await fetchSuggestions(GOOGLE, q, fetch)).toEqual([]);
    expect(calls).toBe(0);
  });

  it('gives up after the timeout', async () => {
    const fetch: SuggestFetch = (_url, signal) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    const t0 = Date.now();
    expect(await fetchSuggestions(GOOGLE, 'slow', fetch, 80)).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('gives nothing for an error answer or one too large to be suggestions', async () => {
    expect(await fetchSuggestions(GOOGLE, 'x', async () => answer('["x",["a"]]', 500))).toEqual([]);
    expect(await fetchSuggestions(GOOGLE, 'x', async () => answer(`["x",["${'a'.repeat(70 * 1024)}"]]`))).toEqual([]);
  });
});
