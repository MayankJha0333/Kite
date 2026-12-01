import { describe, expect, it } from 'vitest';
import { activeItemId, addFavorite, closeItem, newTab, pinItem, removeFavorite, select, setHomeHere, togglePin, unpinItem, updateTab, displayTitle } from '@shared/ops';
import { canPlace, locate, moveTo } from '@shared/tree';
import { createFolder } from '@shared/folders';
import { fresh, run, T0 } from './helpers';
import type { AppState } from '@shared/types';

function withTabs(n: number): [AppState, string[]] {
  let s = fresh();
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    let id: string;
    [s, id] = run(s, (d) => newTab(d, { url: `https://site${i}.com`, title: `Site ${i}`, now: T0 }));
    ids.push(id);
  }
  return [s, ids];
}

describe('pinned tabs', () => {
  it('pinning moves to the bottom of Pinned and remembers the home URL', () => {
    let [s, [a, b]] = withTabs(2);
    [s] = run(s, (d) => pinItem(d, a));
    [s] = run(s, (d) => pinItem(d, b));
    expect(s.spaces[0].pinned).toEqual([a, b]);
    expect(s.spaces[0].today).toEqual([]);
    expect(s.items[a]).toMatchObject({ homeUrl: 'https://site0.com' });
  });

  it('closing a pinned tab keeps it and resets it to its home URL', () => {
    let [s, [a]] = withTabs(1);
    [s] = run(s, (d) => pinItem(d, a));
    [s] = run(s, (d) => updateTab(d, a, { url: 'https://site0.com/deep' }, T0));
    [s] = run(s, (d) => select(d, a, T0));
    [s] = run(s, (d) => closeItem(d, a, T0));
    expect(s.spaces[0].pinned).toEqual([a]);
    expect(s.items[a]).toMatchObject({ url: 'https://site0.com' });
    expect(activeItemId(s)).toBeNull();
    expect(s.closed).toHaveLength(0);
  });

  it('unpinning puts it at the top of Today and forgets home', () => {
    let [s, [a, b]] = withTabs(2);
    [s] = run(s, (d) => pinItem(d, a));
    [s] = run(s, (d) => unpinItem(d, a));
    expect(s.spaces[0].today).toEqual([a, b]);
    expect((s.items[a] as { homeUrl?: string }).homeUrl).toBeUndefined();
  });

  it('togglePin flips between the two', () => {
    let [s, [a]] = withTabs(1);
    [s] = run(s, (d) => togglePin(d, a));
    expect(locate(s, a)?.list).toBe('pinned');
    [s] = run(s, (d) => togglePin(d, a));
    expect(locate(s, a)?.list).toBe('today');
  });

  it('tidies the title when pinning (if enabled) without losing the real title', () => {
    let s = fresh();
    let a: string;
    [s, a] = run(s, (d) => newTab(d, { url: 'https://github.com/x/y', title: 'x/y: thing · GitHub', now: T0 }));
    [s] = run(s, (d) => pinItem(d, a));
    expect(displayTitle(s.items[a])).toBe('x/y: thing');
    expect(s.items[a]).toMatchObject({ title: 'x/y: thing · GitHub' });
    let b: string;
    [s, b] = run(s, (d) => newTab(d, { url: 'https://github.com/q', title: 'q · GitHub', now: T0 }));
    [s] = run(s, (d) => pinItem(d, b, false));
    expect(displayTitle(s.items[b])).toBe('q · GitHub');
  });

  it('“set as home” updates the remembered page', () => {
    let [s, [a]] = withTabs(1);
    [s] = run(s, (d) => pinItem(d, a));
    [s] = run(s, (d) => updateTab(d, a, { url: 'https://site0.com/inbox' }, T0));
    [s] = run(s, (d) => setHomeHere(d, a));
    expect(s.items[a]).toMatchObject({ homeUrl: 'https://site0.com/inbox' });
  });

  it('cannot pin twice or pin unknown items', () => {
    let [s, [a]] = withTabs(1);
    let r: boolean;
    [s, r] = run(s, (d) => pinItem(d, a));
    expect(r).toBe(true);
    [s, r] = run(s, (d) => pinItem(d, a));
    expect(r).toBe(false);
    [, r] = run(s, (d) => pinItem(d, 'nope'));
    expect(r).toBe(false);
  });
});

describe('favorites', () => {
  it('adds tabs to the shared Favorites list in order', () => {
    let [s, [a, b]] = withTabs(2);
    [s] = run(s, (d) => addFavorite(d, a));
    [s] = run(s, (d) => addFavorite(d, b, 0));
    expect(s.favorites).toEqual([b, a]);
    expect(s.spaces[0].today).toEqual([]);
    expect(locate(s, a)).toMatchObject({ list: 'favorites', spaceId: null });
  });

  it('closing a favorite keeps it and resets it', () => {
    let [s, [a]] = withTabs(1);
    [s] = run(s, (d) => addFavorite(d, a));
    [s] = run(s, (d) => updateTab(d, a, { url: 'https://site0.com/x' }, T0));
    [s] = run(s, (d) => closeItem(d, a, T0));
    expect(s.favorites).toEqual([a]);
    expect(s.items[a]).toMatchObject({ url: 'https://site0.com' });
  });

  it('favorites stay put when switching Spaces', () => {
    let [s, [a]] = withTabs(1);
    [s] = run(s, (d) => addFavorite(d, a));
    [s] = run(s, (d) => {
      d.spaces.push({ ...d.spaces[0], id: 'sp2', name: 'Two', pinned: [], today: [] });
      d.activeSpaceId = 'sp2';
    });
    [s] = run(s, (d) => select(d, a, T0));
    expect(s.activeSpaceId).toBe('sp2');
    expect(s.activeBySpace.sp2).toBe(a);
  });

  it('removing a favorite drops it into the current Space', () => {
    let [s, [a, b]] = withTabs(2);
    [s] = run(s, (d) => addFavorite(d, a));
    [s] = run(s, (d) => addFavorite(d, b));
    [s] = run(s, (d) => removeFavorite(d, a));
    expect(s.spaces[0].today).toEqual([a]);
    [s] = run(s, (d) => removeFavorite(d, b, 'pinned'));
    expect(s.spaces[0].pinned).toEqual([b]);
    expect(s.items[b]).toMatchObject({ homeUrl: 'https://site1.com' });
  });

  it('only tabs can be favorites', () => {
    let s = fresh();
    [s] = run(s, (d) => {
      d.items.n = { id: 'n', kind: 'note', title: 'N', html: '', createdAt: 0, updatedAt: 0, lastActiveAt: 0 };
      d.spaces[0].today.push('n');
    });
    const [, r] = run(s, (d) => addFavorite(d, 'n'));
    expect(r).toBe(false);
  });
});

describe('a tab still on the start page', () => {
  it('cannot be pinned or made a Favorite, so no pinned row ever reads "New Tab"', () => {
    let s = fresh();
    let id: string;
    [s, id] = run(s, (d) => newTab(d, { url: 'kite://newtab', title: 'New Tab', now: T0 }));
    expect(run(s, (d) => pinItem(d, id))[1]).toBe(false);
    expect(run(s, (d) => togglePin(d, id))[1]).toBe(false);
    expect(run(s, (d) => addFavorite(d, id))[1]).toBe(false);
    expect(locate(s, id)?.list).toBe('today');
  });

  it('cannot be dragged into Pinned or Favorites from Today', () => {
    let s = fresh();
    let id: string;
    [s, id] = run(s, (d) => newTab(d, { url: 'kite://newtab', title: 'New Tab', now: T0 }));
    expect(canPlace(s, id, { list: 'pinned', parentId: null })).toBe(false);
    expect(canPlace(s, id, { list: 'favorites', parentId: null })).toBe(false);
    expect(canPlace(s, id, { list: 'today', parentId: null })).toBe(true);
  });

  it('one that is already pinned can still be moved around Pinned, into a folder there, and unpinned', () => {
    let s = fresh();
    let a: string, b: string, folder: string;
    [s, a] = run(s, (d) => newTab(d, { url: 'https://a.com', title: 'A', now: T0 }));
    [s, b] = run(s, (d) => newTab(d, { url: 'https://b.com', title: 'B', now: T0 }));
    [s] = run(s, (d) => {
      pinItem(d, a);
      pinItem(d, b);
      const t = d.items[b];
      if (t.kind === 'tab') t.url = 'kite://newtab';
    });
    [s, folder] = run(s, (d) => createFolder(d, { title: 'F', now: T0 }));
    expect(run(s, (d) => moveTo(d, b, { list: 'pinned', spaceId: d.activeSpaceId, parentId: null, index: 0 }))[1]).toBe(true);
    expect(canPlace(s, b, { list: 'pinned', parentId: folder })).toBe(true);
    expect(canPlace(s, b, { list: 'favorites', parentId: null })).toBe(false);
    expect(run(s, (d) => unpinItem(d, b))[1]).toBe(true);
  });
});
