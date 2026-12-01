import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Storage } from '../../src/main/storage';
import { UNLOCK_IDLE_MS, Vault, type Cipher } from '../../src/main/passwords/vault';

/** Reversible and clearly not plaintext. */
const fakeCipher = (available = true): Cipher => ({
  available: async () => available,
  encrypt: async (plain) => Buffer.from(Buffer.from(plain, 'utf8').reverse().map((b) => b ^ 0x5a)),
  decrypt: async (buf) => {
    if (buf.length === 0 || buf[0] === 0xff) throw new Error('bad key');
    return Buffer.from(Buffer.from(buf).map((b) => b ^ 0x5a)).reverse().toString('utf8');
  },
});

let dir: string;
let clock: number;
let n: number;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kite-vault-'));
  clock = 1_000;
  n = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const make = async (cipher = fakeCipher()) => {
  const vault = new Vault({ storage: new Storage(dir, 'passwords.json'), cipher, now: () => clock, newId: () => `id${++n}` });
  await vault.open();
  return vault;
};
const file = () => join(dir, 'passwords.json');

describe('saving and finding logins', () => {
  it('adds, updates and recognises an unchanged login', async () => {
    const v = await make();
    expect(await v.save('https://a.com', 'ann', 'pw1')).toEqual({ ok: true, value: 'added' });
    expect(await v.save('https://a.com', 'ann', 'pw1')).toEqual({ ok: true, value: 'unchanged' });
    clock = 2_000;
    expect(await v.save('https://a.com', 'ann', 'pw2')).toEqual({ ok: true, value: 'updated' });
    expect(v.accountsFor('https://a.com')).toHaveLength(1);
    expect(v.entry('id1')).toMatchObject({ password: 'pw2', createdAt: 1_000, updatedAt: 2_000 });
  });

  it('only matches the exact origin, most recently used first', async () => {
    const v = await make();
    await v.save('https://a.com', 'old', 'p');
    await v.save('https://a.com', 'new', 'p');
    await v.save('https://sub.a.com', 'other', 'p');
    await v.save('https://a.com:8443', 'port', 'p');
    clock = 5_000;
    await v.markUsed('id1');
    expect(v.accountsFor('https://a.com').map((a) => a.username)).toEqual(['old', 'new']);
    expect(v.accountsFor('https://b.com')).toEqual([]);
  });

  it('never exposes a password in accounts or lists', async () => {
    const v = await make();
    await v.save('https://a.com', 'ann', 'hunter2');
    expect(JSON.stringify([v.accountsFor('https://a.com'), v.list()])).not.toContain('hunter2');
  });

  it('searches by site or username', async () => {
    const v = await make();
    await v.save('https://github.com', 'ann', 'p');
    await v.save('https://example.com', 'bob', 'p');
    expect(v.list('GIT').map((a) => a.origin)).toEqual(['https://github.com']);
    expect(v.list('bob').map((a) => a.origin)).toEqual(['https://example.com']);
    expect(v.list()).toHaveLength(2);
  });

  it('refuses sites it may not save and empty passwords', async () => {
    const v = await make();
    expect(await v.save('http://example.com', 'a', 'p')).toEqual({ ok: false, code: 'origin_mismatch' });
    expect(await v.save('https://a.com/path', 'a', 'p')).toEqual({ ok: false, code: 'origin_mismatch' });
    expect(await v.save('https://a.com', 'a', '')).toEqual({ ok: false, code: 'invalid' });
  });

  it('remembers sites to never save', async () => {
    const v = await make();
    await v.neverSaveFor('https://a.com');
    expect(v.isNeverSave('https://a.com')).toBe(true);
    expect(v.isNeverSave('https://b.com')).toBe(false);
    const again = await make();
    expect(again.isNeverSave('https://a.com')).toBe(true);
  });

  it('keeps everything across a restart', async () => {
    const v = await make();
    await v.save('https://a.com', 'ann', 'pw');
    const again = await make();
    expect(again.state()).toBe('locked');
    expect(again.entry('id1')?.password).toBe('pw');
  });
});

describe('editing and removing', () => {
  it('lists never-save sites and can undo one', async () => {
    const v = await make();
    await v.neverSaveFor('https://b.com');
    await v.neverSaveFor('https://a.com');
    expect(v.neverSaveSites()).toEqual(['https://a.com', 'https://b.com']);
    expect(await v.allowSaving('https://a.com')).toEqual({ ok: true, value: undefined });
    expect(v.isNeverSave('https://a.com')).toBe(false);
    expect(await v.allowSaving('https://a.com')).toEqual({ ok: false, code: 'not_found' });
  });

  it('tells listeners after a change is saved, not after a refused one', async () => {
    const v = await make();
    let changes = 0;
    v.onChange(() => changes++);
    await v.save('https://a.com', 'ann', 'pw');
    await v.save('http://a.com', 'ann', 'pw');
    await v.remove('nope');
    expect(changes).toBe(1);
  });

  it('updates the username and password', async () => {
    const v = await make();
    await v.save('https://a.com', 'ann', 'pw');
    expect(await v.update('id1', { username: 'anna', password: 'new' })).toEqual({ ok: true, value: undefined });
    expect(v.entry('id1')).toMatchObject({ username: 'anna', password: 'new' });
  });

  it('rejects an empty password and a username that clashes on the same site', async () => {
    const v = await make();
    await v.save('https://a.com', 'ann', 'p');
    await v.save('https://a.com', 'bob', 'p');
    await v.save('https://b.com', 'ann', 'p');
    expect(await v.update('id1', { password: '' })).toEqual({ ok: false, code: 'invalid' });
    expect(await v.update('id1', { username: 'bob' })).toEqual({ ok: false, code: 'invalid' });
    expect(await v.update('id1', { username: 'ann' })).toEqual({ ok: true, value: undefined });
    expect(await v.update('id3', { username: 'bob' })).toEqual({ ok: true, value: undefined });
    expect(await v.update('nope', { username: 'x' })).toEqual({ ok: false, code: 'not_found' });
  });

  it('removes a login', async () => {
    const v = await make();
    await v.save('https://a.com', 'ann', 'p');
    expect(await v.remove('id1')).toEqual({ ok: true, value: undefined });
    expect(v.list()).toEqual([]);
    expect(await v.remove('id1')).toEqual({ ok: false, code: 'not_found' });
  });
});

describe('importing', () => {
  it('adds new logins, updates changed ones and skips the rest', async () => {
    const v = await make();
    await v.save('https://a.com', 'ann', 'old');
    await v.save('https://b.com', 'bob', 'same');
    const res = await v.importRows([
      { origin: 'https://a.com', username: 'ann', password: 'new' },
      { origin: 'https://b.com', username: 'bob', password: 'same' },
      { origin: 'https://c.com', username: 'cy', password: 'p' },
      { origin: 'http://insecure.com', username: 'x', password: 'p' },
    ]);
    expect(res).toEqual({ ok: true, value: { added: 1, updated: 1, skipped: 2 } });
  });
});

describe('what is on disk', () => {
  it('holds neither the password nor the username in clear', async () => {
    const v = await make();
    await v.save('https://a.com', 'secret-user-name', 'secret-pass-word');
    const raw = readFileSync(file(), 'utf8');
    expect(raw).not.toContain('secret-pass-word');
    expect(raw).not.toContain('secret-user-name');
    expect(raw).not.toContain('a.com');
    expect(JSON.parse(raw)).toHaveProperty('format', 1);
  });

  it('never writes a file when the system cannot encrypt', async () => {
    const v = await make(fakeCipher(false));
    expect(v.state()).toBe('unavailable');
    expect(await v.save('https://a.com', 'ann', 'pw')).toEqual({ ok: false, code: 'unavailable' });
    expect(await v.importRows([{ origin: 'https://a.com', username: 'a', password: 'p' }])).toEqual({ ok: false, code: 'unavailable' });
    expect(existsSync(file())).toBe(false);
    expect(existsSync(`${file()}.tmp`)).toBe(false);
  });

  it('leaves a file it cannot decrypt exactly as it was', async () => {
    const good = await make();
    await good.save('https://a.com', 'ann', 'pw');
    const garbled = JSON.stringify({ format: 1, data: Buffer.from([0xff, 1, 2, 3]).toString('base64') });
    writeFileSync(file(), garbled);
    rmSync(`${file()}.bak`, { force: true });
    const v = await make();
    expect(v.state()).toBe('unavailable');
    expect(await v.save('https://b.com', 'bob', 'p')).toEqual({ ok: false, code: 'unavailable' });
    expect(readFileSync(file(), 'utf8')).toBe(garbled);
  });

  it('leaves a file written by a newer format alone', async () => {
    const newer = JSON.stringify({ format: 2, data: 'x' });
    writeFileSync(file(), newer);
    const v = await make();
    expect(v.state()).toBe('unavailable');
    await v.save('https://b.com', 'bob', 'p');
    expect(readFileSync(file(), 'utf8')).toBe(newer);
  });

  it('leaves a corrupt file alone instead of starting over on top of it', async () => {
    writeFileSync(file(), '{ not json');
    const v = await make();
    expect(v.state()).toBe('unavailable');
    expect(await v.save('https://b.com', 'bob', 'p')).toEqual({ ok: false, code: 'unavailable' });
    expect(readFileSync(file(), 'utf8')).toBe('{ not json');
  });
});

describe('locking', () => {
  it('tells listeners the vault is ready once it has been read', async () => {
    const vault = new Vault({ storage: new Storage(dir, 'passwords.json'), cipher: fakeCipher(), now: () => clock });
    const seen: string[] = [];
    vault.onState((s) => seen.push(s));
    expect(vault.state()).toBe('unavailable');
    await vault.open();
    expect(seen).toEqual(['locked']);
  });

  it('starts locked, unlocks, and locks again after five idle minutes', async () => {
    const v = await make();
    const seen: string[] = [];
    v.onState((s) => seen.push(s));
    expect(v.state()).toBe('locked');
    expect(v.touch()).toBe(false);
    v.unlock();
    expect(v.state()).toBe('unlocked');
    clock += UNLOCK_IDLE_MS - 1;
    expect(v.touch()).toBe(true); // use pushes the deadline out
    clock += UNLOCK_IDLE_MS - 1;
    expect(v.state()).toBe('unlocked');
    clock += 1;
    expect(v.state()).toBe('locked');
    expect(v.touch()).toBe(false);
    expect(seen).toEqual(['unlocked', 'locked']);
  });

  it('locks on demand', async () => {
    const v = await make();
    v.unlock();
    v.lock();
    expect(v.state()).toBe('locked');
  });

  it('does not gate saving or filling', async () => {
    const v = await make();
    expect(v.state()).toBe('locked');
    expect(await v.save('https://a.com', 'ann', 'pw')).toEqual({ ok: true, value: 'added' });
    expect(v.accountsFor('https://a.com')).toHaveLength(1);
    expect(v.entry('id1')?.password).toBe('pw');
  });

  it('stays unavailable when unlocking', async () => {
    const v = await make(fakeCipher(false));
    v.unlock();
    expect(v.state()).toBe('unavailable');
  });
});
