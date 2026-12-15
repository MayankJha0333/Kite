// Builds signed Chrome extension packages (.crx, version 3) for tests.
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

export interface Signer {
  type: 'rsa' | 'ec';
  privateKey: KeyObject;
  /** DER, as it sits in a package. */
  publicKey: Uint8Array;
}

export function signer(type: 'rsa' | 'ec' = 'rsa'): Signer {
  const pair = type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { type, privateKey: pair.privateKey, publicKey: new Uint8Array(pair.publicKey.export({ type: 'spki', format: 'der' })) };
}

const varint = (n: number) => {
  const out: number[] = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n & 127) | 128);
  return Buffer.from([...out, n]);
};
const field = (n: number, data: Uint8Array) => Buffer.concat([varint(n * 8 + 2), varint(data.length), data]);
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};

/** The first signer is the publisher: the extension's id comes from its key, unless `idFrom` says otherwise. */
export function makeCrx(zip: Uint8Array, signers: Signer[], idFrom = signers[0].publicKey): Buffer {
  const signed = field(1, createHash('sha256').update(idFrom).digest().subarray(0, 16));
  const body = Buffer.concat([Buffer.from('CRX3 SignedData\0'), u32(signed.length), signed, zip]);
  const proofs = signers.map((s) => field(s.type === 'rsa' ? 2 : 3, Buffer.concat([field(1, s.publicKey), field(2, sign('sha256', body, s.privateKey))])));
  const header = Buffer.concat([...proofs, field(10000, signed)]);
  return Buffer.concat([Buffer.from('Cr24'), u32(3), u32(header.length), header, zip]);
}
