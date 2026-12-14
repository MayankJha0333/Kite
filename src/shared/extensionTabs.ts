import type { AppState, ID } from './types';
import { detach, locate } from './tree';
import { createFolder, dropItems } from './folders';
import { activeTab, displayTitle, duplicateTab, pinItem, removeFavorite, toggleFolder, unpinItem } from './ops';
import { partitionForSpace } from './profiles';

export interface ModelTab {
  id: ID;
  url: string;
  title: string;
  favicon?: string;
  pinned: boolean;
  folder: ID | null;
  partition: string;
}

export interface ModelGroup {
  id: ID;
  title: string;
  collapsed: boolean;
  partition: string;
}

export interface TabModel {
  tabs: ModelTab[];
  groups: ModelGroup[];
  active: ID | null;
}

export function tabModel(s: AppState): TabModel {
  const tabs: ModelTab[] = [];
  const groups: ModelGroup[] = [];
  for (const sp of s.spaces) {
    const partition = partitionForSpace(sp);
    const add = (id: ID, pinned: boolean, folder: ID | null) => {
      const it = s.items[id];
      if (it?.kind === 'tab') tabs.push({ id, url: it.url, title: displayTitle(it), favicon: it.favicon, pinned, folder, partition });
      else if (it?.kind === 'split') it.panes.forEach((p) => add(p, pinned, folder));
      else if (it?.kind === 'folder') {
        groups.push({ id, title: it.title, collapsed: it.collapsed, partition });
        it.children.forEach((c) => add(c, pinned, id));
      }
    };
    sp.favorites.forEach((id) => add(id, true, null));
    sp.pinned.forEach((id) => add(id, true, null));
    sp.today.forEach((id) => add(id, false, null));
  }
  return { tabs, groups, active: activeTab(s)?.id ?? null };
}

export type TabAction =
  | { kind: 'activate'; id: ID }
  | { kind: 'close'; ids: ID[] }
  | { kind: 'discard'; id: ID }
  | { kind: 'navigate'; id: ID; url: string }
  | { kind: 'move'; ids: ID[]; before: ID | null }
  | { kind: 'pin'; id: ID; pinned: boolean }
  | { kind: 'duplicate'; id: ID }
  | { kind: 'group'; ids: ID[]; folder: ID | null }
  | { kind: 'ungroup'; ids: ID[] }
  | { kind: 'folder'; id: ID; title?: string; collapsed?: boolean };

function sidebarItem(s: AppState, id: ID): ID {
  return locate(s, id) ? id : (Object.values(s.items).find((it) => it.kind === 'split' && it.panes.includes(id))?.id ?? id);
}

export function applyTabAction(s: AppState, a: TabAction, now: number): ID | null {
  switch (a.kind) {
    case 'move': {
      const ids = [...new Set(a.ids.map((id) => sidebarItem(s, id)))];
      const before = a.before ? sidebarItem(s, a.before) : null;
      if (before && !ids.includes(before)) dropItems(s, ids, { type: 'before', id: before });
      else if (!before) dropItems(s, ids, { type: 'end', list: 'today', spaceId: locate(s, ids[0])?.spaceId ?? s.activeSpaceId });
      return null;
    }
    case 'pin': {
      const id = sidebarItem(s, a.id);
      if (a.pinned) pinItem(s, id);
      else if (locate(s, id)?.list === 'favorites') removeFavorite(s, id);
      else if (!locate(s, id)?.parentId) unpinItem(s, id);
      return null;
    }
    case 'duplicate':
      return duplicateTab(s, a.id, now);
    case 'group': {
      const ids = a.ids.map((id) => sidebarItem(s, id));
      if (a.folder && s.items[a.folder]?.kind === 'folder') dropItems(s, ids, { type: 'into', folderId: a.folder });
      else return createFolder(s, { spaceId: locate(s, ids[0])?.spaceId, items: ids, now });
      return a.folder;
    }
    case 'ungroup':
      for (const raw of a.ids) {
        const id = sidebarItem(s, raw);
        const folder = locate(s, id)?.parentId;
        if (!folder) continue;
        dropItems(s, [id], { type: 'after', id: folder });
        const f = s.items[folder];
        if (f?.kind === 'folder' && !f.children.length) {
          detach(s, folder);
          delete s.items[folder];
        }
      }
      return null;
    case 'folder': {
      const f = s.items[a.id];
      if (f?.kind !== 'folder') return null;
      if (typeof a.title === 'string') f.title = a.title;
      if (typeof a.collapsed === 'boolean') toggleFolder(s, a.id, a.collapsed);
      return null;
    }
    default:
      return null;
  }
}

export function groupNumber(folderId: ID): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < folderId.length; i++) h = Math.imul(h ^ folderId.charCodeAt(i), 0x01000193);
  return (h >>> 1) || 1;
}

export function moved(was: string[], now: string[]): string[] {
  const pos = new Map(was.map((id, i) => [id, i]));
  const kept = longestIncreasingSubsequence(now.map((id) => pos.get(id)!));
  return now.filter((_, i) => !kept.has(i));
}

function longestIncreasingSubsequence(seq: number[]): Set<number> {
  const tails: number[] = [];
  const prev = new Array<number>(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]] < seq[i]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const kept = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) kept.add(i);
  return kept;
}
