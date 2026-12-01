// The saved-password store. Everything is kept encrypted on disk as one blob (see
// keychain.ts for the key); this class holds the decrypted copy while Kite runs.
//
// - If the OS can't encrypt, or an existing file can't be decrypted, the vault is
//   `unavailable`: it never writes, so a saved password is never lost or stored in clear.
// - "Locked" only guards the Passwords page (see `touch`). Filling a page never needs it.

import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Storage } from '../storage';
import { passwordOrigin, type ImportSummary, type PasswordAccount, type PasswordResult, type PasswordRow, type VaultState } from '../../shared/passwords';

export interface Cipher {
  available(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  decrypt(buf: Buffer): Promise<string>;
}

export interface VaultDeps {
  storage: Storage;
  cipher: Cipher;
  now?: () => number;
  newId?: () => string;
}

export interface PasswordEntry {
  id: string;
  origin: string;
  username: string;
  password: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number;
}

interface Data {
  entries: PasswordEntry[];
  neverSave: string[];
}

export type SaveOutcome = 'added' | 'updated' | 'unchanged';

/** How long the Passwords page stays unlocked after its last use. */
export const UNLOCK_IDLE_MS = 5 * 60 * 1000;

const FORMAT = 1;

const ok = <T>(value: T): PasswordResult<T> => ({ ok: true, value });
const fail = (code: Extract<PasswordResult, { ok: false }>['code']): { ok: false; code: typeof code } => ({ ok: false, code });

export class Vault {
  private data: Data = { entries: [], neverSave: [] };
  private available = false;
  private unlockedUntil = 0;
  private lastState: VaultState = 'unavailable';
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(s: VaultState) => void>();
  private changeListeners = new Set<() => void>();
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(private readonly deps: VaultDeps) {
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? randomUUID;
  }

  /** Loads the saved file. Never throws; a vault that can't be trusted just stays unavailable. */
  async open(): Promise<void> {
    this.available = await this.read().catch(() => false);
    this.changed();
  }

  private async read(): Promise<boolean> {
    const { storage, cipher } = this.deps;
    if (!(await cipher.available())) return false;
    const saved = storage.load() as { format?: unknown; data?: unknown } | null;
    if (saved === null) {
      // No readable file. If one exists anyway, leave it alone rather than start over on top of it.
      return !existsSync(storage.file) && !existsSync(storage.backup);
    }
    if (saved.format !== FORMAT || typeof saved.data !== 'string') return false;
    const parsed = JSON.parse(await cipher.decrypt(Buffer.from(saved.data, 'base64'))) as Partial<Data>;
    if (!Array.isArray(parsed.entries)) return false;
    this.data = { entries: parsed.entries, neverSave: Array.isArray(parsed.neverSave) ? parsed.neverSave : [] };
    return true;
  }

  // ---- Lock ----

  state(): VaultState {
    if (!this.available) return 'unavailable';
    return this.now() < this.unlockedUntil ? 'unlocked' : 'locked';
  }

  onState(cb: (s: VaultState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  unlock(): void {
    if (!this.available) return;
    this.unlockedUntil = this.now() + UNLOCK_IDLE_MS;
    this.changed();
  }

  lock(): void {
    this.unlockedUntil = 0;
    this.changed();
  }

  /** Called by every Passwords-page request: false when locked, otherwise pushes the idle deadline out. */
  touch(): boolean {
    if (this.state() !== 'unlocked') {
      this.changed();
      return false;
    }
    this.unlockedUntil = this.now() + UNLOCK_IDLE_MS;
    this.changed();
    return true;
  }

  private changed() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.state() === 'unlocked') {
      this.idleTimer = setTimeout(() => this.changed(), Math.max(0, this.unlockedUntil - this.now()) + 50);
      this.idleTimer.unref?.();
    }
    const s = this.state();
    if (s === this.lastState) return;
    this.lastState = s;
    for (const cb of this.listeners) cb(s);
  }

  // ---- Reads ----

  /** The logins saved for exactly this origin, most recently used first. */
  accountsFor(origin: string): PasswordAccount[] {
    return this.data.entries.filter((e) => e.origin === origin).sort((a, b) => b.lastUsedAt - a.lastUsedAt).map(account);
  }

  /** Every saved login whose site or username contains the query. */
  list(query = ''): PasswordAccount[] {
    const q = query.trim().toLowerCase();
    return this.data.entries
      .filter((e) => !q || hostOf(e.origin).includes(q) || e.username.toLowerCase().includes(q))
      .sort((a, b) => hostOf(a.origin).localeCompare(hostOf(b.origin)) || a.username.localeCompare(b.username))
      .map(account);
  }

  /** Main process only: the one read that includes the password. */
  entry(id: string): PasswordEntry | null {
    const e = this.data.entries.find((x) => x.id === id);
    return e ? { ...e } : null;
  }

  /** Main process only: everything, for export. */
  all(): PasswordEntry[] {
    return this.data.entries.map((e) => ({ ...e }));
  }

  /** Sites the user said never to offer saving on, alphabetically. */
  neverSaveSites(): string[] {
    return [...this.data.neverSave].sort((a, b) => hostOf(a).localeCompare(hostOf(b)));
  }

  isNeverSave(origin: string): boolean {
    return this.data.neverSave.includes(origin);
  }

  // ---- Writes ----

  save(origin: string, username: string, password: string): Promise<PasswordResult<SaveOutcome>> {
    return this.write((d) => {
      if (passwordOrigin(origin) !== origin) return fail('origin_mismatch');
      if (!password) return fail('invalid');
      return ok(this.upsert(d, { origin, username, password }));
    });
  }

  update(id: string, patch: { username?: string; password?: string }): Promise<PasswordResult> {
    return this.write((d) => {
      const e = d.entries.find((x) => x.id === id);
      if (!e) return fail('not_found');
      const username = patch.username ?? e.username;
      const password = patch.password ?? e.password;
      if (!password || d.entries.some((x) => x.id !== id && x.origin === e.origin && x.username === username)) return fail('invalid');
      if (username !== e.username || password !== e.password) {
        e.username = username;
        e.password = password;
        e.updatedAt = this.now();
      }
      return ok(undefined);
    });
  }

  remove(id: string): Promise<PasswordResult> {
    return this.write((d) => {
      const i = d.entries.findIndex((x) => x.id === id);
      if (i < 0) return fail('not_found');
      d.entries.splice(i, 1);
      return ok(undefined);
    });
  }

  markUsed(id: string): Promise<PasswordResult> {
    return this.write((d) => {
      const e = d.entries.find((x) => x.id === id);
      if (!e) return fail('not_found');
      e.lastUsedAt = this.now();
      return ok(undefined);
    });
  }

  neverSaveFor(origin: string): Promise<PasswordResult> {
    return this.write((d) => {
      if (passwordOrigin(origin) !== origin) return fail('origin_mismatch');
      if (!d.neverSave.includes(origin)) d.neverSave.push(origin);
      return ok(undefined);
    });
  }

  /** Undoes "never save" for a site. */
  allowSaving(origin: string): Promise<PasswordResult> {
    return this.write((d) => {
      const i = d.neverSave.indexOf(origin);
      if (i < 0) return fail('not_found');
      d.neverSave.splice(i, 1);
      return ok(undefined);
    });
  }

  /** Called after every saved change, so an open Passwords page can refresh. */
  onChange(cb: () => void): () => void {
    this.changeListeners.add(cb);
    return () => this.changeListeners.delete(cb);
  }

  /** Adds or updates every row with one save at the end; rows that change nothing or can't be used count as skipped. */
  importRows(rows: readonly PasswordRow[]): Promise<PasswordResult<ImportSummary>> {
    return this.write((d) => {
      const summary: ImportSummary = { added: 0, updated: 0, skipped: 0 };
      for (const r of rows) {
        if (passwordOrigin(r.origin) !== r.origin || !r.password) {
          summary.skipped++;
          continue;
        }
        const outcome = this.upsert(d, r);
        if (outcome === 'unchanged') summary.skipped++;
        else summary[outcome]++;
      }
      return ok(summary);
    });
  }

  private upsert(d: Data, r: PasswordRow): SaveOutcome {
    const t = this.now();
    const e = d.entries.find((x) => x.origin === r.origin && x.username === r.username);
    if (!e) {
      d.entries.push({ id: this.newId(), origin: r.origin, username: r.username, password: r.password, createdAt: t, updatedAt: t, lastUsedAt: t });
      return 'added';
    }
    if (e.password === r.password) return 'unchanged';
    e.password = r.password;
    e.updatedAt = t;
    return 'updated';
  }

  /**
   * Runs a change on a copy, saves it, and only then keeps it, so a failed save leaves
   * memory and disk agreeing. Changes run one at a time.
   */
  private write<T>(change: (d: Data) => PasswordResult<T>): Promise<PasswordResult<T>> {
    const run = async (): Promise<PasswordResult<T>> => {
      if (!this.available) return fail('unavailable');
      const draft: Data = { entries: this.data.entries.map((e) => ({ ...e })), neverSave: [...this.data.neverSave] };
      const res = change(draft);
      if (!res.ok) return res;
      try {
        const blob = await this.deps.cipher.encrypt(JSON.stringify(draft));
        await this.deps.storage.saveAsync(JSON.stringify({ format: FORMAT, data: blob.toString('base64') }));
      } catch {
        return fail('unavailable');
      }
      this.data = draft;
      for (const cb of this.changeListeners) cb();
      return res;
    };
    const next = this.queue.then(run, run) as Promise<PasswordResult<T>>;
    this.queue = next;
    return next;
  }
}

function hostOf(origin: string): string {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return origin.toLowerCase();
  }
}

function account(e: PasswordEntry): PasswordAccount {
  return { id: e.id, origin: e.origin, username: e.username, updatedAt: e.updatedAt, lastUsedAt: e.lastUsedAt };
}
