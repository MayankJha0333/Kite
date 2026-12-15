// Checks and unpacks one extension package in its own process, as Chromium does, so a huge or
// broken package can't freeze or crash the browser. Files go straight to disk, a piece at a time.

import { createWriteStream } from 'node:fs';
import { mkdir, open, statfs, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw } from 'node:zlib';
import { fromRandomAccessReaderPromise, getFileNameLowLevel, RandomAccessReader, type Entry, type ZipFile } from 'yauzl';
import { safeArchivePath } from '../shared/extensions';
import { PackageError, verifyCrx, type StoreCheck } from './crx';

export interface UnpackJob {
  file: string;
  /** An existing, empty folder. Nothing is written outside it. */
  dir: string;
  /** Set for a package from the Chrome Web Store: it must be signed by the store. */
  store?: StoreCheck;
}

/** `error` is for the user, `detail` for the log. */
export type UnpackResult = { publicKey?: Uint8Array } | { error: string; detail: string };

export interface Limits {
  bytes: number;
  files: number;
  /** Kite reads these whole, in its main process. */
  manifest: number;
}
/** Chromium has no limits here: these only stop a package made to fill the disk. */
const LIMITS: Limits = { bytes: 8 * 1024 ** 3, files: 100_000, manifest: 10 * 1024 * 1024 };
const READ_WHOLE = /^(manifest\.json|_locales\/[^/]+\/messages\.json)$/i;

/** Reads the zip that starts at `start` inside an open file. */
class ZipReader extends RandomAccessReader {
  constructor(
    private file: FileHandle,
    private start: number,
  ) {
    super();
  }
  override read(buffer: Buffer, offset: number, length: number, position: number, done: (err: Error | null) => void) {
    this.file.read(buffer, offset, length, this.start + position).then(
      (r) => done(r.bytesRead === length ? null : new Error('unexpected end of file')),
      done,
    );
  }
}

const dataStart = (zip: ZipFile, entry: Entry) =>
  new Promise<number>((ok, fail) => zip.readLocalFileHeader(entry, { minimal: true }, (err, header) => (err ? fail(err) : ok(header.fileDataStart))));

async function* readRange(file: FileHandle, start: number, length: number) {
  for (let done = 0; done < length; ) {
    const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(Math.min(length - done, 256 * 1024)), 0, null, start + done);
    if (!bytesRead) throw new Error('unexpected end of file');
    done += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

async function extract(file: FileHandle, start: number, entry: Entry, dest: string) {
  if (!entry.canDecodeFileData()) throw new Error(`unsupported compression or encryption: ${dest}`);
  let size = 0;
  let sum = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, next) {
      size += chunk.length;
      sum = crc32(chunk, sum);
      next(size > entry.uncompressedSize ? new Error(`larger than it says: ${dest}`) : null, chunk);
    },
    flush: (next) => next(size === entry.uncompressedSize && sum === entry.crc32 ? null : new Error(`wrong size or checksum: ${dest}`)),
  });
  const data = readRange(file, start, entry.compressedSize);
  const out = createWriteStream(dest);
  if (entry.compressionMethod === 8) await pipeline(data, createInflateRaw(), check, out);
  else await pipeline(data, check, out);
}

export async function unzip(file: FileHandle, start: number, dir: string, limits = LIMITS) {
  const zip = await fromRandomAccessReaderPromise(new ZipReader(file, start), (await file.stat()).size - start, { decodeStrings: false, autoClose: false });
  if (zip.entryCount > limits.files) throw new PackageError('This extension has too many files.');
  const files: { entry: Entry; path: string }[] = [];
  let total = 0;
  for await (const entry of zip.eachEntry()) {
    total += entry.uncompressedSize;
    if (total > limits.bytes) throw new PackageError('This extension is too large when unpacked.');
    const name = getFileNameLowLevel(entry.generalPurposeBitFlag, entry.fileNameRaw, entry.extraFields, false);
    const path = name.endsWith('/') ? '' : safeArchivePath(name);
    if (!path) continue;
    if (READ_WHOLE.test(path) && entry.uncompressedSize > limits.manifest) throw new PackageError(`This extension’s ${path} is too large.`);
    files.push({ entry, path });
  }
  const disk = await statfs(dir);
  if (total > disk.bavail * disk.bsize) throw new PackageError('There isn’t enough free disk space to unpack this extension.');
  for (const { entry, path } of files) {
    const dest = join(dir, path);
    await mkdir(dirname(dest), { recursive: true });
    await extract(file, start + (await dataStart(zip, entry)), entry, dest);
  }
}

export async function unpack(job: UnpackJob): Promise<UnpackResult> {
  let file: FileHandle | undefined;
  try {
    file = await open(job.file);
    const magic = Buffer.alloc(2);
    await file.read(magic, 0, 2, 0);
    // A plain .zip has no signature to check. The store never sends one.
    const signed = job.store || magic.toString('latin1') !== 'PK' ? await verifyCrx(file, job.store) : undefined;
    await unzip(file, signed?.zipStart ?? 0, job.dir);
    return { publicKey: signed?.publicKey };
  } catch (err) {
    const { message, code } = err as NodeJS.ErrnoException;
    if (err instanceof PackageError) return { error: message, detail: message };
    return { error: code === 'ENOSPC' ? 'There isn’t enough free disk space to unpack this extension.' : 'This extension file is damaged.', detail: message };
  } finally {
    await file?.close();
  }
}

process.parentPort?.once('message', (e) => void unpack(e.data as UnpackJob).then((result) => process.parentPort.postMessage(result)));
