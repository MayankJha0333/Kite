// Reads another browser's SQLite files. The browser may be running and have them locked,
// so each read works on a copy in a fresh temp folder that is deleted afterwards.

import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function openCopy(path: string): DatabaseSync {
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    db.prepare('SELECT count(*) FROM sqlite_master').get();
    return db;
  } catch {
    return new DatabaseSync(path);
  }
}

export function withDatabase<T>(file: string, fn: (db: DatabaseSync) => T): T | null {
  if (!existsSync(file)) return null;
  const dir = mkdtempSync(join(tmpdir(), 'kite-import-'));
  try {
    const copy = join(dir, basename(file));
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(file + suffix)) copyFileSync(file + suffix, copy + suffix);
    // A read-only open can't replay a -wal file that came without its -shm; the copy is ours, so open it normally then.
    const db = openCopy(copy);
    try {
      return fn(db);
    } finally {
      db.close();
    }
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const count = (file: string, sql: string): number | undefined => {
  const n = withDatabase(file, (db) => Number((db.prepare(sql).get() as { n: number }).n));
  return n ?? undefined;
};
