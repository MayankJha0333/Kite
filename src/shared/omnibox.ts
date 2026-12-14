import type { Suggestion } from './commandbar';

export interface OmniboxSuggestion {
  content: string;
  description: string;
}

export type OmniboxInputEvent =
  | { type: 'start' }
  | { type: 'change'; text: string }
  | { type: 'enter'; text: string; disposition: 'currentTab' | 'newForegroundTab' | 'newBackgroundTab' }
  | { type: 'cancel' };

const DISPOSITIONS = ['currentTab', 'newForegroundTab', 'newBackgroundTab'] as const;

export function omniboxEvent(v: unknown): OmniboxInputEvent | null {
  const e = (v ?? {}) as { type?: unknown; text?: unknown; disposition?: unknown };
  const text = typeof e.text === 'string' ? e.text : null;
  if (e.type === 'start' || e.type === 'cancel') return { type: e.type };
  if (e.type === 'change' && text !== null) return { type: 'change', text };
  const disposition = DISPOSITIONS.find((d) => d === e.disposition);
  if (e.type === 'enter' && text !== null && disposition) return { type: 'enter', text, disposition };
  return null;
}

export interface OmniboxPart {
  text: string;
  style?: 'match' | 'dim' | 'url';
}

export interface OmniboxInput {
  id: string;
  keyword: string;
  text: string;
}

export function omniboxInput(typed: string, keywords: readonly { id: string; keyword: string }[]): OmniboxInput | null {
  const m = /^(\S+)\s([\s\S]*)$/.exec(typed);
  if (!m) return null;
  const word = m[1].toLowerCase();
  const hit = keywords.find((k) => k.keyword.toLowerCase() === word);
  return hit ? { id: hit.id, keyword: hit.keyword, text: m[2] } : null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_m, e: string) => ENTITIES[e]);

export function omniboxParts(description: string): OmniboxPart[] {
  const parts: OmniboxPart[] = [];
  const open: OmniboxPart['style'][] = [];
  for (const piece of String(description ?? '').split(/(<\/?[a-z]+\s*\/?>)/i)) {
    const tag = /^<(\/?)([a-z]+)\s*\/?>$/i.exec(piece);
    if (tag) {
      const name = tag[2].toLowerCase();
      if (name !== 'match' && name !== 'dim' && name !== 'url') continue;
      if (tag[1]) open.splice(open.lastIndexOf(name), 1);
      else open.push(name);
      continue;
    }
    const text = decode(piece);
    if (!text) continue;
    const style = open.at(-1);
    const last = parts.at(-1);
    if (last && last.style === style) last.text += text;
    else parts.push(style ? { text, style } : { text });
  }
  return parts;
}

export function omniboxDefault(description: string, text: string): string {
  return description ? description.replace(/%s/g, () => text.replace(/[&<>]/g, (c) => `&${c === '&' ? 'amp' : c === '<' ? 'lt' : 'gt'};`)) : '';
}

export function omniboxSuggestions(v: unknown): OmniboxSuggestion[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { content?: unknown }).content === 'string' && typeof (x as { description?: unknown }).description === 'string')
    .slice(0, 8)
    .map((x) => ({ content: x.content as string, description: x.description as string }));
}

export function omniboxRows(input: OmniboxInput, ext: { name: string; icon?: string }, answer: { defaultDescription: string; suggestions: readonly OmniboxSuggestion[] }): Suggestion[] {
  const row = (key: string, title: string, content: string): Suggestion => ({ kind: 'extension', key, title, content, typed: `${input.keyword} ${content}`, name: ext.name, icon: ext.icon });
  const typed = omniboxDefault('%s', input.text);
  const seen = new Set([input.text]);
  const suggested = answer.suggestions.filter((x) => !seen.has(x.content) && !!seen.add(x.content));
  return [row('ext:default', omniboxDefault(answer.defaultDescription, input.text) || typed, input.text), ...suggested.map((x) => row(`ext:${x.content}`, x.description, x.content))];
}
