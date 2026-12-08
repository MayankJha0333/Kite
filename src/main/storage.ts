// Saves Kite's state as one JSON file in the app's data folder.
//
// - Writes go to a temp file, are flushed to disk, then replace the real file
//   in one step, so a crash mid-write can't leave a half-written file.
// - The previous save is kept as .bak (protects against a broken write).
// - Once a day a dated copy goes into backups/ (kept for 7 days), which
//   protects against mistakes that get saved, like an unwanted reset.

import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { copyFile, open, rename } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { STATE_VERSION } from '../shared/defaults';

const KEEP_DAYS = 7;

export class Storage {
  readonly file: string;
  readonly backup: string;
  readonly snapshots: string;

  constructor(dir: string, name = 'kite-data.json') {
    this.file = join(dir, name);
    this.backup = `${this.file}.bak`;
    this.snapshots = join(dir, 'backups');
    mkdirSync(dirname(this.file), { recursive: true });
  }

  /** Set when a file was there but neither it nor its backup could be read (so Kite starts as if new). */
  unreadable = false;

  /** Returns the saved JSON, or the backup if the main file is broken, or null. */
  load(): unknown {
    const broken: string[] = [];
    for (const f of [this.file, this.backup]) {
      if (!existsSync(f)) continue;
      try {
        const data = JSON.parse(readFileSync(f, 'utf8'));
        // Written by a newer Kite? Keep an untouched copy before this version saves over it.
        const v = (data as { version?: number })?.version;
        if (typeof v === 'number' && v > STATE_VERSION) {
          const keep = join(dirname(this.file), `kite-data.from-newer-version-${v}.json`);
          if (!existsSync(keep)) copyFileSync(f, keep);
        }
        return data;
      } catch {
        broken.push(f);
        // fall through to the backup
      }
    }
    if (broken.length) {
      // Nothing could be read, and the next saves would overwrite what is left: keep a copy of it.
      this.unreadable = true;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const stem = basename(this.file).replace(/\.json$/, '');
      try {
        copyFileSync(broken[0], join(dirname(this.file), `${stem}.unreadable-${stamp}.json`));
      } catch {
        /* best effort */
      }
    }
    return null;
  }

  /** The newest dated copy in backups/ that can still be read: its day (YYYY-MM-DD) and path. */
  newestSnapshot(): { date: string; path: string } | null {
    if (!existsSync(this.snapshots)) return null;
    const files = readdirSync(this.snapshots)
      .filter((f) => /^kite-data-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
      .reverse();
    for (const f of files) {
      try {
        JSON.parse(readFileSync(join(this.snapshots, f), 'utf8'));
        return { date: f.slice('kite-data-'.length, -'.json'.length), path: join(this.snapshots, f) };
      } catch {
        /* that day's copy is broken too */
      }
    }
    return null;
  }

  /**
   * The routine save: the same steps as `save`, but the flush to disk happens off the
   * main thread, so a save mid-browsing never holds up a page's network callbacks.
   * Saves are serialised so two never interleave.
   */
  async saveAsync(json: string): Promise<void> {
    JSON.parse(json); // never write something we couldn't read back (rejects, like any other failure)
    const run = async () => {
      const tmp = `${this.file}.tmp`;
      const fh = await open(tmp, 'w');
      try {
        await fh.writeFile(json, 'utf8');
        await fh.sync();
      } finally {
        await fh.close();
      }
      if (existsSync(this.file)) await copyFile(this.file, this.backup).catch(() => undefined);
      await rename(tmp, this.file);
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }
  private queue: Promise<void> = Promise.resolve();

  save(json: string): void {
    JSON.parse(json); // never write something we couldn't read back
    const tmp = `${this.file}.tmp`;
    const fd = openSync(tmp, 'w');
    try {
      writeSync(fd, json, 0, 'utf8');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (existsSync(this.file)) {
      try {
        copyFileSync(this.file, this.backup);
      } catch {
        /* backup is best effort */
      }
    }
    renameSync(tmp, this.file);
  }

  /** Keep one dated copy per day for a week. Call once at startup. */
  snapshot(today = new Date()): string | null {
    if (!existsSync(this.file)) return null;
    mkdirSync(this.snapshots, { recursive: true });
    const day = today.toISOString().slice(0, 10);
    const target = join(this.snapshots, `kite-data-${day}.json`);
    if (!existsSync(target)) copyFileSync(this.file, target);
    const files = readdirSync(this.snapshots)
      .filter((f) => /^kite-data-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    for (const old of files.slice(0, Math.max(0, files.length - KEEP_DAYS))) {
      try {
        unlinkSync(join(this.snapshots, old));
      } catch {
        /* ignore */
      }
    }
    return target;
  }
}
