import { describe, expect, it } from 'vitest';
import { clearHistorySince, countHistory, deleteHistoryEntry, groupHistory, historyMatches, spaceHistory } from '@shared/history';
import { createInitialState } from '@shared/defaults';
import { newTab, recordVisit } from '@shared/ops';
import { createSpace, deleteSpace } from '@shared/spaces';
import { suggest } from '@shared/commandbar';
import { completeAddress } from '@shared/autocomplete';
import { loadState } from '@shared/persistence';
import { mergeHistory } from '@shared/browserImport';
import type { HistoryEntry } from '@shared/types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = new Date(2026, 10, 17, 21, 0).getTime();
const e = (url: string, title: string, ago: number, visits = 1): HistoryEntry => ({ url, title, visits, lastVisitAt: now - ago });

describe('history', () => {
  const entries = [e('https://a.com/x', 'Alpha', HOUR), e('https://b.com', 'Beta site', 2 * HOUR), e('https://c.com/docs', 'Gamma docs', DAY + HOUR), e('https://old.com', 'Old', 9 * DAY)];

  it('groups by day, newest first, with Today / Yesterday labels', () => {
    const g = groupHistory(entries, now);
    expect(g.map((x) => x.label)).toEqual(['Today', 'Yesterday', expect.stringMatching(/\w+/)]);
    expect(g[0].items.map((x) => x.url)).toEqual(['https://a.com/x', 'https://b.com']);
    expect(g[1].items[0].title).toBe('Gamma docs');
  });

  it('search matches every word against title or address', () => {
    expect(historyMatches(entries[2], 'gamma docs')).toBe(true);
    expect(historyMatches(entries[2], 'c.com docs')).toBe(true);
    expect(historyMatches(entries[2], 'gamma beta')).toBe(false);
    expect(groupHistory(entries, now, 'beta').flatMap((g) => g.items).map((x) => x.url)).toEqual(['https://b.com']);
    expect(countHistory(entries, 'com')).toBe(4);
  });

  it('a limit caps the entries after filtering', () => {
    const g = groupHistory(entries, now, '', 2);
    expect(g.flatMap((x) => x.items)).toHaveLength(2);
    expect(countHistory(entries)).toBe(4);
  });

  it('entries can be removed one by one or by time span', () => {
    const s = createInitialState();
    s.history = entries.map((x) => ({ ...x }));
    deleteHistoryEntry(s, 'https://b.com');
    expect(s.history.map((x) => x.url)).not.toContain('https://b.com');
    expect(clearHistorySince(s, now, DAY)).toBe(1); // only "Alpha" is from the last 24 hours
    expect(s.history.map((x) => x.url)).toEqual(['https://c.com/docs', 'https://old.com']);
    expect(clearHistorySince(s, now, null)).toBe(2);
    expect(s.history).toEqual([]);
  });

  it('visits are recorded only for web pages, and repeat visits count up', () => {
    const s = createInitialState();
    recordVisit(s, 'kite://newtab', 'New Tab', now);
    recordVisit(s, 'view-source:https://a.com', 'src', now);
    recordVisit(s, 'https://a.com', 'A', now - 10);
    recordVisit(s, 'https://a.com', 'A again', now);
    expect(s.history).toEqual([{ url: 'https://a.com', title: 'A again', visits: 2, lastVisitAt: now }]);
  });
});

describe('site icons', () => {
  it('a tab reporting its icon stamps it on the history of that site, and new visits inherit it', async () => {
    const { createInitialState } = await import('@shared/defaults');
    const { newTab, updateTab } = await import('@shared/ops');
    const { faviconIndex, knownFavicon } = await import('@shared/icons');
    const s = createInitialState();
    const id = newTab(s, { url: 'https://github.com/a', now: 1 });
    updateTab(s, id, { url: 'https://github.com/a', title: 'A' }, 2);
    recordVisit(s, 'https://github.com/a', 'A', 2, s.activeSpaceId);
    recordVisit(s, 'https://github.com/b', 'B', 3, s.activeSpaceId);
    updateTab(s, id, { favicon: 'data:icon' }, 4);
    expect(s.history.map((h) => h.favicon)).toEqual(['data:icon', 'data:icon']);
    recordVisit(s, 'https://github.com/c', 'C', 5);
    expect(s.history[0].favicon).toBe('data:icon');
    expect(faviconIndex(s.items, s.history).get('github.com')).toBe('data:icon');
    expect(knownFavicon(s, 'https://www.github.com/anything')).toBe('data:icon');
    expect(knownFavicon(s, 'https://other.com')).toBeUndefined();
  });

  it('an icon found for a site goes to its tabs and history entries that have none', async () => {
    const { createInitialState } = await import('@shared/defaults');
    const { newTab, rememberSiteIcon, recordVisit } = await import('@shared/ops');
    const s = createInitialState();
    const a = newTab(s, { url: 'https://stackoverflow.com/q/1', now: 1 });
    const b = newTab(s, { url: 'https://other.com', now: 2 });
    recordVisit(s, 'https://stackoverflow.com/', 'SO', 3);
    (s.items[a] as { favicon?: string }).favicon = 'data:own';
    rememberSiteIcon(s, 'https://stackoverflow.com/x', 'https://cdn/so.png');
    expect((s.items[a] as { favicon?: string }).favicon).toBe('data:own'); // a page's own icon is never replaced
    expect((s.items[b] as { favicon?: string }).favicon).toBeUndefined();
    expect(s.history[0].favicon).toBe('https://cdn/so.png');
  });
});

describe('rememberSiteIcons', () => {
  it('stamps several sites in one pass, leaves icons that exist, and ignores hosts it was not given', async () => {
    const { createInitialState } = await import('@shared/defaults');
    const { newTab, rememberSiteIcons, recordVisit } = await import('@shared/ops');
    const s = createInitialState();
    const a = newTab(s, { url: 'https://a.example/x', now: 1 });
    const b = newTab(s, { url: 'https://b.example', now: 2 });
    const c = newTab(s, { url: 'https://c.example', now: 3 });
    recordVisit(s, 'https://a.example/old', 'A', 4);
    recordVisit(s, 'https://b.example/old', 'B', 5);
    recordVisit(s, 'https://c.example/old', 'C', 6);
    (s.items[b] as { favicon?: string }).favicon = 'data:own';
    rememberSiteIcons(s, new Map([['a.example', 'icon-a'], ['b.example', 'icon-b']]));
    const fav = (id: string) => (s.items[id] as { favicon?: string }).favicon;
    expect(fav(a)).toBe('icon-a');
    expect(fav(b)).toBe('data:own');
    expect(fav(c)).toBeUndefined();
    expect(s.history.find((h) => h.url === 'https://a.example/old')?.favicon).toBe('icon-a');
    expect(s.history.find((h) => h.url === 'https://b.example/old')?.favicon).toBe('icon-b');
    expect(s.history.find((h) => h.url === 'https://c.example/old')?.favicon).toBeUndefined();
  });
});

describe('iconFromHtml', () => {
  it('picks the declared icon, preferring SVG and larger sizes, and resolves it against the page', async () => {
    const { iconFromHtml } = await import('@shared/siteIcon');
    const html = `<html><head>
      <link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
      <link rel="shortcut icon" href="/f.ico">
      <link rel="icon" type="image/png" sizes="32x32" href="/i32.png">
      <link rel='icon' sizes='192x192' href='https://cdn.example.net/i192.png?v=1&amp;x=2'>
      <link rel="stylesheet" href="/s.css"></head><body>`;
    expect(iconFromHtml(html, 'https://example.com/')).toBe('https://cdn.example.net/i192.png?v=1&x=2');
    expect(iconFromHtml('<link rel="icon" href="icon.svg">', 'https://example.com/a/')).toBe('https://example.com/a/icon.svg');
    expect(iconFromHtml('<link rel="icon" href="/i.svg"><link rel="icon" sizes="512x512" href="/i.png">', 'https://e.com/')).toBe('https://e.com/i.svg');
    expect(iconFromHtml('<link rel="stylesheet" href="/s.css">', 'https://example.com/')).toBeNull();
    expect(iconFromHtml('<link rel="icon" href="javascript:alert(1)">', 'https://example.com/')).toBeNull();
  });
});

describe('each Space keeps its own history', () => {
  const twoSpaces = () => {
    const s = createInitialState();
    const home = s.activeSpaceId;
    const work = createSpace(s, { name: 'Work' });
    return { s, home, work };
  };

  it('a page opened in a Space is recorded in that Space, and the same page in two Spaces is two entries', () => {
    const { s, home, work } = twoSpaces();
    newTab(s, { url: 'https://a.com/', now: 1, spaceId: home });
    newTab(s, { url: 'https://a.com/', now: 2, spaceId: work });
    newTab(s, { url: 'https://b.com/', now: 3, spaceId: work });
    expect(s.history.filter((h) => h.url === 'https://a.com/').map((h) => h.spaceId).sort()).toEqual([home, work].sort());
    expect(spaceHistory(s.history, home).map((h) => h.url)).toEqual(['https://a.com/']);
    expect(spaceHistory(s.history, work).map((h) => h.url)).toEqual(['https://b.com/', 'https://a.com/']);
  });

  it('entries from before history was kept per Space are seen in every Space, merged with that Space’s own visits', () => {
    const { s, home, work } = twoSpaces();
    s.history = [{ url: 'https://old.com/', title: 'Old', visits: 3, lastVisitAt: 1 }];
    recordVisit(s, 'https://old.com/', 'Old, again', 5, work);
    expect(spaceHistory(s.history, home)).toEqual([{ url: 'https://old.com/', title: 'Old', visits: 3, lastVisitAt: 1 }]);
    expect(spaceHistory(s.history, work)).toMatchObject([{ url: 'https://old.com/', title: 'Old, again', visits: 4, lastVisitAt: 5 }]);
  });

  it('suggestions and address completion come from this Space only', () => {
    const { s, home, work } = twoSpaces();
    recordVisit(s, 'https://github.com/kite', 'Kite repo', 1, work);
    s.activeSpaceId = home;
    expect(suggest(s, 'kite repo').some((r) => r.kind === 'history')).toBe(false);
    expect(completeAddress(s, 'githu', 10)).toBeNull();
    s.activeSpaceId = work;
    expect(suggest(s, 'kite repo').some((r) => r.kind === 'history')).toBe(true);
    expect(completeAddress(s, 'githu', 10)).not.toBeNull();
  });

  it('removing and clearing reach one Space (and what belongs to none), or every Space', () => {
    const { s, home, work } = twoSpaces();
    recordVisit(s, 'https://a.com/', 'A', 1, home);
    recordVisit(s, 'https://a.com/', 'A', 2, work);
    deleteHistoryEntry(s, 'https://a.com/', home);
    expect(s.history.map((h) => h.spaceId)).toEqual([work]);
    recordVisit(s, 'https://b.com/', 'B', 3, home);
    expect(clearHistorySince(s, 10, null, work)).toBe(1);
    expect(s.history.map((h) => h.url)).toEqual(['https://b.com/']);
    expect(clearHistorySince(s, 10, null)).toBe(1);
    expect(s.history).toEqual([]);
  });

  it('a Space’s history goes with it, and a saved entry for a Space that is gone is dropped on load', () => {
    const { s, home, work } = twoSpaces();
    recordVisit(s, 'https://a.com/', 'A', 1, home);
    recordVisit(s, 'https://w.com/', 'W', 2, work);
    deleteSpace(s, work, 3);
    expect(s.history.map((h) => h.url)).toEqual(['https://a.com/']);
    const saved = JSON.parse(JSON.stringify(s));
    saved.history.push({ url: 'https://gone.com/', title: 'Gone', visits: 1, lastVisitAt: 4, spaceId: 'space_gone000000' });
    expect(loadState(saved).history.map((h) => h.url)).toEqual(['https://a.com/']);
  });

  it('importing history keeps pages visited in different Spaces apart', () => {
    const merged = mergeHistory(
      [{ url: 'https://a.com/', title: 'A', visits: 1, lastVisitAt: 2, spaceId: 'space_x' }],
      [{ url: 'https://a.com/', title: 'A', visits: 5, lastVisitAt: 1 }],
    );
    expect(merged.map((h) => h.spaceId ?? null)).toEqual(['space_x', null]);
  });
});
