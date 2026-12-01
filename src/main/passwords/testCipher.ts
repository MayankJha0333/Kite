// Tests only (KITE_TEST): a vault key that lives in this process, so a test run never touches
// the real Keychain. The key is new on every run, so nothing a test saves can be read later.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Cipher } from './vault';

export function createTestCipher(): Cipher {
  const key = randomBytes(32);
  return {
    available: async () => true,
    async encrypt(plain) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]);
    },
    async decrypt(buf) {
      const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
      d.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
    },
  };
}
