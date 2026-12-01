import { describe, expect, it } from 'vitest';
import { parsePasswordCsv, passwordOrigin, toPasswordCsv } from '../../src/shared/passwords';

describe('which sites passwords may be saved on', () => {
  it('allows https anywhere, normalised', () => {
    expect(passwordOrigin('https://Example.COM/login?x=1')).toBe('https://example.com');
    expect(passwordOrigin('https://example.com:443/')).toBe('https://example.com');
    expect(passwordOrigin('https://example.com:8443/a')).toBe('https://example.com:8443');
  });

  it('allows http only on this computer', () => {
    expect(passwordOrigin('http://localhost:3000/x')).toBe('http://localhost:3000');
    expect(passwordOrigin('http://127.0.0.1/')).toBe('http://127.0.0.1');
    expect(passwordOrigin('http://[::1]:8080/')).toBe('http://[::1]:8080');
    expect(passwordOrigin('http://example.com/')).toBeNull();
    expect(passwordOrigin('http://localhost.evil.com/')).toBeNull();
  });

  it('refuses everything else', () => {
    for (const u of ['file:///etc/passwd', 'data:text/html,hi', 'about:blank', 'chrome-extension://abc/x.html', 'javascript:alert(1)', 'not a url', '']) expect(passwordOrigin(u), u).toBeNull();
  });
});

describe('reading a password CSV', () => {
  it('reads Chrome and Arc files', () => {
    const csv = 'name,url,username,password,note\nExample,https://example.com/login,ann,s3cret,\nLocal,http://localhost:3000,bob,pw,hi\n';
    expect(parsePasswordCsv(csv)).toEqual({
      rows: [
        { origin: 'https://example.com', username: 'ann', password: 's3cret' },
        { origin: 'http://localhost:3000', username: 'bob', password: 'pw' },
      ],
      skipped: 0,
    });
  });

  it('reads Safari files, with any header case', () => {
    const csv = 'Title,URL,Username,Password,Notes,OTPAuth\r\nGitHub,https://github.com,ann,pw1,,\r\n';
    expect(parsePasswordCsv(csv)?.rows).toEqual([{ origin: 'https://github.com', username: 'ann', password: 'pw1' }]);
  });

  it('handles quotes, commas, doubled quotes and line breaks inside fields, and a BOM', () => {
    const csv = '﻿name,url,username,password,note\r\n"A, B",https://a.com,"ann ""the"" user","pa,ss\nword","line1\nline2"\r\n';
    expect(parsePasswordCsv(csv)).toEqual({ rows: [{ origin: 'https://a.com', username: 'ann "the" user', password: 'pa,ss\nword' }], skipped: 0 });
  });

  it('allows an empty username and counts unusable rows as skipped', () => {
    const csv = 'url,username,password\nhttps://a.com,,pw\nhttps://b.com,bob,\nhttp://insecure.com,bob,pw\nftp://x.com,bob,pw\n\n';
    expect(parsePasswordCsv(csv)).toEqual({ rows: [{ origin: 'https://a.com', username: '', password: 'pw' }], skipped: 3 });
  });

  it('rejects files without a usable header', () => {
    expect(parsePasswordCsv('')).toBeNull();
    expect(parsePasswordCsv('name,username\nx,y\n')).toBeNull();
    expect(parsePasswordCsv('https://a.com,ann,pw\n')).toBeNull();
  });
});

describe('writing a password CSV', () => {
  it('uses the Chrome layout', () => {
    expect(toPasswordCsv([{ origin: 'https://example.com', username: 'ann', password: 'pw' }])).toBe('name,url,username,password,note\r\nexample.com,https://example.com,ann,pw,\r\n');
  });

  it('round-trips awkward values exactly, including ones that start like formulas', () => {
    const rows = [
      { origin: 'https://a.com', username: 'ann', password: '=cmd|\' /C calc\'!A0' },
      { origin: 'https://b.com:8443', username: '', password: '+1,"quoted"\nand a newline' },
      { origin: 'http://localhost:3000', username: '@bob', password: '-x ' },
    ];
    expect(parsePasswordCsv(toPasswordCsv(rows))).toEqual({ rows, skipped: 0 });
  });
});
