// The password vault's key: Electron's safeStorage, which keeps it in the macOS
// Keychain, Windows DPAPI or the Linux secret service.

import { safeStorage } from 'electron';
import type { Cipher } from './vault';

export const keychainCipher: Cipher = {
  async available() {
    // Every Mac has a Keychain, and asking reads Kite's key: a build signed without an Apple Team ID
    // can't read the key a previous build made without the user's password, so a launch after each
    // update would ask for it. The first save or decrypt asks instead, and a refusal fails there.
    if (process.platform === 'darwin') return true;
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
    // Without a real secret service Linux falls back to a fixed key, which protects nothing.
    return !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text');
  },
  encrypt: (plain) => safeStorage.encryptStringAsync(plain),
  decrypt: (buf) => safeStorage.decryptStringAsync(buf).then((r) => r.result),
};
