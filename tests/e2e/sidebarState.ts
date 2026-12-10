/** A saved state for the sidebar specs: one Space with Favorites, a folder with tabs, and some Today tabs. */
let n = 0;
const uid = (p: string) => `${p}_${(++n).toString(36).padStart(10, 'x')}`;
const tab = (url: string, title?: string) => ({ id: uid('tab'), kind: 'tab', url, title: title ?? url.replace(/^https?:\/\//, ''), createdAt: Date.now(), lastActiveAt: Date.now() });

export function sidebarState(opts: { collapsed?: boolean; today?: number; favorites?: number; extraSpace?: boolean; emptyFolder?: boolean } = {}) {
  const items: Record<string, unknown> = {};
  const add = <T extends { id: string }>(it: T) => ((items[it.id] = it), it.id);
  const kids = (opts.emptyFolder ? [] : [tab('https://k1.example.com', 'Kid one'), tab('https://k2.example.com', 'Kid two')]).map(add);
  const folder = { id: uid('fld'), kind: 'folder', title: 'Work', children: kids, collapsed: !!opts.collapsed, createdAt: Date.now() };
  const pinned = [add(folder), add(tab('https://music.example.com', 'Music'))];
  const today = Array.from({ length: opts.today ?? 5 }, (_, i) => add(tab(`https://t${i}.example.com/page`, `Today ${i}`)));
  const favorites = Array.from({ length: opts.favorites ?? 0 }, (_, i) => add(tab(`https://f${i}.example.com`, `Fav ${i}`)));
  const theme = { colors: ['#e9f0ee', '#c2187a'], mode: 'light', intensity: 1, grain: false };
  const spaces = [{ id: 'space_0000000000', name: 'Home', icon: '🏠', theme, favorites, pinned, today }];
  if (opts.extraSpace) spaces.push({ id: 'space_0000000001', name: 'Work', icon: '💼', theme, favorites: [], pinned: [], today: [] });
  return {
    version: 1, items, spaces, activeSpaceId: spaces[0].id, activeBySpace: { [spaces[0].id]: today[0] }, archive: [], history: [{ url: 'https://a.com', title: 'a', visits: 1, lastVisitAt: 1 }], boosts: [], routes: [],
    settings: { layoutVersion: 3, themeVersion: 4 }, home: { widgets: [], firstRunSeen: true }, closed: [],
    ids: { folder: folder.id, kids, pinned, today, favorites },
  };
}
