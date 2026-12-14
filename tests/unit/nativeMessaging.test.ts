import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findHost, frame, hostFolders, messageReader, validHostName } from '../../src/main/extensionApis/nativeMessaging';

describe('the wire format', () => {
  it('frames a message with its length in bytes, not characters', () => {
    const f = frame({ text: 'héllo ✓' });
    const body = JSON.stringify({ text: 'héllo ✓' });
    expect(f.readUInt32LE(0)).toBe(Buffer.byteLength(body, 'utf8'));
    expect(f.readUInt32LE(0)).toBeGreaterThan(body.length);
    expect(f.subarray(4).toString('utf8')).toBe(body);
  });

  it('reads messages that arrive in pieces, and several in one piece', () => {
    const got: unknown[] = [];
    const read = messageReader((m) => got.push(m), (why) => got.push(`error: ${why}`));
    const all = Buffer.concat([frame({ a: 1 }), frame('two ✓'), frame([3])]);
    const first = frame({ a: 1 }).length;
    for (let i = 0; i < first; i++) read(all.subarray(i, i + 1));
    read(all.subarray(first));
    expect(got).toEqual([{ a: 1 }, 'two ✓', [3]]);
  });

  it('stops at a message over 1 MB or one that is not JSON', () => {
    const errors: string[] = [];
    const big = Buffer.alloc(4);
    big.writeUInt32LE(1024 * 1024 + 1, 0);
    messageReader(() => undefined, (w) => errors.push(w))(big);
    const bad = Buffer.concat([Buffer.from([3, 0, 0, 0]), Buffer.from('{x}')]);
    messageReader(() => undefined, (w) => errors.push(w))(bad);
    expect(errors).toEqual(['Error when communicating with the native messaging host.', 'Error when communicating with the native messaging host.']);
  });
});

describe('finding a host', () => {
  it('accepts Chrome’s host names only', () => {
    expect(validHostName('com.1password.1password')).toBe(true);
    expect(validHostName('com.bitwarden.desktop')).toBe(true);
    expect(validHostName('Com.Upper')).toBe(false);
    expect(validHostName('../evil')).toBe(false);
    expect(validHostName('a..b')).toBe(false);
  });

  it('looks in Kite’s own folder first, then where Chrome, Brave and the others keep hosts', () => {
    const mac = hostFolders('darwin', '/Users/me', '/Users/me/Library/Application Support/Kite');
    expect(mac[0]).toBe('/Users/me/Library/Application Support/Kite/NativeMessagingHosts');
    expect(mac).toContain('/Users/me/Library/Application Support/Google/Chrome/NativeMessagingHosts');
    expect(mac).toContain('/Library/Google/Chrome/NativeMessagingHosts');
    expect(mac).toContain('/Users/me/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts');
    expect(hostFolders('linux', '/home/me', '/home/me/.config/Kite')).toContain('/home/me/.config/google-chrome/NativeMessagingHosts');
  });

  it('takes the first manifest that is for this host and complete', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kite-nm-'));
    const [a, b] = [join(root, 'a'), join(root, 'b')];
    mkdirSync(a);
    mkdirSync(b);
    writeFileSync(join(a, 'com.kite.test.json'), JSON.stringify({ name: 'com.other', type: 'stdio', path: '/bin/cat', allowed_origins: [] }));
    writeFileSync(join(b, 'com.kite.test.json'), JSON.stringify({ name: 'com.kite.test', description: 'x', type: 'stdio', path: '/bin/cat', allowed_origins: ['chrome-extension://abc/'] }));
    expect(await findHost('com.kite.test', [a, b], 'darwin')).toEqual({ name: 'com.kite.test', path: '/bin/cat', allowed_origins: ['chrome-extension://abc/'] });
    expect(await findHost('com.kite.none', [a, b], 'darwin')).toBeNull();
    expect(await findHost('../com.kite.test', [a, b], 'darwin')).toBeNull();
  });
});
