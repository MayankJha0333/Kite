// The OS-backed pieces of the password vault: the key (Electron's safeStorage, which
// keeps it in the macOS Keychain / Windows DPAPI / Linux secret service) and Touch ID.

import { safeStorage, systemPreferences } from 'electron';
import type { Cipher } from './vault';
import type { PasswordErrorCode } from '../../shared/passwords';

export const keychainCipher: Cipher = {
  async available() {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
    // Without a real secret service Linux falls back to a fixed key, which protects nothing.
    return !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text');
  },
  encrypt: (plain) => safeStorage.encryptStringAsync(plain),
  decrypt: (buf) => safeStorage.decryptStringAsync(buf).then((r) => r.result),
};

/** Asks for Touch ID (macOS only). Other systems have no prompt to show, so they report that. */
export async function authenticate(reason: string): Promise<'ok' | Extract<PasswordErrorCode, 'auth_cancelled' | 'auth_unavailable'>> {
  if (process.platform !== 'darwin' || !systemPreferences.canPromptTouchID()) return 'auth_unavailable';
  try {
    await systemPreferences.promptTouchID(reason);
    return 'ok';
  } catch {
    return 'auth_cancelled';
  }
}
