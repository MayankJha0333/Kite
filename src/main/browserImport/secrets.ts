// Saved passwords and website logins (cookies). They are decrypted here and go straight into
// Kite's vault and cookie jar; they never reach the UI and are never logged.

import { execFile } from 'node:child_process';
import type { Session } from 'electron';
import type { BrowserInfo, ImportSecretsResult } from '../../shared/browserImport';
import type { ImportSummary, PasswordResult, PasswordRow } from '../../shared/passwords';
import { decryptValue, deriveKey } from './crypto';
import { cookiesFile, profileFolder } from './profiles';
import { withDatabase } from './sqlite';

type Failure = Extract<ImportSecretsResult, { error: string }>;

/** The browser's Keychain password, turned into its data key. macOS asks the person to allow it. */
async function readKey(b: BrowserInfo): Promise<Buffer | Failure> {
  if (process.env.KITE_TEST && process.env.KITE_IMPORT_KEY) return deriveKey(process.env.KITE_IMPORT_KEY);
  return new Promise((done) => {
    execFile('/usr/bin/security', ['find-generic-password', '-w', '-s', b.keychain.service, '-a', b.keychain.account], { timeout: 120_000 }, (err, stdout, stderr) => {
      if (!err) return done(deriveKey(stdout.replace(/\r?\n$/, '')));
      // "could not be found": the browser never stored a key. Anything else is the person (or a policy) saying no.
      done({ error: /could not be found/i.test(String(stderr)) ? 'unavailable' : 'keychain_denied' });
    });
  });
}

type Blob = Uint8Array;

function passwordRows(folder: string, key: Buffer): PasswordRow[] {
  const rows = withDatabase(folder + '/Login Data', (db) => db.prepare('SELECT origin_url, username_value, password_value FROM logins WHERE blacklisted_by_user = 0').all() as { origin_url: string; username_value: string; password_value: Blob }[]);
  const out: PasswordRow[] = [];
  for (const r of rows ?? []) {
    const password = decryptValue(r.password_value, key);
    try {
      if (password) out.push({ origin: new URL(r.origin_url).origin, username: r.username_value, password });
    } catch {
      // not an address
    }
  }
  return out;
}

interface CookieRow {
  host_key: string;
  name: string;
  value: string;
  encrypted_value: Blob;
  path: string;
  expires_utc: bigint;
  is_secure: bigint;
  is_httponly: bigint;
  samesite: bigint;
  has_expires: bigint;
}

const SAME_SITE = { 0: 'no_restriction', 1: 'lax', 2: 'strict' } as const;

function cookieRows(file: string): { rows: CookieRow[]; version: number } | null {
  return withDatabase(file, (db) => {
    const meta = db.prepare("SELECT value FROM meta WHERE key = 'version'").get() as { value: string } | undefined;
    const q = db.prepare('SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite, has_expires FROM cookies');
    q.setReadBigInts(true);
    return { rows: q.all() as unknown as CookieRow[], version: Number(meta?.value ?? 0) };
  });
}

async function setCookies(jar: Session, file: string, key: Buffer): Promise<{ set: number; failed: number }> {
  const data = cookieRows(file);
  const result = { set: 0, failed: 0 };
  const nowSeconds = Date.now() / 1000;
  const jobs: Electron.CookiesSetDetails[] = [];
  for (const r of data?.rows ?? []) {
    const value = r.encrypted_value.length ? decryptValue(r.encrypted_value, key, { hostHash: data!.version >= 24 }) : r.value;
    const expires = r.has_expires ? Number(r.expires_utc) / 1e6 - 11_644_473_600 : undefined;
    if (value === null) {
      result.failed++;
      continue;
    }
    if (expires !== undefined && expires < nowSeconds) continue;
    const secure = r.is_secure !== 0n;
    jobs.push({
      url: `${secure ? 'https' : 'http'}://${r.host_key.replace(/^\./, '')}${r.path}`,
      name: r.name,
      value,
      domain: r.host_key.startsWith('.') ? r.host_key : undefined,
      path: r.path,
      secure,
      httpOnly: r.is_httponly !== 0n,
      sameSite: SAME_SITE[Number(r.samesite) as keyof typeof SAME_SITE] ?? 'unspecified',
      expirationDate: expires,
    });
  }
  for (let i = 0; i < jobs.length; i += 50) {
    const results = await Promise.allSettled(jobs.slice(i, i + 50).map((j) => jar.cookies.set(j)));
    for (const r of results) r.status === 'fulfilled' ? result.set++ : result.failed++;
  }
  return result;
}

export interface SecretsTarget {
  root: string;
  browser: BrowserInfo;
  profileDir: string;
  want: { passwords: boolean; cookies: boolean };
  importRows: (rows: readonly PasswordRow[]) => Promise<PasswordResult<ImportSummary>>;
  jar: Session;
}

export async function importSecrets(t: SecretsTarget): Promise<ImportSecretsResult> {
  const key = await readKey(t.browser);
  if ('error' in key) return key;
  const folder = profileFolder(t.root, t.browser, t.profileDir);
  const out = { passwords: 0, cookies: 0, cookiesFailed: 0 };
  if (t.want.passwords) {
    const rows = passwordRows(folder, key);
    // A vault that can't take them leaves passwords at 0; logins below still come across.
    const res = rows.length ? await t.importRows(rows) : null;
    if (res?.ok) out.passwords = res.value.added + res.value.updated;
  }
  if (t.want.cookies) {
    const c = await setCookies(t.jar, cookiesFile(folder), key);
    out.cookies = c.set;
    out.cookiesFailed = c.failed;
  }
  return out;
}
