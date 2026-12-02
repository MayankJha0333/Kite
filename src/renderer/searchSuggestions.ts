// What the search engine suggests for the words being typed, when Settings → Search suggestions is on.
// The main process asks the engine; here the answer is waited for briefly, and only the answer
// to the latest words is ever shown.

import { useEffect, useState } from 'react';
import { looksLikeUrl } from '@shared/url';
import { bridge } from './platform';

/** The bridge call the main process provides; a build without it simply has no suggestions. */
export interface SearchSuggestionsBridge {
  searchSuggestions?(query: string): Promise<string[]>;
}

const WAIT_MS = 120;

/** Words worth asking about: something typed that is a search, not an address. */
export const asksEngine = (typed: string) => typed.trim() !== '' && !looksLikeUrl(typed);

export function useSearchSuggestions(typed: string, on: boolean): string[] {
  const [answer, setAnswer] = useState<{ for: string; words: string[] }>({ for: '', words: [] });
  const query = typed.trim();
  const asks = on && asksEngine(query);
  useEffect(() => {
    const source = bridge as SearchSuggestionsBridge;
    if (!asks || !source.searchSuggestions) return;
    let current = true;
    const timer = window.setTimeout(() => {
      source.searchSuggestions!(query).then(
        (words) => current && setAnswer({ for: query, words: Array.isArray(words) ? words : [] }),
        () => undefined,
      );
    }, WAIT_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [asks, query]);
  return asks && answer.for === query ? answer.words : [];
}
