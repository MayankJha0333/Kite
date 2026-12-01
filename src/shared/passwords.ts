// Saved passwords: the shapes the UI and the main process share, and the pure parts
// (which sites may be saved, and reading/writing the CSV other browsers use).
// A password never appears in any of these shapes except where a function says so.

export type PasswordErrorCode = 'unavailable' | 'locked' | 'cancelled' | 'auth_cancelled' | 'auth_unavailable' | 'not_found' | 'origin_mismatch' | 'bad_csv' | 'invalid';
export type PasswordResult<T = void> = { ok: true; value: T } | { ok: false; code: PasswordErrorCode };
export type VaultState = 'unavailable' | 'locked' | 'unlocked';

/** What the Passwords page may know about a saved login: never the password. */
export interface PasswordAccount {
  id: string;
  origin: string;
  username: string;
  updatedAt: number;
  lastUsedAt: number;
}

/** "Save this password?" for a tab that just signed in. */
export interface PasswordOffer {
  offerId: string;
  tabId: string;
  origin: string;
  username: string;
  kind: 'save' | 'update';
}

/** The sign-in suggestions shown next to a focused field. `anchor` is in the page's own pixels. */
export interface FillPrompt {
  tabId: string;
  frameId: number;
  origin: string;
  anchor: { x: number; y: number; w: number; h: number };
  zoom: number;
  accounts: PasswordAccount[];
  /** A new-password field: the picker may offer a generated password. */
  canGenerate: boolean;
}

export type FillPromptKey = 'ArrowUp' | 'ArrowDown' | 'Enter' | 'Escape';

export interface ImportSummary {
  added: number;
  updated: number;
  skipped: number;
}

export interface PasswordRow {
  origin: string;
  username: string;
  password: string;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The origin Kite may save and fill on: any https site, or http only on this computer. Anything else is null. */
export function passwordOrigin(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol === 'https:') return u.origin;
  if (u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname)) return u.origin;
  return null;
}

/** Splits CSV text into rows of fields (RFC 4180: quotes, "" escapes, commas and line breaks inside quotes). */
function csvRecords(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let started = false; // anything seen on this line, so a bare trailing newline adds no row
  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
    started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') {
      quoted = true;
      started = true;
    } else if (c === ',') {
      endField();
      started = true;
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      field += c;
      started = true;
    }
  }
  if (started || field !== '' || row.length) endRow();
  return rows;
}

/** Reads a password CSV from Chrome, Arc or Safari. Null when the first line isn't a usable header. */
export function parsePasswordCsv(text: string): { rows: PasswordRow[]; skipped: number } | null {
  const records = csvRecords(text.replace(/^﻿/, ''));
  const header = records.shift();
  if (!header) return null;
  const names = header.map((h) => h.trim().toLowerCase());
  const url = names.indexOf('url');
  const password = names.indexOf('password');
  const username = names.indexOf('username');
  if (url < 0 || password < 0) return null;
  const rows: PasswordRow[] = [];
  let skipped = 0;
  for (const r of records) {
    if (r.every((f) => f === '')) continue;
    const origin = passwordOrigin((r[url] ?? '').trim());
    const pw = r[password] ?? '';
    if (!origin || !pw) skipped++;
    else rows.push({ origin, username: username >= 0 ? (r[username] ?? '') : '', password: pw });
  }
  return { rows, skipped };
}

function csvField(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Chrome's password CSV. Values are written exactly as saved, so importing the file again gives back the same passwords. */
export function toPasswordCsv(entries: readonly PasswordRow[]): string {
  const lines = ['name,url,username,password,note'];
  for (const e of entries) lines.push([new URL(e.origin).hostname, e.origin, e.username, e.password, ''].map(csvField).join(','));
  return `${lines.join('\r\n')}\r\n`;
}
