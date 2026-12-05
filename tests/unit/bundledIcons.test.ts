// The icons Kite ships for the most popular sites: the set is complete, every file is a small
// real image, and a page's site finds its icon (or none) the way the sidebar and the Welcome step expect.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundledIcon, bundledTone } from '../../src/renderer/bundledIcons';
import { SITE_ICONS } from '@shared/siteIconManifest';
import { STARTER_FAVORITES } from '@shared/welcome';

const DIR = join(process.cwd(), 'src/renderer/assets/site-icons');
const hosts = Object.keys(SITE_ICONS);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_FILE = 16_000;
const MAX_TOTAL = 1_500_000;

describe('the shipped site icons', () => {
  it('are exactly 300 sites, the ones in scripts/site-icons.txt', () => {
    const listed = readFileSync(join(process.cwd(), 'scripts/site-icons.txt'), 'utf8')
      .split('\n')
      .filter((l) => l.trim() && !l.trim().startsWith('#'))
      .map((l) => l.trim().split(/\s+/)[0]);
    expect(hosts).toHaveLength(300);
    expect(new Set(hosts).size).toBe(300);
    expect([...hosts].sort()).toEqual([...listed].sort());
  });

  it('are real 64x64 PNGs, each small, all together under the budget', () => {
    let total = 0;
    for (const host of hosts) {
      const file = readFileSync(join(DIR, `${host}.png`));
      total += file.length;
      expect(file.subarray(0, 8).equals(PNG), host).toBe(true);
      expect([file.readUInt32BE(16), file.readUInt32BE(20)], host).toEqual([64, 64]);
      expect(file.length, host).toBeLessThan(MAX_FILE);
    }
    expect(total).toBeLessThan(MAX_TOTAL);
  });

  it('cover every site the Welcome step offers as a starter Favorite', () => {
    for (const site of STARTER_FAVORITES) expect(bundledIcon(site.url), site.name).toBeTruthy();
  });

  it('give every manifest site a file to show', () => {
    for (const host of hosts) expect(bundledIcon(`https://${host}/`), host).toMatch(new RegExp(`${host.replace(/\./g, '\\.')}\\.png`));
  });
});

describe('finding the icon for a page', () => {
  it('ignores www., the path and the scheme', () => {
    const plain = bundledIcon('https://github.com/');
    expect(plain).toBeTruthy();
    expect(bundledIcon('https://www.github.com/kite/issues?x=1')).toBe(plain);
    expect(bundledIcon('http://GitHub.com')).toBe(plain);
  });

  it('gives a subdomain its own icon when the set has one, and nothing when it does not', () => {
    expect(bundledIcon('https://mail.google.com/mail/u/0/')).not.toBe(bundledIcon('https://google.com/'));
    expect(bundledIcon('https://mail.google.com/')).toMatch(/mail\.google\.com/);
    expect(bundledIcon('https://no-such-product.google.com/')).toBeUndefined();
  });

  it('has nothing for an unknown site or an address that is not a site', () => {
    expect(bundledIcon('https://a-site-nobody-lists.example/')).toBeUndefined();
    expect(bundledIcon('kite://newtab')).toBeUndefined();
    expect(bundledIcon('')).toBeUndefined();
  });

  it('knows how a dark mark sits on the window before it is drawn', () => {
    expect(bundledTone(bundledIcon('https://github.com/')!)).toBe('dark');
    expect(bundledTone(bundledIcon('https://www.google.com/')!)).toBeNull();
    expect(bundledTone('https://elsewhere.example/icon.png')).toBeUndefined();
  });
});
