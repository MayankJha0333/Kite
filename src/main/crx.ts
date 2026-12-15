// Checks a Chrome extension package (.crx, version 3) the way Chromium does
// (components/crx_file/crx_verifier.cc): every signature in its header must match the package, and
// one of the keys must be the one its id comes from. A package from the Chrome Web Store must also
// carry the store's own signature.
//
// The key is also written into manifest.json as "key", so Kite (Electron) gives the extension the
// same id as Chrome, which some extensions rely on (sign-in pages, links between an extension and
// its website).

import { createHash, createPublicKey, createVerify } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';

/** A reason to refuse a package, worded for the user. */
export class PackageError extends Error {}

const DAMAGED = 'This extension file is damaged.';
const MAX_HEADER = 16 * 1024 * 1024;
/** SHA-256 of the Chrome Web Store's signing key (kPublisherKeyHash in Chromium). */
const STORE_KEY_HASH = '61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf';
/** What every signature covers first, before the signed header and the zip. */
const SIGNATURE_CONTEXT = Buffer.from('CRX3 SignedData\0');

/** What a package downloaded from the Chrome Web Store has to match. */
export interface StoreCheck {
  id: string;
  /** SHA-256 of the whole file, when the store gave one. */
  sha256?: string;
}

const idOf = (bytes: Uint8Array) => {
  let id = '';
  for (const byte of bytes) id += String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15));
  return id;
};
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest();

/** Chrome's id for a public key: the first 16 bytes of its SHA-256, each half-byte as a–p. */
export const extensionIdOf = (publicKey: Uint8Array): string => idOf(sha256(publicKey).subarray(0, 16));

/** Reads protobuf fields (only what a CRX header needs: varints and length-delimited bytes). */
function* fields(buf: Uint8Array): Generator<{ field: number; bytes?: Uint8Array }> {
  let i = 0;
  const varint = () => {
    let value = 0;
    let shift = 0;
    for (;;) {
      if (i >= buf.length) throw new Error('truncated');
      const b = buf[i++]!;
      value += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return value;
      shift += 7;
      if (shift > 49) throw new Error('varint too long');
    }
  };
  while (i < buf.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (wire === 0) varint();
    else if (wire === 2) {
      const len = varint();
      if (i + len > buf.length) throw new Error('truncated');
      yield { field, bytes: buf.subarray(i, i + len) };
      i += len;
      continue;
    } else if (wire === 1) i += 8;
    else if (wire === 5) i += 4;
    else throw new Error('unknown wire type');
    yield { field };
  }
}

interface Proof {
  type: 'rsa' | 'ec';
  key: Uint8Array;
  signature: Uint8Array;
}

function readHeader(header: Uint8Array): { proofs: Proof[]; signed: Uint8Array; id: string } {
  const proofs: Proof[] = [];
  let signed = new Uint8Array();
  for (const { field, bytes } of fields(header)) {
    if (!bytes) continue;
    if (field === 10000) signed = new Uint8Array(bytes);
    if (field !== 2 && field !== 3) continue;
    const proof: Proof = { type: field === 2 ? 'rsa' : 'ec', key: new Uint8Array(), signature: new Uint8Array() };
    for (const f of fields(bytes)) {
      if (f.field === 1 && f.bytes) proof.key = f.bytes;
      if (f.field === 2 && f.bytes) proof.signature = f.bytes;
    }
    proofs.push(proof);
  }
  let id = '';
  for (const f of fields(signed)) if (f.field === 1 && f.bytes) id = idOf(f.bytes);
  return { proofs, signed, id };
}

/** Checks the package and returns where its zip starts and the public key its id comes from. */
export async function verifyCrx(file: FileHandle, store?: StoreCheck, storeKeyHash = STORE_KEY_HASH): Promise<{ zipStart: number; publicKey: Uint8Array }> {
  const prefix = Buffer.alloc(12);
  const { bytesRead } = await file.read(prefix, 0, 12, 0);
  if (bytesRead < 12 || prefix.toString('latin1', 0, 4) !== 'Cr24') throw new PackageError('This file isn’t a Chrome extension (.crx or .zip).');
  if (prefix.readUInt32LE(4) !== 3) throw new PackageError('This extension file uses an old format that Chrome no longer accepts.');
  const size = prefix.readUInt32LE(8);
  if (size > MAX_HEADER) throw new PackageError(DAMAGED);
  const header = Buffer.alloc(size);
  if ((await file.read(header, 0, size, 12)).bytesRead !== size) throw new PackageError(DAMAGED);

  const { proofs, signed, id } = readHeader(header);
  const publicKey = proofs.find((p) => extensionIdOf(p.key) === id)?.key;
  if (!publicKey) throw new PackageError('This extension isn’t signed by its publisher, so it wasn’t added.');
  if (store && id !== store.id) throw new PackageError('The Chrome Web Store sent a different extension than the one you asked for, so it wasn’t added.');
  if (store && !proofs.some((p) => sha256(p.key).toString('hex') === storeKeyHash)) throw new PackageError('This extension isn’t signed by the Chrome Web Store, so it wasn’t added.');

  const signedSize = Buffer.alloc(4);
  signedSize.writeUInt32LE(signed.length);
  const checks = proofs.map((p) => {
    const key = createPublicKey({ key: Buffer.from(p.key), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== p.type) throw new PackageError(DAMAGED);
    return { key, signature: p.signature, verifier: createVerify('sha256').update(SIGNATURE_CONTEXT).update(signedSize).update(signed) };
  });
  const whole = createHash('sha256').update(prefix).update(header);
  const zipStart = 12 + size;
  for await (const chunk of file.createReadStream({ start: zipStart, autoClose: false, highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>) {
    whole.update(chunk);
    for (const c of checks) c.verifier.update(chunk);
  }
  if (!checks.every((c) => c.verifier.verify(c.key, c.signature))) throw new PackageError('This extension was changed after it was signed, so it wasn’t added.');
  if (store?.sha256 && whole.digest('hex') !== store.sha256) throw new PackageError('The download doesn’t match the store’s checksum.');
  return { zipStart, publicKey };
}
