import { describe, expect, it } from 'vitest';
import { createCipheriv, createHash } from 'node:crypto';
import { BROWSERS, browserById, chromeTime, importBrowser, mergeHistory, parseBookmarks, parseSessionFile, searchFromPreferences, type BrowserData } from '@shared/browserImport';
import { decryptValue, deriveKey } from '../../src/main/browserImport/crypto';
import type { FolderItem, HistoryEntry, TabItem } from '@shared/types';
import { atIndex, inWindow, navigation, pinned, selected, snss, tabClosed, windowClosed } from '../fixtures/snss';
import { fresh, run, T0 } from './helpers';

describe('parseSessionFile', () => {
  const file = snss(
    // window 1: an open tab (second page is the selected one), a pinned tab, a closed tab
    inWindow(1, 10), atIndex(10, 1), navigation(10, 0, 'https://one.test/a', 'One A'), navigation(10, 1, 'https://one.test/b', 'Ünïcode ✓'), selected(10, 1),
    inWindow(1, 11), atIndex(11, 0), navigation(11, 0, 'https://pin.test/', 'Pinned'), selected(11, 0), pinned(11),
    inWindow(1, 12), atIndex(12, 2), navigation(12, 0, 'https://gone.test/', 'Gone'), selected(12, 0), tabClosed(12),
    // window 2 was closed
    inWindow(2, 20), atIndex(20, 0), navigation(20, 0, 'https://closedwindow.test/', 'Closed window'), windowClosed(2),
    // window 3: no selected navigation recorded (the last one wins), plus a non-web page
    inWindow(3, 30), atIndex(30, 0), navigation(30, 0, 'https://old.test/', 'Old'), navigation(30, 1, 'https://last.test/', 'Last'),
    inWindow(3, 31), atIndex(31, 1), navigation(31, 0, 'chrome://settings/', 'Settings'), selected(31, 0),
  );

  it('keeps open and pinned tabs, in window then index order, at the selected page', () => {
    const r = parseSessionFile(file);
    expect(r.pinned).toEqual([{ url: 'https://pin.test/', title: 'Pinned' }]);
    expect(r.open).toEqual([
      { url: 'https://one.test/b', title: 'Ünïcode ✓' },
      { url: 'https://last.test/', title: 'Last' },
    ]);
  });

  it('never throws: junk gives nothing, a cut-off file gives what was read', () => {
    expect(parseSessionFile(new Uint8Array())).toEqual({ pinned: [], open: [] });
    expect(parseSessionFile(new Uint8Array(Buffer.from('not a session file at all')))).toEqual({ pinned: [], open: [] });
    const cut = file.subarray(0, file.length - 9);
    expect(() => parseSessionFile(cut)).not.toThrow();
    expect(parseSessionFile(cut).pinned).toHaveLength(1);
    const garbage = new Uint8Array(Buffer.concat([Buffer.from(file), Buffer.from([0xff, 0xff, 6, 1, 2, 3])]));
    expect(parseSessionFile(garbage).open).toHaveLength(2);
  });
});

describe('parseBookmarks', () => {
  const url = (name: string, u: string) => ({ type: 'url', name, url: u });
  const json = JSON.stringify({
    roots: {
      bookmark_bar: { children: [url('Home', 'https://home.test/'), { type: 'folder', name: 'Dev', children: [url('Docs', 'https://docs.test/'), url('Local', 'file:///etc/hosts')] }, { type: 'folder', name: 'Empty', children: [] }, url('Js', 'javascript:alert(1)')] },
      other: { children: [url('Misc', 'http://misc.test/')] },
      synced: { children: [] },
    },
  });

  it('takes the bar, then non-empty Other and Mobile as folders, web links only', () => {
    expect(parseBookmarks(json)).toEqual([
      { kind: 'tab', title: 'Home', url: 'https://home.test/' },
      { kind: 'folder', title: 'Dev', children: [{ kind: 'tab', title: 'Docs', url: 'https://docs.test/' }] },
      { kind: 'folder', title: 'Other bookmarks', children: [{ kind: 'tab', title: 'Misc', url: 'http://misc.test/' }] },
    ]);
  });

  it('caps the total and survives bad input', () => {
    const many = JSON.stringify({ roots: { bookmark_bar: { children: Array.from({ length: 5000 }, (_, i) => url(`n${i}`, `https://x.test/${i}`)) } } });
    expect(parseBookmarks(many)).toHaveLength(3000);
    expect(parseBookmarks('{nope')).toEqual([]);
    expect(parseBookmarks('{}')).toEqual([]);
  });
});

describe('small readers', () => {
  it('chromeTime turns the 1601 clock into Unix milliseconds', () => {
    expect(chromeTime(11_644_473_600_000_000)).toBe(0);
    expect(chromeTime((1_700_000_000_000 + 11_644_473_600_000) * 1000)).toBe(1_700_000_000_000);
  });

  it('searchFromPreferences reads the template, with %s and no extra params', () => {
    const prefs = (url: string) => JSON.stringify({ default_search_provider_data: { template_url_data: { short_name: 'Brave', url } } });
    expect(searchFromPreferences(prefs('https://search.brave.com/search?q={searchTerms}&source=desktop'))).toEqual({ label: 'Brave', template: 'https://search.brave.com/search?q=%s&source=desktop' });
    expect(searchFromPreferences(prefs('https://www.google.com/search?q={searchTerms}&{google:RLZ}{google:originalQueryForSuggestion}ie={inputEncoding}'))?.template).toBe('https://www.google.com/search?q=%s&ie=');
    expect(searchFromPreferences(prefs('http://insecure.test/?q={searchTerms}'))).toBeNull();
    expect(searchFromPreferences(prefs('https://no-terms.test/'))).toBeNull();
    expect(searchFromPreferences('{}')).toBeNull();
    expect(searchFromPreferences('garbage')).toBeNull();
  });

  it('knows each browser by id, Arc without bookmarks or tabs', () => {
    expect(BROWSERS.map((b) => b.id)).toEqual(['brave', 'chrome', 'edge', 'vivaldi', 'opera', 'chromium', 'arc']);
    expect(browserById('arc')!.kinds).not.toContain('bookmarks');
    expect(browserById('arc')!.kinds).not.toContain('tabs');
    expect(browserById('brave')!.keychain).toEqual({ service: 'Brave Safe Storage', account: 'Brave' });
    expect(browserById('../etc')).toBeUndefined();
  });
});

describe('mergeHistory', () => {
  const h = (url: string, title: string, visits: number, lastVisitAt: number, favicon?: string): HistoryEntry => ({ url, title, visits, lastVisitAt, favicon });
  it('merges by address: most visits and latest visit, the newer title and icon, newest first', () => {
    const merged = mergeHistory([h('https://a.test/', 'Old A', 5, 100, 'old.png'), h('https://b.test/', 'B', 1, 300)], [h('https://a.test/', 'New A', 2, 200), h('https://c.test/', 'C', 1, 50)]);
    expect(merged).toEqual([h('https://b.test/', 'B', 1, 300), h('https://a.test/', 'New A', 5, 200, 'old.png'), h('https://c.test/', 'C', 1, 50)]);
  });
  it('caps the list', () => {
    const many = Array.from({ length: 10 }, (_, i) => h(`https://x.test/${i}`, 't', 1, i));
    expect(mergeHistory([], many, 3).map((e) => e.lastVisitAt)).toEqual([9, 8, 7]);
  });
});

describe('importBrowser', () => {
  const data: BrowserData = {
    bookmarks: [{ kind: 'tab', title: 'Home', url: 'https://home.test/' }, { kind: 'folder', title: 'Dev', children: [{ kind: 'tab', title: 'Docs', url: 'https://docs.test/' }] }],
    tabs: { pinned: [{ url: 'https://pin.test/', title: 'Pinned' }], open: [{ url: 'https://open.test/', title: 'Open' }] },
    history: [{ url: 'https://h.test/', title: 'H', visits: 3, lastVisitAt: T0 - 1000 }],
    search: { label: 'Brave', template: 'https://search.brave.com/search?q=%s' },
  };
  const all = ['bookmarks', 'tabs', 'history', 'search'] as const;

  it('puts bookmarks in one pinned folder, tabs in the Space, history and search in place', () => {
    const s0 = fresh();
    const spaceId = s0.spaces[0].id;
    const [s, sum] = run(s0, (d) => importBrowser(d, spaceId, data, { now: T0, browserName: 'Brave', kinds: all }));
    expect(sum).toEqual({ bookmarks: 2, tabs: 2, history: 1, search: 'Brave' });
    const sp = s.spaces[0];
    expect(sp.pinned).toHaveLength(2);
    expect((s.items[sp.pinned[0]] as TabItem).url).toBe('https://pin.test/');
    const folder = s.items[sp.pinned[1]] as FolderItem;
    expect(folder.title).toBe('Brave bookmarks');
    expect(folder.children).toHaveLength(2);
    expect(sp.today.map((id) => (s.items[id] as TabItem).url)).toEqual(['https://open.test/']);
    expect((s.items[sp.today[0]] as TabItem).createdAt).toBe(T0);
    expect(s.history.map((e) => e.url)).toEqual(['https://h.test/']);
    expect(s.settings.searchEngine).toBe('https://search.brave.com/search?q=%s');
    expect(s.settings.searchEngineChosen).toBe(true);
  });

  it('imports only the kinds asked for', () => {
    const s0 = fresh();
    const [s, sum] = run(s0, (d) => importBrowser(d, s0.spaces[0].id, data, { now: T0, browserName: 'Brave', kinds: ['history'] }));
    expect(sum).toEqual({ bookmarks: 0, tabs: 0, history: 1, search: null });
    expect(s.spaces[0].pinned).toHaveLength(0);
    expect(s.spaces[0].today).toHaveLength(0);
  });

  it('does nothing for a Space that is not there', () => {
    const [, sum] = run(fresh(), (d) => importBrowser(d, 'nope', data, { now: T0, browserName: 'Brave', kinds: all }));
    expect(sum.tabs + sum.bookmarks + sum.history).toBe(0);
  });
});

describe('decryptValue', () => {
  const key = deriveKey('test password');
  // How Chromium on macOS seals a value: "v10" + AES-128-CBC with a 16-space IV.
  const seal = (plain: Buffer) => {
    const c = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
    return Buffer.concat([Buffer.from('v10'), c.update(plain), c.final()]);
  };

  it('round-trips a password', () => {
    expect(decryptValue(seal(Buffer.from('hunter2 ✓')), key)).toBe('hunter2 ✓');
  });
  it('drops the host hash that cookie databases from version 24 put in front', () => {
    const hash = createHash('sha256').update('.example.com').digest();
    expect(decryptValue(seal(Buffer.concat([hash, Buffer.from('session-token')])), key, { hostHash: true })).toBe('session-token');
  });
  it('reads unprefixed values as plain text and fails quietly on a wrong key', () => {
    expect(decryptValue(Buffer.from('plain'), key)).toBe('plain');
    expect(decryptValue(seal(Buffer.from('secret')), deriveKey('another'))).not.toBe('secret');
    expect(decryptValue(Buffer.concat([Buffer.from('v10'), Buffer.from('short')]), key)).toBeNull();
  });
});
