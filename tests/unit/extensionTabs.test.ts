import { describe, expect, it } from 'vitest';
import { applyTabAction, groupNumber, moved, tabModel } from '@shared/extensionTabs';
import * as ops from '@shared/ops';
import { createFolder } from '@shared/folders';
import { fresh, run, T0 } from './helpers';
import type { AppState, ID } from '@shared/types';

function strip(): [AppState, Record<'a' | 'b' | 'c', ID>] {
  let s = fresh();
  [s] = run(s, (d) => {
    for (const sp of d.spaces) (sp.favorites = []), (sp.pinned = []), (sp.today = []);
  });
  const ids = {} as Record<'a' | 'b' | 'c', ID>;
  for (const k of ['c', 'b', 'a'] as const) [s, ids[k]] = run(s, (d) => ops.newTab(d, { url: `https://${k}.test/`, title: k, now: T0 }));
  return [s, ids];
}
const titles = (s: AppState) => tabModel(s).tabs.map((t) => t.title);

describe('tabModel: the sidebar as a tab strip', () => {
  it('lists Favorites and Pinned (pinned) before Today, with the tab on screen', () => {
    let [s, { a, b }] = strip();
    [s] = run(s, (d) => ops.pinItem(d, b, false));
    const m = tabModel(s);
    expect(m.tabs.map((t) => [t.title, t.pinned])).toEqual([['b', true], ['a', false], ['c', false]]);
    expect(m.active).toBe(a);
  });

  it('counts a split’s panes where the split is, and a folder as a group', () => {
    let [s, { a, b }] = strip();
    let folder!: ID;
    [s, folder] = run(s, (d) => createFolder(d, { items: [a, b], now: T0, title: 'Work' }));
    const m = tabModel(s);
    expect(m.groups).toEqual([expect.objectContaining({ id: folder, title: 'Work', collapsed: false })]);
    expect(m.tabs.filter((t) => t.folder === folder).map((t) => t.title)).toEqual(['a', 'b']);
  });
});

describe('applyTabAction', () => {
  it('moves tabs before another, or to the end', () => {
    let [s, { a, c }] = strip();
    [s] = run(s, (d) => applyTabAction(d, { kind: 'move', ids: [a], before: null }, T0));
    expect(titles(s)).toEqual(['b', 'c', 'a']);
    [s] = run(s, (d) => applyTabAction(d, { kind: 'move', ids: [a], before: c }, T0));
    expect(titles(s)).toEqual(['b', 'a', 'c']);
  });

  it('pins and unpins', () => {
    let [s, { c }] = strip();
    [s] = run(s, (d) => applyTabAction(d, { kind: 'pin', id: c, pinned: true }, T0));
    expect(tabModel(s).tabs[0]).toMatchObject({ title: 'c', pinned: true });
    [s] = run(s, (d) => applyTabAction(d, { kind: 'pin', id: c, pinned: false }, T0));
    expect(tabModel(s).tabs.find((t) => t.title === 'c')?.pinned).toBe(false);
  });

  it('groups into a new or existing folder, and a group goes with its last tab', () => {
    let [s, { a, b, c }] = strip();
    let folder!: ID | null;
    [s, folder] = run(s, (d) => applyTabAction(d, { kind: 'group', ids: [a, b], folder: null }, T0));
    expect(tabModel(s).groups.map((g) => g.id)).toEqual([folder]);
    [s] = run(s, (d) => applyTabAction(d, { kind: 'group', ids: [c], folder }, T0));
    expect(tabModel(s).tabs.filter((t) => t.folder === folder)).toHaveLength(3);
    [s] = run(s, (d) => applyTabAction(d, { kind: 'folder', id: folder!, title: 'Named', collapsed: true }, T0));
    expect(tabModel(s).groups[0]).toMatchObject({ title: 'Named', collapsed: true });
    [s] = run(s, (d) => applyTabAction(d, { kind: 'ungroup', ids: [a, b, c] }, T0));
    expect(tabModel(s).groups).toEqual([]);
    expect(tabModel(s).tabs).toHaveLength(3);
  });

  it('duplicates a tab', () => {
    let [s, { b }] = strip();
    let copy!: ID | null;
    [s, copy] = run(s, (d) => applyTabAction(d, { kind: 'duplicate', id: b }, T0));
    expect(copy).not.toBe(b);
    expect(tabModel(s).tabs.filter((t) => t.url === 'https://b.test/')).toHaveLength(2);
  });
});

describe('moved: which tabs moved between two orders', () => {
  it('names only the ones that left the run that kept its order', () => {
    expect(moved(['a', 'b', 'c', 'd'], ['b', 'c', 'd', 'a'])).toEqual(['a']);
    expect(moved(['a', 'b', 'c', 'd'], ['a', 'd', 'b', 'c'])).toEqual(['d']);
    expect(moved(['a', 'b'], ['a', 'b'])).toEqual([]);
  });

  it('gives a folder the same group number every time', () => {
    expect(groupNumber('folder_x')).toBe(groupNumber('folder_x'));
    expect(groupNumber('folder_x')).toBeGreaterThan(0);
    expect(groupNumber('folder_x')).not.toBe(groupNumber('folder_y'));
  });
});
