// Automatic extension updates: reading Google's answer, comparing versions, and spotting new asks.
import { describe, expect, it } from 'vitest';
import { iconMimeType, isNewerVersion, largestIconPath, newAsks, parseUpdateCheck, webStoreUpdateCheckUrl, type ExtensionSummary } from '../../src/shared/extensions';

const ID = 'ddkjiahejlhfcafbddmgiahcphecmpfh';
const HASH = 'a'.repeat(64);
const answer = (app: string) => `<?xml version="1.0" encoding="UTF-8"?><gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">${app}</gupdate>`;
const ok = (codebase: string, version = '2026.1127.1828', hash = HASH) =>
  answer(`<app appid="${ID}" status="ok"><updatecheck codebase="${codebase}" hash_sha256="${hash}" status="ok" version="${version}"/></app>`);

describe("reading Google's update answer", () => {
  it('asks for the right extension and version', () => {
    expect(webStoreUpdateCheckUrl(ID, '1.2.3', '140.0.0.0')).toBe(
      `https://clients2.google.com/service/update2/crx?response=updatecheck&acceptformat=crx2,crx3&prodversion=140.0.0.0&x=id%3D${ID}%26v%3D1.2.3%26uc`,
    );
  });

  it('reads a newer version, where to get it and its checksum', () => {
    expect(parseUpdateCheck(ok('https://clients2.googleusercontent.com/crx/blobs/X/E.crx'), ID)).toEqual({
      status: 'update',
      version: '2026.1127.1828',
      codebase: 'https://clients2.googleusercontent.com/crx/blobs/X/E.crx',
      sha256: HASH,
    });
    expect(parseUpdateCheck(ok('https://r1---sn-x.gvt1.com/edgedl/E.crx?a=1&amp;b=2'), ID)).toMatchObject({ codebase: 'https://r1---sn-x.gvt1.com/edgedl/E.crx?a=1&b=2' });
  });

  it('reads "no update"', () => {
    expect(parseUpdateCheck(answer(`<app appid="${ID}" status="ok"><updatecheck status="noupdate"/></app>`), ID)).toEqual({ status: 'noupdate' });
  });

  it('refuses a download from anywhere but Google, over anything but https', () => {
    for (const url of ['http://clients2.googleusercontent.com/x.crx', 'https://evil.com/x.crx', 'https://clients2.googleusercontent.com.evil.com/x.crx', 'https://gvt1.com.evil.com/x.crx', 'not a url'])
      expect(parseUpdateCheck(ok(url), ID)).toBeNull();
  });

  it('refuses an answer about another extension, an error, a bad version or checksum', () => {
    expect(parseUpdateCheck(ok('https://clients2.googleusercontent.com/x.crx'), 'a'.repeat(32))).toBeNull();
    expect(parseUpdateCheck(answer(`<app appid="${ID}" status="error-unknownApplication"/>`), ID)).toBeNull();
    expect(parseUpdateCheck(ok('https://clients2.googleusercontent.com/x.crx', '1.x'), ID)).toBeNull();
    expect(parseUpdateCheck(ok('https://clients2.googleusercontent.com/x.crx', '1.0', 'abc'), ID)).toBeNull();
    expect(parseUpdateCheck('garbage', ID)).toBeNull();
  });
});

describe('versions', () => {
  it('compares up to four numbers, with missing parts as 0', () => {
    expect(isNewerVersion('1.10', '1.9')).toBe(true);
    expect(isNewerVersion('2', '1.99.99.99')).toBe(true);
    expect(isNewerVersion('1.0.0', '1')).toBe(false);
    expect(isNewerVersion('1.2', '1.2.1')).toBe(false);
    expect(isNewerVersion('2026.1127.1828', '2026.1127.1828')).toBe(false);
  });
});

describe('what an update newly asks for', () => {
  const summary = (access: string[], sites: string[]): ExtensionSummary => ({ name: 'X', version: '1', description: '', manifestVersion: 3, access, sites, limits: [], hasPopup: false, hasOptions: false });

  it('lists only abilities and sites the installed version lacks', () => {
    expect(newAsks(summary(['Read your tabs'], ['a.com']), summary(['Read your tabs', 'See your history'], ['a.com', 'b.com']))).toEqual({ access: ['See your history'], sites: ['b.com'] });
  });

  it('asks nothing new when the update asks for the same or less', () => {
    expect(newAsks(summary(['Read your tabs'], ['a.com', 'b.com']), summary([], ['a.com']))).toEqual({ access: [], sites: [] });
  });

  it('counts no site as new once it can already read every site', () => {
    expect(newAsks(summary([], ['All websites']), summary([], ['a.com']))).toEqual({ access: [], sites: [] });
    expect(newAsks(summary([], ['a.com']), summary([], ['All websites']))).toEqual({ access: [], sites: ['All websites'] });
  });
});

describe("an extension's icon", () => {
  it('picks the largest of its icons, else its toolbar icon', () => {
    expect(largestIconPath({ icons: { '16': 'i16.png', '128': 'img/i128.png', '48': 'i48.png' } })).toBe('img/i128.png');
    expect(largestIconPath({ action: { default_icon: { '32': '/icons/a.png' } } })).toBe('icons/a.png');
    expect(largestIconPath({ browser_action: { default_icon: 'b.svg' } })).toBe('b.svg');
    expect(largestIconPath({})).toBeNull();
  });

  it('never points outside the extension', () => {
    expect(largestIconPath({ icons: { '128': '../../etc/passwd', '16': 'ok.png' } })).toBe('ok.png');
    expect(largestIconPath({ icons: { '128': '../x.png' } })).toBeNull();
  });

  it('only treats pictures as icons', () => {
    expect(iconMimeType('a/b.PNG')).toBe('image/png');
    expect(iconMimeType('i.svg')).toBe('image/svg+xml');
    expect(iconMimeType('evil.html')).toBeNull();
    expect(iconMimeType('noext')).toBeNull();
  });
});
