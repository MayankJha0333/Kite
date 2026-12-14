import { describe, expect, it } from 'vitest';
import { bookmarkTree, hostEvents, readCall, writeCall } from '@shared/extensionHost';
import * as ops from '@shared/ops';
import { createFolder } from '@shared/folders';
import { fresh, run, T0 } from './helpers';
import type { AppState, ID } from '@shared/types';

function space(): [AppState, ID] {
  let s = fresh();
  [s] = run(s, (d) => {
    d.spaces = [d.spaces[0]];
    Object.assign(d.spaces[0], { favorites: [], pinned: [], today: [] });
    d.activeSpaceId = d.spaces[0].id;
    d.history = [];
  });
  return [s, s.spaces[0].id];
}

describe('bookmarks are Favorites and Pinned tabs', () => {
  it('shows each Space as a folder of its Favorites, then its Pinned tree', () => {
    let [s, sp] = space();
    let fav!: ID, pin!: ID;
    [s, fav] = run(s, (d) => ops.newTab(d, { url: 'https://fav.test/', title: 'Fav', list: 'favorites', now: T0 }));
    [s, pin] = run(s, (d) => ops.newTab(d, { url: 'https://pin.test/', title: 'Pin', list: 'pinned', now: T0 }));
    [s] = run(s, (d) => createFolder(d, { items: [pin], title: 'Work', now: T0 }));
    run(s, (d) => ops.newTab(d, { url: 'https://today.test/', now: T0 }));
    const bar = bookmarkTree(s).children![0];
    expect(bar.children![0]).toMatchObject({ id: sp, parentId: '1' });
    expect(bar.children![0].children!.map((n) => [n.title, n.url ?? 'folder'])).toEqual([['Fav', 'https://fav.test/'], ['Work', 'folder']]);
    expect(bar.children![0].children![1].children!.map((n) => n.id)).toEqual([pin]);
    expect(readCall(s, 'bookmarks.get', [fav])).toEqual([expect.objectContaining({ id: fav, parentId: sp, index: 0 })]);
  });

  it('creates, renames, moves and removes, with the events each means', () => {
    let [s, sp] = space();
    const was = s;
    let made!: { id: string };
    [s, made] = run(s, (d) => writeCall(d, 'bookmarks.create', [{ parentId: '2', title: 'Docs', url: 'https://docs.test/' }], T0) as { id: string });
    expect(s.spaces[0].pinned).toEqual([made.id]);
    expect(s.history).toEqual([]);
    expect(hostEvents(was, s)).toEqual([{ name: 'bookmarks.onCreated', args: [made.id, expect.objectContaining({ parentId: sp, title: 'Docs', url: 'https://docs.test/' })] }]);

    const before = s;
    [s] = run(s, (d) => writeCall(d, 'bookmarks.update', [made.id, { title: 'Manuals' }], T0));
    expect(hostEvents(before, s)).toEqual([{ name: 'bookmarks.onChanged', args: [made.id, { title: 'Manuals', url: 'https://docs.test/' }] }]);

    let folder!: { id: string };
    [s, folder] = run(s, (d) => writeCall(d, 'bookmarks.create', [{ parentId: sp, title: 'Shelf' }], T0) as { id: string });
    const unmoved = s;
    [s] = run(s, (d) => writeCall(d, 'bookmarks.move', [made.id, { parentId: folder.id }], T0));
    expect(hostEvents(unmoved, s).filter((e) => e.name === 'bookmarks.onMoved')).toEqual([{ name: 'bookmarks.onMoved', args: [made.id, { parentId: folder.id, index: 0, oldParentId: sp, oldIndex: 0 }] }]);
    expect(() => run(s, (d) => writeCall(d, 'bookmarks.remove', [folder.id], T0))).toThrow(/non-empty folder/);
    [s] = run(s, (d) => writeCall(d, 'bookmarks.removeTree', [folder.id], T0));
    expect(s.spaces[0].pinned).toEqual([]);
    expect(() => readCall(s, 'bookmarks.get', [made.id])).toThrow("Can't find bookmark for id.");
  });
});

describe('history', () => {
  it('searches one entry per address, newest first, and reports visits and removals', () => {
    let [s, sp] = space();
    const was = s;
    const now = Date.now();
    [s] = run(s, (d) => {
      ops.recordVisit(d, 'https://a.test/', 'Alpha', now - 1000, sp);
      ops.recordVisit(d, 'https://a.test/', 'Alpha', now - 500);
      ops.recordVisit(d, 'https://b.test/', 'Beta', now);
    });
    expect((readCall(s, 'history.search', [{ text: '' }]) as { url: string; visitCount: number }[]).map((h) => [h.url, h.visitCount])).toEqual([['https://b.test/', 1], ['https://a.test/', 2]]);
    expect(readCall(s, 'history.search', [{ text: 'alp' }])).toHaveLength(1);
    expect(hostEvents(was, s).map((e) => e.name)).toEqual(['history.onVisited', 'history.onVisited']);
    const before = s;
    [s] = run(s, (d) => writeCall(d, 'history.deleteUrl', [{ url: 'https://a.test/' }], T0));
    expect(hostEvents(before, s)).toEqual([{ name: 'history.onVisitRemoved', args: [{ allHistory: false, urls: ['https://a.test/'] }] }]);
  });
});
