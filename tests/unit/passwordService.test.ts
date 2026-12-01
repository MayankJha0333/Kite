// The Passwords page's requests, with stand-ins for Electron's clipboard, dialogs and IPC.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Storage } from '../../src/main/storage';
import { Vault } from '../../src/main/passwords/vault';
import { setupPasswords } from '../../src/main/passwords';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kite-service-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function setup() {
  const vault = new Vault({ storage: new Storage(dir, 'passwords.json'), cipher: { available: async () => true, encrypt: async (p) => Buffer.from(p), decrypt: async (b) => b.toString() } });
  await vault.open();
  await vault.save('https://a.com', 'ann', 'hunter2');
  vault.unlock();
  let board = '';
  const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
  const service = setupPasswords({
    vault,
    authenticate: async () => 'ok',
    clipboard: { writeText: async (t) => void (board = t), readText: async () => board, clear: async () => void (board = '') },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 0 }) },
    handle: (ch, fn) => handlers.set(ch, fn as never),
    send: () => undefined,
    userDataDir: dir,
    downloadsDir: dir,
    log: () => undefined,
  });
  const copy = () => handlers.get('passwords:copy')!({}, vault.list()[0]!.id);
  return { service, copy, board: () => board, setBoard: (t: string) => void (board = t) };
}

describe('a copied password when Kite quits', () => {
  it('is cleared if it is still on the clipboard', async () => {
    const s = await setup();
    expect(s.service.clearCopiedPassword()).toBeNull();
    expect(await s.copy()).toEqual({ ok: true, value: undefined });
    expect(s.board()).toBe('hunter2');
    await s.service.clearCopiedPassword();
    expect(s.board()).toBe('');
    expect(s.service.clearCopiedPassword()).toBeNull();
  });

  it('is left alone if the user copied something else since', async () => {
    const s = await setup();
    await s.copy();
    s.setBoard('my notes');
    await s.service.clearCopiedPassword();
    expect(s.board()).toBe('my notes');
  });
});
