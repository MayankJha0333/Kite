import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { extensionIdOf, verifyCrx, type StoreCheck } from '../../src/main/crx';
import { unpack, unzip, type Limits } from '../../src/main/unpackWorker';
import { makeCrx, signer } from '../fixtures/makeCrx';

const publisher = signer('rsa');
const store = signer('ec');
const storeHash = createHash('sha256').update(store.publicKey).digest('hex');
const id = extensionIdOf(publisher.publicKey);
const text = strToU8('hello '.repeat(5000));
const zip = zipSync({ 'manifest.json': strToU8('{"name":"X"}'), 'js/app.js': text, 'raw.bin': [text, { level: 0 }], 'empty.txt': new Uint8Array(), 'folder/': new Uint8Array() });

let root = '';
let dir = '';
let file = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kite-pkg-'));
  dir = join(root, 'out');
  file = join(root, 'a.crx');
  mkdirSync(dir);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const withFile = async <T>(data: Uint8Array, use: (f: Awaited<ReturnType<typeof open>>) => Promise<T>) => {
  writeFileSync(file, data);
  const f = await open(file);
  try {
    return await use(f);
  } finally {
    await f.close();
  }
};
const verify = (data: Uint8Array, check?: StoreCheck) => withFile(data, (f) => verifyCrx(f, check, storeHash));
const unpacked = (data: Uint8Array, check?: StoreCheck) => {
  writeFileSync(file, data);
  return unpack({ file, dir, store: check });
};

describe('checking a package’s signatures', () => {
  const good = makeCrx(zip, [publisher, store]);

  it('works out the id as Chrome does', () => {
    // SHA-256 of "abc" starts ba7816bf 8f01cfea 414140de 5dae2223.
    expect(extensionIdOf(strToU8('abc'))).toBe('lkhibglpipabmpokebebeanofnkocccd');
  });

  it('accepts a package signed by its publisher and the store, and says where the zip starts', async () => {
    const r = await verify(good, { id, sha256: createHash('sha256').update(good).digest('hex') });
    expect(Buffer.from(r.publicKey)).toEqual(Buffer.from(publisher.publicKey));
    expect(good.subarray(r.zipStart)).toEqual(Buffer.from(zip));
  });

  it('accepts a publisher’s own .crx that did not come from the store', async () => {
    await expect(verify(makeCrx(zip, [publisher]))).resolves.toMatchObject({ zipStart: expect.any(Number) });
  });

  it('refuses a package changed anywhere after it was signed', async () => {
    const start = good.length - zip.length;
    for (const at of [start, start + Math.floor(zip.length / 2), good.length - 1]) {
      const changed = Buffer.from(good);
      changed[at] ^= 1;
      await expect(verify(changed, { id }), `byte ${at}`).rejects.toThrow(/changed after it was signed/);
    }
    await expect(verify(Buffer.concat([good, Buffer.from('x')]), { id })).rejects.toThrow(/changed after it was signed/);
    await expect(verify(good.subarray(0, -1), { id })).rejects.toThrow(/changed after it was signed/);
  });

  it('refuses a package when only one of its signatures is wrong', async () => {
    const other = makeCrx(zipSync({ 'manifest.json': strToU8('{}') }), [publisher, store]);
    const mixed = Buffer.concat([other.subarray(0, other.length - zipSync({ 'manifest.json': strToU8('{}') }).length), zip]);
    await expect(verify(mixed, { id })).rejects.toThrow(/changed after it was signed/);
  });

  it('refuses a store package without the store’s signature, or for another extension', async () => {
    await expect(verify(makeCrx(zip, [publisher]), { id })).rejects.toThrow(/isn’t signed by the Chrome Web Store/);
    await expect(verify(good, { id: 'a'.repeat(32) })).rejects.toThrow(/different extension/);
  });

  it('refuses an id that none of the signing keys owns', async () => {
    await expect(verify(makeCrx(zip, [store], publisher.publicKey), { id })).rejects.toThrow(/isn’t signed by its publisher/);
  });

  it('refuses a download that isn’t the file the store described', async () => {
    await expect(verify(good, { id, sha256: '0'.repeat(64) })).rejects.toThrow(/checksum/);
  });

  it('refuses files that are not a package, the old format, and broken headers', async () => {
    await expect(verify(strToU8('<html>not it</html>'))).rejects.toThrow(/isn’t a Chrome extension/);
    await expect(verify(new Uint8Array(3))).rejects.toThrow(/isn’t a Chrome extension/);
    const old = Buffer.from(good);
    old.writeUInt32LE(2, 4);
    await expect(verify(old)).rejects.toThrow(/old format/);
    for (const size of [0xffffffff, good.length]) {
      const broken = Buffer.from(good);
      broken.writeUInt32LE(size, 8);
      await expect(verify(broken)).rejects.toThrow(/damaged/);
    }
  });
});

describe('unpacking a package', () => {
  it('writes every file exactly, from a signed package and from a plain zip', async () => {
    for (const data of [makeCrx(zip, [publisher]), zip]) {
      const r = await unpacked(data);
      expect(r).not.toHaveProperty('error');
      expect(readFileSync(join(dir, 'js/app.js'))).toEqual(Buffer.from(text));
      expect(readFileSync(join(dir, 'raw.bin'))).toEqual(Buffer.from(text));
      expect(readFileSync(join(dir, 'empty.txt'))).toHaveLength(0);
    }
  });

  it('never takes an unsigned zip, or one the real store key didn’t sign, as a store package', async () => {
    expect(await unpacked(zip, { id })).toMatchObject({ error: expect.stringContaining('isn’t a Chrome extension') });
    expect(await unpacked(makeCrx(zip, [publisher, store]), { id })).toMatchObject({ error: expect.stringContaining('isn’t signed by the Chrome Web Store') });
    expect(readdirSync(dir)).toEqual([]);
  });

  it('writes nothing outside the folder', async () => {
    await unpacked(zipSync({ 'ok.txt': text, '../out.txt': text, '/abs.txt': text, 'a/../../up.txt': text, '..\\back.txt': text, '_metadata/x.json': text }));
    expect(readdirSync(dir)).toEqual(['ok.txt']);
    expect(readdirSync(root).sort()).toEqual(['a.crx', 'out']);
    expect(existsSync('/abs.txt')).toBe(false);
  });

  it('refuses a file that isn’t what the archive says it is', async () => {
    const entry = Buffer.from(zip).indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    for (const [what, offset] of [['checksum', 16], ['size', 24]] as const) {
      const lie = Buffer.from(zip);
      lie[entry + offset] ^= 1;
      expect(await unpacked(lie), what).toMatchObject({ error: 'This extension file is damaged.', detail: expect.stringMatching(/larger than it says|wrong size or checksum/) });
    }
    expect(await unpacked(zip.subarray(0, zip.length - 30))).toMatchObject({ error: 'This extension file is damaged.' });
  });

  it('stops before writing anything when the package is past a limit', async () => {
    const limits: Limits = { bytes: 1e9, files: 100, manifest: 1e6 };
    const tryWith = (l: Partial<Limits>) => withFile(zip, (f) => unzip(f, 0, dir, { ...limits, ...l }));
    await expect(tryWith({ bytes: 1000 })).rejects.toThrow(/too large when unpacked/);
    await expect(tryWith({ files: 2 })).rejects.toThrow(/too many files/);
    await expect(tryWith({ manifest: 5 })).rejects.toThrow(/manifest\.json is too large/);
    expect(readdirSync(dir)).toEqual([]);
    await tryWith({});
    expect(existsSync(join(dir, 'manifest.json'))).toBe(true);
  });
});
