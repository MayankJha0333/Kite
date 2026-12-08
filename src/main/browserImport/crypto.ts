// Chromium on macOS encrypts saved passwords and cookie values with a key made from one Keychain password.

import { createDecipheriv, pbkdf2Sync } from 'node:crypto';

export const deriveKey = (keychainPassword: string): Buffer => pbkdf2Sync(keychainPassword, 'saltysalt', 1003, 16, 'sha1');

/** Cookie databases from version 24 on put a SHA-256 of the host in front of every value. */
const HOST_HASH_BYTES = 32;

/** The text behind a "v10…" value, or null when it can't be read. Unprefixed values were never encrypted. */
export function decryptValue(value: Uint8Array, key: Buffer, o: { hostHash?: boolean } = {}): string | null {
  const buf = Buffer.from(value);
  if (buf.subarray(0, 3).toString('latin1') !== 'v10') return buf.toString('utf8');
  try {
    const d = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
    const plain = Buffer.concat([d.update(buf.subarray(3)), d.final()]);
    return (o.hostHash ? plain.subarray(HOST_HASH_BYTES) : plain).toString('utf8');
  } catch {
    return null;
  }
}
