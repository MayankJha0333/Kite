import { hostOf } from '@shared/url';

/** Names people actually call popular sites (the address alone gets these wrong). */
const KNOWN: Record<string, string> = {
  'mail.google.com': 'Gmail', 'docs.google.com': 'Docs', 'drive.google.com': 'Drive', 'calendar.google.com': 'Calendar', 'meet.google.com': 'Meet', 'maps.google.com': 'Maps',
  'news.ycombinator.com': 'Hacker News', 'youtube.com': 'YouTube', 'github.com': 'GitHub', 'gitlab.com': 'GitLab', 'linkedin.com': 'LinkedIn', 'x.com': 'X',
  'twitter.com': 'X', 'chatgpt.com': 'ChatGPT', 'claude.ai': 'Claude', 'figma.com': 'Figma', 'notion.so': 'Notion', 'web.whatsapp.com': 'WhatsApp',
  'en.wikipedia.org': 'Wikipedia', 'stackoverflow.com': 'Stack Overflow', 'reddit.com': 'Reddit', 'netflix.com': 'Netflix', 'amazon.com': 'Amazon', 'amazon.in': 'Amazon',
  'google.com': 'Google',
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * A short, human name for a site, never for one page of it: a known name, or the part of its
 * title that is the site's own (the one that carries the address's name), or the name from the
 * address. "transition - CSS | MDN" is a page of Mozilla's, and "git rebase onto - Google Search"
 * a search on Google's.
 */
export function siteName(url: string, title?: string): string {
  const host = hostOf(url).replace(/^www\./, '');
  const known = KNOWN[host] ?? KNOWN[host.split('.').slice(-2).join('.')];
  if (known) return known;
  const parts = host.split('.');
  // bbc.co.uk, abc.net.au: the name is the label before the generic second-level one.
  const generic = parts.length >= 3 && /^[a-z]{2}$/.test(parts[parts.length - 1]) && /^(co|com|org|net|ac|gov|ne|or)$/.test(parts[parts.length - 2]);
  const label = generic ? parts[parts.length - 3] : parts.length >= 2 ? parts[parts.length - 2] : parts[0] || url;
  const name = label.charAt(0).toUpperCase() + label.slice(1);
  if (label === 'google') return 'Google';
  const key = norm(label);
  const segments = (title ?? '').split(/\s[-–—|·:]\s/).map((s) => s.trim()).filter((s) => s && s.length <= 22 && !/[./:]/.test(s));
  // "BBC News - Home": the segment that is the site. A page's own name (or a search) is never one.
  const own = segments.find((s) => {
    const k = norm(s);
    return key.length >= 3 && k.length >= 3 && (k.includes(key) || key.includes(k));
  });
  return own ?? name;
}

/** What a tile is called: the name its owner gave it, otherwise the site's. */
export const tileName = (url: string, title?: string, customTitle?: string): string => customTitle?.trim() || siteName(url, title);
