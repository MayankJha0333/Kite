import { describe, expect, it } from 'vitest';
import { addFavorite, closeItem, newTab, openerToReturnTo, pinItem } from '@shared/ops';
import { archiveItem } from '@shared/archive';
import { createSpace } from '@shared/spaces';
import { createSplit } from '@shared/split';
import { duplicateItem } from '@shared/folders';
import { fresh, run, T0 } from './helpers';
import type { AppState, TabItem } from '@shared/types';

/** A page, and a tab one of its links opened. */
function linked(): [AppState, string, string] {
  let s = fresh();
  let a: string, b: string;
  [s, a] = run(s, (d) => newTab(d, { url: 'https://a.com', now: T0 }));
  [s, b] = run(s, (d) => newTab(d, { url: 'https://b.com', now: T0, openerId: a }));
  return [s, a, b];
}

describe('Back to the tab a link came from', () => {
  it('a tab opened from a link remembers its opener', () => {
    const [s, a, b] = linked();
    expect((s.items[b] as TabItem).openerId).toBe(a);
  });

  it('only a tab counts as an opener', () => {
    let s = fresh();
    let id: string;
    [s, id] = run(s, (d) => newTab(d, { url: 'https://a.com', now: T0, openerId: 'peek:tab_1' }));
    expect((s.items[id] as TabItem).openerId).toBeUndefined();
    [s, id] = run(s, (d) => newTab(d, { url: 'https://a.com', now: T0, openerId: null }));
    expect((s.items[id] as TabItem).openerId).toBeUndefined();
    expect(openerToReturnTo(s, id)).toBeNull();
  });

  it('returns to the opener and closes an ordinary Today tab', () => {
    const [s, a, b] = linked();
    expect(openerToReturnTo(s, b)).toEqual({ openerId: a, close: true });
    expect(openerToReturnTo(s, a)).toBeNull();
  });

  it('has nowhere to go once the opener is closed or archived', () => {
    let [s, a, b] = linked();
    [s] = run(s, (d) => closeItem(d, a, T0));
    expect(openerToReturnTo(s, b)).toBeNull();
    [s, a, b] = linked();
    [s] = run(s, (d) => archiveItem(d, a, T0));
    expect(openerToReturnTo(s, b)).toBeNull();
  });

  it('finds an opener that now lives in another Space', () => {
    let [s, a, b] = linked();
    let other: string;
    [s, other] = run(s, (d) => createSpace(d, { name: 'Work' }));
    [s] = run(s, (d) => {
      d.spaces[0].today = d.spaces[0].today.filter((x) => x !== a);
      d.spaces.find((x) => x.id === other)!.today.push(a);
    });
    expect(openerToReturnTo(s, b)).toEqual({ openerId: a, close: true });
  });

  it('keeps a tab the user pinned, made a Favorite or put in a split', () => {
    let [s, a, b] = linked();
    [s] = run(s, (d) => pinItem(d, b));
    expect(openerToReturnTo(s, b)).toEqual({ openerId: a, close: false });
    [s, a, b] = linked();
    [s] = run(s, (d) => addFavorite(d, b));
    expect(openerToReturnTo(s, b)).toEqual({ openerId: a, close: false });
    [s, a, b] = linked();
    let c: string;
    [s, c] = run(s, (d) => newTab(d, { url: 'https://c.com', now: T0 }));
    [s] = run(s, (d) => createSplit(d, [b, c], T0));
    expect(openerToReturnTo(s, b)).toEqual({ openerId: a, close: false });
  });

  it('a copy of the tab has no opener', () => {
    let [s, , b] = linked();
    let copy: string | null;
    [s, copy] = run(s, (d) => duplicateItem(d, b, T0));
    expect(openerToReturnTo(s, copy!)).toBeNull();
  });

  it('finds an opener that sits inside a split', () => {
    let [s, a, b] = linked();
    let c: string;
    [s, c] = run(s, (d) => newTab(d, { url: 'https://c.com', now: T0 }));
    [s] = run(s, (d) => createSplit(d, [a, c], T0));
    expect(openerToReturnTo(s, b)).toEqual({ openerId: a, close: true });
  });
});
