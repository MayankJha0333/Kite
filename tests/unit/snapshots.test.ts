import { describe, expect, it } from 'vitest';
import { SnapshotCache, canCapture, coverMatches, emptyTrail, pageKey, snapshotKey, trailCommit, trailTarget } from '@shared/snapshots';

describe('page snapshots', () => {
  it('keys a page by tab and URL without the fragment', () => {
    expect(pageKey('https://a.com/x#top')).toBe('https://a.com/x');
    expect(snapshotKey('t1', 'https://a.com/x#a')).toBe(snapshotKey('t1', 'https://a.com/x#b'));
    expect(snapshotKey('t1', 'https://a.com/x')).not.toBe(snapshotKey('t2', 'https://a.com/x'));
  });

  it('keeps the most recently used pictures and drops the oldest past the limit', () => {
    const c = new SnapshotCache(3, 1000);
    c.put('a', 'https://1', 'p1', 0);
    c.put('a', 'https://2', 'p2', 0);
    c.put('a', 'https://3', 'p3', 0);
    expect(c.get('a', 'https://1', 1)).toBe('p1'); // 1 is now the freshest
    c.put('a', 'https://4', 'p4', 2);
    expect(c.size).toBe(3);
    expect(c.get('a', 'https://2', 3)).toBeNull();
    expect(c.get('a', 'https://1', 3)).toBe('p1');
  });

  it('replaces a picture of the same page instead of growing', () => {
    const c = new SnapshotCache(3, 1000);
    c.put('a', 'https://1', 'old', 0);
    c.put('a', 'https://1#x', 'new', 5);
    expect(c.size).toBe(1);
    expect(c.get('a', 'https://1', 6)).toBe('new');
  });

  it('does not hand out a picture that is too old, and forgets it', () => {
    const c = new SnapshotCache(3, 1000);
    c.put('a', 'https://1', 'p', 0);
    expect(c.get('a', 'https://1', 1001)).toBeNull();
    expect(c.size).toBe(0);
  });

  it('forgets every picture of a closed tab', () => {
    const c = new SnapshotCache();
    c.put('a', 'https://1', 'p', 0);
    c.put('a', 'https://2', 'p', 0);
    c.put('b', 'https://1', 'p', 0);
    c.dropTab('a');
    expect(c.size).toBe(1);
  });

  it('captures only visible http(s) pages outside Claude’s Space', () => {
    const ok = { url: 'https://a.com', claude: false, visible: true };
    expect(canCapture(ok)).toBe(true);
    expect(canCapture({ ...ok, claude: true })).toBe(false);
    expect(canCapture({ ...ok, visible: false })).toBe(false);
    expect(canCapture({ ...ok, url: 'kite://home' })).toBe(false);
    expect(canCapture({ ...ok, url: 'about:blank' })).toBe(false);
  });

  it('drops a cover when the live page is not the one pictured', () => {
    expect(coverMatches('https://a.com/x', 'https://a.com/x#y')).toBe(true);
    expect(coverMatches('https://a.com/x', 'https://a.com/login')).toBe(false);
  });
});

describe('history trail', () => {
  const walk = (urls: string[]) => urls.reduce((t, u) => trailCommit(t, u, 0), emptyTrail());

  it('records pages in order and knows where Back and Forward land', () => {
    const t = walk(['https://a', 'https://b', 'https://c']);
    expect(trailTarget(t, -1)).toBe('https://b');
    expect(trailTarget(t, 1)).toBeNull();
    const back = trailCommit(t, 'https://b', -1);
    expect(trailTarget(back, -1)).toBe('https://a');
    expect(trailTarget(back, 1)).toBe('https://c');
  });

  it('a new page after Back cuts off the forward pages', () => {
    const back = trailCommit(walk(['https://a', 'https://b']), 'https://a', -1);
    const t = trailCommit(back, 'https://z', 0);
    expect(t.urls).toEqual(['https://a', 'https://z']);
    expect(trailTarget(t, 1)).toBeNull();
  });

  it('a reload or a redirect to the same page changes nothing', () => {
    const t = walk(['https://a', 'https://b']);
    expect(trailCommit(t, 'https://b#x', 0)).toBe(t);
  });

  it('a step that landed elsewhere is just a new page', () => {
    const t = walk(['https://a', 'https://b']);
    expect(trailCommit(t, 'https://elsewhere', -1).urls).toEqual(['https://a', 'https://b', 'https://elsewhere']);
  });
});
