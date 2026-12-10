import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadState, serialize } from '@shared/persistence';
import { newTab } from '@shared/ops';
import { Storage } from '../../src/main/storage';
import { fresh, run, T0 } from './helpers';

describe('loadState', () => {
  it('gives a fresh state for nothing or junk', () => {
    for (const raw of [null, undefined, 42, 'x', [], { spaces: [] }]) {
      const s = loadState(raw);
      expect(s.spaces).toHaveLength(1);
      expect(s.activeSpaceId).toBe(s.spaces[0].id);
    }
  });

  it('round-trips a real state', () => {
    let s = fresh();
    [s] = run(s, (d) => newTab(d, { url: 'https://a.com', now: T0 }));
    const back = loadState(JSON.parse(serialize(s)));
    expect(back.items).toEqual(s.items);
    expect(back.spaces[0].today).toEqual(s.spaces[0].today);
  });

  it('fills settings added in newer versions and keeps custom ones', () => {
    const s = fresh();
    const raw = JSON.parse(serialize(s));
    delete raw.settings.radius;
    raw.settings.sidebarWidth = 333;
    raw.settings.shortcuts = { commandBar: 'mod+k' };
    const back = loadState(raw);
    expect(back.settings.radius).toBe(5);
    expect(back.settings.sidebarWidth).toBe(333);
    expect(back.settings.shortcuts.commandBar).toBe('mod+k');
    expect(back.settings.shortcuts.closeTab).toBe('mod+w');
  });

  it('repairs broken references', () => {
    let s = fresh();
    let a: string;
    [s, a] = run(s, (d) => newTab(d, { url: 'https://a.com', now: T0 }));
    const raw = JSON.parse(serialize(s));
    raw.spaces[0].today.push('missing', a); // dangling + duplicate
    raw.items.orphan = { id: 'orphan', kind: 'tab', url: 'https://o.com', title: 'o', createdAt: 0, lastActiveAt: 0 };
    raw.activeBySpace[raw.spaces[0].id] = 'missing';
    raw.activeSpaceId = 'nope';
    raw.spaces[0].favorites = [a];
    const back = loadState(raw);
    expect(back.spaces[0].favorites).toEqual([a]);
    expect(back.spaces[0].today).toEqual([]);
    expect(back.items.orphan).toBeUndefined();
    expect(back.activeSpaceId).toBe(back.spaces[0].id);
    expect(back.activeBySpace[back.spaces[0].id]).toBeNull();
  });

  describe('Favorites that were once shared by every Space', () => {
    const legacy = (activeIndex: number | 'unknown') => {
      let s = fresh();
      const ids: string[] = [];
      for (const u of ['https://a.com', 'https://b.com', 'https://c.com', 'https://d.com']) {
        let id: string;
        [s, id] = run(s, (d) => newTab(d, { url: u, now: T0, activate: false }));
        ids.push(id);
      }
      const raw = JSON.parse(serialize(s));
      const two = { ...raw.spaces[0], id: 'space_two', name: 'Two', pinned: [], today: [], favorites: [] };
      raw.spaces.push(two);
      raw.spaces[0].today = [ids[3]];
      two.today = [ids[2]];
      delete raw.spaces[0].favorites;
      delete two.favorites;
      raw.favorites = [ids[0], ids[1]];
      raw.activeSpaceId = activeIndex === 'unknown' ? 'gone' : raw.spaces[activeIndex].id;
      return { raw, ids };
    };

    it('move, in order, to the Space that was open, and to no other', () => {
      const { raw, ids } = legacy(1);
      const s = loadState(raw);
      expect(s.spaces[1].favorites).toEqual([ids[0], ids[1]]);
      expect(s.spaces[0].favorites).toEqual([]);
      expect(s.spaces[1].today).toEqual([ids[2]]);
      expect(s.spaces[0].today).toEqual([ids[3]]);
      expect(ids.every((id) => s.items[id])).toBe(true);
      expect('favorites' in s).toBe(false);
    });

    it('leave no other Space pointing at a Favorite it no longer holds', () => {
      const { raw, ids } = legacy(1);
      raw.activeBySpace[raw.spaces[0].id] = ids[0];
      raw.activeBySpace.space_two = ids[1];
      const s = loadState(raw);
      expect(s.activeBySpace[s.spaces[0].id]).toBeNull();
      expect(s.activeBySpace.space_two).toBe(ids[1]);
    });

    it('go to the first Space when the open one is unknown', () => {
      const { raw, ids } = legacy('unknown');
      const s = loadState(raw);
      expect(s.spaces[0].favorites).toEqual([ids[0], ids[1]]);
      expect(s.spaces[1].favorites).toEqual([]);
    });

    it('are added after the Favorites that Space already has', () => {
      const { raw, ids } = legacy(0);
      raw.spaces[0].favorites = [ids[3]];
      raw.spaces[0].today = [];
      expect(loadState(raw).spaces[0].favorites).toEqual([ids[3], ids[0], ids[1]]);
    });

    it('load the same again once migrated', () => {
      const { raw } = legacy(1);
      const once = loadState(raw);
      const again = loadState(JSON.parse(serialize(once)));
      expect(again).toEqual(once);
      expect(JSON.parse(serialize(once)).favorites).toBeUndefined();
    });

    it('are not duplicated when the same tab also sits in Pinned', () => {
      const { raw, ids } = legacy(0);
      raw.spaces[0].pinned = [ids[0]];
      const s = loadState(raw);
      expect(s.spaces[0].favorites).toEqual([ids[0], ids[1]]);
      expect(s.spaces[0].pinned).toEqual([]);
    });
  });

  it('drops folders from Today; a split with one page left becomes that tab (not lost)', () => {
    const s = fresh();
    const raw = JSON.parse(serialize(s));
    raw.items.f = { id: 'f', kind: 'folder', title: 'F', children: [], collapsed: false, createdAt: 0 };
    raw.items.t = { id: 't', kind: 'tab', url: 'https://t.com', title: 't', createdAt: 0, lastActiveAt: 0 };
    raw.items.sp = { id: 'sp', kind: 'split', panes: ['t', 'gone'], orientation: 'row', sizes: [0.5, 0.5], focused: 0, createdAt: 0, lastActiveAt: 0 };
    raw.items.empty = { id: 'empty', kind: 'split', panes: [], orientation: 'row', sizes: [], focused: 0, createdAt: 0, lastActiveAt: 0 };
    raw.spaces[0].today = ['f', 'sp', 'empty'];
    const back = loadState(raw);
    expect(back.spaces[0].today).toEqual(['t']);
    expect(back.items.t).toBeDefined();
    expect(back.items.sp).toBeUndefined();
  });

  it('never crashes on broken Space entries', () => {
    const raw = JSON.parse(serialize(fresh()));
    raw.spaces.push(null, 42, { name: 'no id' });
    expect(() => loadState(raw)).not.toThrow();
    expect(loadState(raw).spaces).toHaveLength(1);
    expect(loadState({ spaces: [null] }).spaces).toHaveLength(1);
  });
});

describe('Storage (disk)', () => {
  it('writes atomically, keeps a backup, and falls back to it if the file is broken', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kite-'));
    const st = new Storage(dir);
    expect(st.load()).toBeNull();
    st.save('{"v":1}');
    st.save('{"v":2}');
    expect(st.load()).toEqual({ v: 2 });
    expect(JSON.parse(readFileSync(st.backup, 'utf8'))).toEqual({ v: 1 });
    writeFileSync(st.file, '{broken');
    expect(st.load()).toEqual({ v: 1 });
    expect(existsSync(`${st.file}.tmp`)).toBe(false);
  });

  it('the routine (async) save writes atomically, keeps the backup, and never interleaves', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kite-'));
    const st = new Storage(dir);
    await Promise.all([st.saveAsync('{"v":1}'), st.saveAsync('{"v":2}'), st.saveAsync('{"v":3}')]);
    expect(st.load()).toEqual({ v: 3 });
    expect(JSON.parse(readFileSync(st.backup, 'utf8'))).toEqual({ v: 2 });
    expect(existsSync(`${st.file}.tmp`)).toBe(false);
    await expect(st.saveAsync('{broken')).rejects.toThrow();
    expect(st.load()).toEqual({ v: 3 });
  });

  it('keeps one dated snapshot per day for a week', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kite-'));
    const st = new Storage(dir);
    expect(st.snapshot()).toBeNull(); // nothing saved yet
    st.save('{"v":1}');
    for (let d = 1; d <= 10; d++) st.snapshot(new Date(Date.UTC(2026, 10, d)));
    const { readdirSync } = await import('node:fs');
    const files = readdirSync(st.snapshots).sort();
    expect(files).toHaveLength(7);
    expect(files[0]).toBe('kite-data-2026-11-04.json');
    expect(files[6]).toBe('kite-data-2026-11-10.json');
  });

  it('keeps an untouched copy of a file written by a newer Kite', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kite-'));
    const st = new Storage(dir);
    st.save('{"version":99,"x":1}');
    st.load();
    expect(existsSync(join(dir, 'kite-data.from-newer-version-99.json'))).toBe(true);
  });

  it('when neither file can be read, keeps a copy of the broken one and says so; a new profile does not', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kite-'));
    const fresh = new Storage(dir);
    expect(fresh.load()).toBeNull();
    expect(fresh.unreadable).toBe(false);
    writeFileSync(fresh.file, '{broken main');
    writeFileSync(fresh.backup, '{broken backup');
    const st = new Storage(dir);
    expect(st.load()).toBeNull();
    expect(st.unreadable).toBe(true);
    const { readdirSync } = await import('node:fs');
    const kept = readdirSync(dir).filter((f) => /^kite-data\.unreadable-.*\.json$/.test(f));
    expect(kept).toHaveLength(1);
    expect(readFileSync(join(dir, kept[0]), 'utf8')).toBe('{broken main');
    // The newest backup that still parses is the one offered.
    mkdirSync(st.snapshots, { recursive: true });
    writeFileSync(join(st.snapshots, 'kite-data-2026-11-01.json'), '{"v":1}');
    writeFileSync(join(st.snapshots, 'kite-data-2026-11-02.json'), '{"v":2}');
    writeFileSync(join(st.snapshots, 'kite-data-2026-11-03.json'), '{broken');
    expect(st.newestSnapshot()?.date).toBe('2026-11-02');
  });

  it('refuses to write invalid JSON', () => {
    const st = new Storage(mkdtempSync(join(tmpdir(), 'kite-')));
    expect(() => st.save('{nope')).toThrow();
    expect(st.load()).toBeNull();
  });
});

describe('search engine default', () => {
  it('new data starts on Google; the old DuckDuckGo default becomes Google unless it was chosen on purpose', () => {
    expect(loadState(null).settings.searchEngine).toBe('https://www.google.com/search?q=%s');
    const old = loadState({ settings: { searchEngine: 'https://duckduckgo.com/?q=%s' } });
    expect(old.settings.searchEngine).toBe('https://www.google.com/search?q=%s');
    const chosen = loadState({ settings: { searchEngine: 'https://duckduckgo.com/?q=%s', searchEngineChosen: true } });
    expect(chosen.settings.searchEngine).toBe('https://duckduckgo.com/?q=%s');
    const kagi = loadState({ settings: { searchEngine: 'https://kagi.com/search?q=%s' } });
    expect(kagi.settings.searchEngine).toBe('https://kagi.com/search?q=%s');
  });
});

describe('page margin default', () => {
  it('new data starts on Floating (10)', () => {
    expect(loadState(null).settings.gap).toBe(10);
    expect(loadState({}).settings.gap).toBe(10);
  });

  it('a copy on an earlier default (Edge 0, old Floating 8) moves to 10 once; Airy and other margins are kept', () => {
    expect(loadState({ settings: { gap: 8 } }).settings.gap).toBe(10);
    expect(loadState({ settings: { gap: 0, layoutVersion: 1 } }).settings.gap).toBe(10);
    expect(loadState({ settings: { gap: 14 } }).settings.gap).toBe(14);
    expect(loadState({ settings: { gap: 3 } }).settings.gap).toBe(3);
  });

  it("Arc's layout (version 3): a copy on the old 264 / 12 defaults moves to 228 / 5 once; chosen sizes are kept", () => {
    const old = loadState({ settings: { sidebarWidth: 264, radius: 12, layoutVersion: 2 } }).settings;
    expect([old.sidebarWidth, old.radius]).toEqual([228, 5]);
    const kept = loadState({ settings: { sidebarWidth: 300, radius: 20, layoutVersion: 2 } }).settings;
    expect([kept.sidebarWidth, kept.radius]).toEqual([300, 20]);
    const later = loadState({ settings: { sidebarWidth: 264, radius: 12, layoutVersion: 3 } }).settings;
    expect([later.sidebarWidth, later.radius]).toEqual([264, 12]);
  });

  it('runs once: Edge picked afterwards is kept on every later load', () => {
    const first = loadState({ settings: { gap: 8 } });
    expect(first.settings.layoutVersion).toBe(3);
    first.settings.gap = 0;
    const again = loadState(JSON.parse(serialize(first)));
    expect(again.settings.gap).toBe(0);
  });
});

describe('motion feels from older versions', () => {
  it('Smooth and Springy load as Calm; the three current feels and nonsense are handled', () => {
    const load = (motionFeel: unknown) => loadState({ settings: { motionFeel } }).settings.motionFeel;
    expect(load('smooth')).toBe('style');
    expect(load('spring')).toBe('style');
    expect(load('snappy')).toBe('snappy');
    expect(load('bouncy')).toBe('bouncy');
    expect(load('style')).toBe('style');
    expect(load('wobbly')).toBe('style');
    expect(load(7)).toBe('style');
  });
});
