// The public key inside a Chrome Web Store package (.crx, version 3). Chrome derives an
// extension's id from it; writing it into manifest.json as "key" makes Kite (Electron) give the
// extension the same id as Chrome, which some extensions rely on (sign-in pages, links between
// an extension and its website).

import { createHash } from 'node:crypto';

/** Chrome's id for a public key: the first 16 bytes of its SHA-256, each half-byte as a–p. */
export function extensionIdOf(publicKey: Uint8Array): string {
  const hash = createHash('sha256').update(publicKey).digest();
  let id = '';
  for (const byte of hash.subarray(0, 16)) id += String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15));
  return id;
}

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

/** The package's public key whose id is `expectedId`, or null (not a CRX3, or no key for that id). */
export function crxPublicKey(crx: Uint8Array, expectedId: string): Uint8Array | null {
  try {
    if (crx.length < 12 || String.fromCharCode(...crx.subarray(0, 4)) !== 'Cr24') return null;
    const view = new DataView(crx.buffer, crx.byteOffset, crx.byteLength);
    if (view.getUint32(4, true) !== 3) return null;
    const size = view.getUint32(8, true);
    if (12 + size > crx.length) return null;
    const header = crx.subarray(12, 12 + size);
    for (const f of fields(header)) {
      // 2: RSA proofs, 3: ECDSA proofs; each holds the public key as field 1.
      if ((f.field !== 2 && f.field !== 3) || !f.bytes) continue;
      for (const k of fields(f.bytes)) if (k.field === 1 && k.bytes && extensionIdOf(k.bytes) === expectedId) return k.bytes;
    }
  } catch {
    /* not a readable header */
  }
  return null;
}
