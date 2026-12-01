// The password vault's side of Kite's messages: what the Passwords page may ask for,
// and which of those need Touch ID. The only message that returns a password is
// `passwords:reveal`; everything else gives accounts (never passwords) or a result code.

import { readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { IpcMainInvokeEvent, MessageBoxOptions, OpenDialogOptions, SaveDialogOptions } from 'electron';
import { parsePasswordCsv, toPasswordCsv, type ImportSummary, type PasswordAccount, type PasswordErrorCode, type PasswordResult, type VaultState } from '../../shared/passwords';
import type { Vault } from './vault';

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const CLIPBOARD_CLEAR_MS = 60 * 1000;
const MAX_ID = 100;
const MAX_QUERY = 200;
const MAX_ORIGIN = 2048;
const MAX_USERNAME = 1000;
const MAX_PASSWORD = 10000;

type Auth = 'ok' | Extract<PasswordErrorCode, 'auth_cancelled' | 'auth_unavailable'>;

export interface PasswordsDeps {
  vault: Vault;
  authenticate(reason: string): Promise<Auth>;
  clipboard: { writeText(text: string): void | Promise<void>; readText(): string | Promise<string>; clear(): void | Promise<void> };
  dialog: {
    showOpenDialog(o: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
    showSaveDialog(o: SaveDialogOptions): Promise<{ canceled: boolean; filePath?: string }>;
    showMessageBox(o: MessageBoxOptions): Promise<{ response: number }>;
  };
  /** main.ts's `handle`, which only answers Kite's own UI. */
  handle(channel: string, fn: (e: IpcMainInvokeEvent, ...a: never[]) => unknown): void;
  send(channel: string, payload: unknown): void;
  userDataDir: string;
  downloadsDir: string;
  /** For unexpected problems. Never pass it anything from a password or a thrown message. */
  log(msg: string): void;
}

const bad = { ok: false, code: 'invalid' } as const;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

export function setupPasswords(d: PasswordsDeps): { clearCopiedPassword(): Promise<void> | null } {
  const { vault } = d;
  let clipboardTimer: ReturnType<typeof setTimeout> | null = null;
  let copied: string | null = null;
  // Only wipe what we put there: if the user copied something else since, leave it.
  const clearCopied = async () => {
    const password = copied;
    copied = null;
    if (clipboardTimer) clearTimeout(clipboardTimer);
    clipboardTimer = null;
    if (password !== null && (await d.clipboard.readText()) === password) await d.clipboard.clear();
  };

  vault.onState((s) => d.send('passwords-vault-state', s));
  vault.onChange(() => d.send('passwords-changed', null));

  // Every request returns a code instead of throwing, and a failure logs only which request it was.
  const route = <A extends unknown[], T>(channel: string, fn: (...a: A) => Promise<PasswordResult<T>> | PasswordResult<T>) =>
    d.handle(channel, async (_e, ...a: never[]) => {
      try {
        return await fn(...(a as unknown as A));
      } catch {
        d.log(`passwords: ${channel} failed`);
        return { ok: false, code: 'unavailable' } satisfies PasswordResult;
      }
    });

  /** A request from the Passwords page: needs the page unlocked, and keeps it unlocked. */
  const locked = (): PasswordResult<never> | null => (vault.state() === 'unavailable' ? { ok: false, code: 'unavailable' } : vault.touch() ? null : { ok: false, code: 'locked' });

  d.handle('passwords:state', (): VaultState => vault.state());

  route('passwords:unlock', async (): Promise<PasswordResult> => {
    if (vault.state() === 'unavailable') return { ok: false, code: 'unavailable' };
    const auth = await d.authenticate('unlock your saved passwords');
    if (auth !== 'ok') return { ok: false, code: auth };
    vault.unlock();
    return { ok: true, value: undefined };
  });

  route('passwords:list', (query?: unknown): PasswordResult<PasswordAccount[]> => {
    if (query !== undefined && !text(query, MAX_QUERY)) return bad;
    return locked() ?? { ok: true, value: vault.list(query) };
  });

  route('passwords:update', (id: unknown, patch: unknown): Promise<PasswordResult> | PasswordResult => {
    if (!text(id, MAX_ID) || typeof patch !== 'object' || patch === null || Array.isArray(patch)) return bad;
    const { username, password, ...rest } = patch as Record<string, unknown>;
    if (Object.keys(rest).length || (username === undefined && password === undefined)) return bad;
    if (username !== undefined && !text(username, MAX_USERNAME)) return bad;
    if (password !== undefined && (!text(password, MAX_PASSWORD) || !password)) return bad;
    return locked() ?? vault.update(id, { username, password });
  });

  route('passwords:delete', (id: unknown): Promise<PasswordResult> | PasswordResult => {
    if (!text(id, MAX_ID)) return bad;
    return locked() ?? vault.remove(id);
  });

  route('passwords:never-list', (): PasswordResult<string[]> => locked() ?? { ok: true, value: vault.neverSaveSites() });

  route('passwords:never-remove', (origin: unknown): Promise<PasswordResult> | PasswordResult => {
    if (!text(origin, MAX_ORIGIN)) return bad;
    return locked() ?? vault.allowSaving(origin);
  });

  route('passwords:reveal', async (id: unknown): Promise<PasswordResult<string>> => {
    if (!text(id, MAX_ID)) return bad;
    const blocked = locked();
    if (blocked) return blocked;
    if (!vault.entry(id)) return { ok: false, code: 'not_found' };
    const auth = await d.authenticate('show a saved password');
    if (auth !== 'ok') return { ok: false, code: auth };
    const entry = vault.entry(id);
    return entry ? { ok: true, value: entry.password } : { ok: false, code: 'not_found' };
  });

  route('passwords:copy', async (id: unknown): Promise<PasswordResult> => {
    if (!text(id, MAX_ID)) return bad;
    const blocked = locked();
    if (blocked) return blocked;
    if (!vault.entry(id)) return { ok: false, code: 'not_found' };
    const auth = await d.authenticate('copy a saved password');
    if (auth !== 'ok') return { ok: false, code: auth };
    const password = vault.entry(id)?.password;
    if (!password) return { ok: false, code: 'not_found' };
    await d.clipboard.writeText(password);
    if (clipboardTimer) clearTimeout(clipboardTimer);
    copied = password;
    clipboardTimer = setTimeout(() => void clearCopied().catch(() => d.log('passwords: clearing the clipboard failed')), CLIPBOARD_CLEAR_MS);
    return { ok: true, value: undefined };
  });

  route('passwords:import', async (): Promise<PasswordResult<ImportSummary>> => {
    const blocked = locked();
    if (blocked) return blocked;
    const picked = await d.dialog.showOpenDialog({ title: 'Import passwords', properties: ['openFile'], filters: [{ name: 'CSV', extensions: ['csv'] }] });
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return { ok: false, code: 'cancelled' };
    if ((await stat(file)).size > MAX_IMPORT_BYTES) return { ok: false, code: 'bad_csv' };
    const parsed = parsePasswordCsv(await readFile(file, 'utf8'));
    if (!parsed) return { ok: false, code: 'bad_csv' };
    const res = await vault.importRows(parsed.rows);
    return res.ok ? { ok: true, value: { ...res.value, skipped: res.value.skipped + parsed.skipped } } : res;
  });

  route('passwords:export', async (): Promise<PasswordResult<{ count: number }>> => {
    if (vault.state() === 'unavailable') return { ok: false, code: 'unavailable' };
    const auth = await d.authenticate('export your saved passwords');
    if (auth !== 'ok') return { ok: false, code: auth };
    const warn = await d.dialog.showMessageBox({
      type: 'warning',
      message: 'Export passwords?',
      detail: 'The file will hold every password as plain text. Anyone who gets the file can read them, so delete it once you are done.',
      buttons: ['Cancel', 'Export'],
      defaultId: 0,
      cancelId: 0,
    });
    if (warn.response !== 1) return { ok: false, code: 'cancelled' };
    const picked = await d.dialog.showSaveDialog({ title: 'Export passwords', defaultPath: join(d.downloadsDir, 'Kite Passwords.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (picked.canceled || !picked.filePath) return { ok: false, code: 'cancelled' };
    const target = resolve(picked.filePath);
    const own = resolve(d.userDataDir);
    if (target === own || target.startsWith(own + sep)) return bad;
    const entries = vault.all();
    await writeFile(target, toPasswordCsv(entries), { encoding: 'utf8', mode: 0o600 });
    return { ok: true, value: { count: entries.length } };
  });

  return {
    /** Before quitting: clears a copied password still on the clipboard. Null when there is none. */
    clearCopiedPassword: () => (copied === null ? null : clearCopied()),
  };
}
