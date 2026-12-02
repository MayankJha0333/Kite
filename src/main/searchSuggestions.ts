// Word suggestions from the user's search engine, for Settings → Search suggestions.
// The typed words are the only thing sent: never an address, never cookies (a separate
// in-memory session asks), and nothing at all unless the setting is on.

import { looksLikeUrl } from '../shared/url';

/** Engines with a public suggestion address that answers [query, [suggestion, …]]. */
const ENDPOINTS: { host: RegExp; url: (q: string) => string }[] = [
  { host: /(^|\.)google\.[a-z.]+$/, url: (q) => `https://suggestqueries.google.com/complete/search?client=firefox&ie=utf-8&oe=utf-8&q=${q}` },
  { host: /(^|\.)duckduckgo\.com$/, url: (q) => `https://duckduckgo.com/ac/?type=list&q=${q}` },
  { host: /^search\.brave\.com$/, url: (q) => `https://search.brave.com/api/suggest?q=${q}` },
];

export const MAX_SUGGESTIONS = 5;
const MAX_QUERY = 200;
const MAX_WORDS = 200;
const MAX_BODY = 64 * 1024;
export const SUGGEST_TIMEOUT_MS = 1000;

/** Where to ask for suggestions for these words, or null when the engine has no such address (Bing, Kagi, a custom one). */
export function suggestionUrl(engineTemplate: string, query: string): string | null {
  let host: string;
  try {
    host = new URL(engineTemplate.replace('%s', '')).hostname.toLowerCase();
  } catch {
    return null;
  }
  const engine = ENDPOINTS.find((e) => e.host.test(host));
  return engine ? engine.url(encodeURIComponent(query)) : null;
}

/** The suggestions in an OpenSearch answer: short, distinct strings other than the words typed, at most five. */
export function readSuggestions(body: string, query: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return [];
  }
  if (!Array.isArray(data) || !Array.isArray(data[1])) return [];
  const typed = query.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of data[1] as unknown[]) {
    if (typeof item !== 'string') continue;
    const words = item.replace(/\s+/g, ' ').trim();
    const key = words.toLowerCase();
    if (!words || words.length > MAX_WORDS || key === typed || seen.has(key)) continue;
    seen.add(key);
    out.push(words);
    if (out.length === MAX_SUGGESTIONS) break;
  }
  return out;
}

export type SuggestFetch = (url: string, signal: AbortSignal) => Promise<Response>;

/** Reads at most `max` characters of a body, then stops downloading. */
async function readCapped(res: Response, max: number): Promise<string | null> {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + dec.decode();
      text += dec.decode(value, { stream: true });
      if (text.length > max) return null;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/** Asks the engine, giving up after a second. Any problem is just "no suggestions". */
export async function fetchSuggestions(engineTemplate: string, rawQuery: unknown, fetch: SuggestFetch, timeoutMs = SUGGEST_TIMEOUT_MS): Promise<string[]> {
  if (typeof rawQuery !== 'string') return [];
  const query = rawQuery.trim();
  if (!query || query.length > MAX_QUERY || looksLikeUrl(query)) return [];
  const url = suggestionUrl(engineTemplate, query);
  if (!url) return [];
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const res = await fetch(url, stop.signal);
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return [];
    }
    const body = await readCapped(res, MAX_BODY);
    return body === null ? [] : readSuggestions(body, query);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
