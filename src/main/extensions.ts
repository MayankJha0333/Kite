// Chrome extensions: install (folder, .crx/.zip file, or Chrome Web Store),
// show what they ask for, load them into every cookie jar, turn on/off, remove.
//

import { BrowserWindow, net, utilityProcess, type Session } from 'electron';
import { randomBytes } from 'node:crypto';
import type { StoreCheck } from './crx';
import type { UnpackJob, UnpackResult } from './unpackWorker';
import { installChromeShims } from '../shared/extensionShims';
import { constants, cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { assignShortcuts, manifestCommands, sameKeys, shortcutText, type ManifestCommand } from '../shared/extensionCommands';
import { matchesShortcut, parseShortcut, type KeyLike } from '../shared/shortcuts';
import {
  extensionUrlOwner,
  extensionPages,
  iconMimeType,
  isNewerVersion,
  largestIconPath,
  newAsks,
  parseUpdateCheck,
  safeArchivePath,
  summarizeManifest,
  webStoreCrxUrl,
  webStoreId,
  webStoreUpdateCheckUrl,
  type ExtensionInfo,
  type ExtensionPreview,
  type UpdateSummary,
} from '../shared/extensions';

/** The most the Chrome Web Store accepts. */
const MAX_PACKED = 2 * 1024 ** 3;
/** Kite's own files inside an extension (Electron refuses folders that start with "_"). */
const COMPAT_DIR = 'kite-compat';
/** Kite's start-up file for an extension's background worker, placed beside the extension's own. */
const WRAPPER = 'kite-background.js';
/** For a folder: a wrong one (a home folder, say) would be copied whole. */
const MAX_FILES = 8000;

interface Saved {
  id: string;
  enabled: boolean;
  source: ExtensionInfo['source'];
  storeId?: string;
  installedAt: number;
  updatedAt?: number;
  shortcuts?: Record<string, string>;
  uninstallUrl?: string;
}

/** Icons bigger than this aren't worth sending to the UI on every list. */
const MAX_ICON = 256 * 1024;
const UPDATE_CHECK_TIMEOUT = 15_000;
/** A package download ends when nothing arrives for this long, however big it is. */
const DOWNLOAD_STALL_TIMEOUT = 60_000;

export interface ExtensionDeps {
  dir: string;
  /** Where the unpacker's script is (dist/main/unpackWorker.cjs). */
  unpackerFile: string;
  isMac: boolean;
  kiteShortcuts(): string[];
  sessions(): Session[];
  defaultSession(): Session;
  /** Open windows without taking focus (background test runs). */
  quiet(): boolean;
  /** A web link clicked inside an extension's popup or options page. */
  openUrl(url: string): void;
  onChange(list: ExtensionInfo[]): void;
  log(msg: string): void;
  /** An extension was loaded into a cookie jar, and why (the engine tells its worker, which fires runtime.onInstalled). */
  loaded?(ses: Session, extensionId: string, why: LoadReason): void;
  /** An extension was unloaded from a cookie jar. */
  unloaded?(ses: Session, extensionId: string): void;
  removed?(extensionId: string): void;
}

/** Why an extension was loaded: first installed, replaced by a newer version, or just started again. */
export interface LoadReason {
  reason: 'install' | 'update' | 'chrome_update';
  previousVersion?: string;
}

export function createExtensions(deps: ExtensionDeps) {
  const root = join(deps.dir, 'extensions');
  const staging = join(root, '.staging');
  const stateFile = join(root, 'extensions.json');
  mkdirSync(root, { recursive: true });
  rmSync(staging, { recursive: true, force: true }); // installs abandoned last time
  // An update interrupted between moving the old copy aside and putting the new one in: put the old one back.
  for (const name of readdirSync(root)) {
    const id = name.match(/^\.old-([a-z0-9-]{4,64})$/)?.[1];
    if (!id) continue;
    if (existsSync(join(root, id, 'manifest.json'))) rmSync(join(root, name), { recursive: true, force: true });
    else {
      rmSync(join(root, id), { recursive: true, force: true });
      renameSync(join(root, name), join(root, id));
    }
  }

  let saved: Saved[] = [];
  try {
    const raw = JSON.parse(readFileSync(stateFile, 'utf8'));
    if (Array.isArray(raw)) saved = raw.filter((x) => x && typeof x.id === 'string' && /^[a-z0-9-]{4,64}$/.test(x.id) && existsSync(join(root, x.id, 'manifest.json')));
  } catch {
    /* none installed */
  }
  const errors = new Map<string, string>();
  /** Kite id → Electron's id for it (the same in every session, since it comes from the folder). */
  const engineIds = new Map<string, string>();
  const pending = new Map<string, { dir: string; source: ExtensionInfo['source']; storeId?: string }>();
  /** Downloaded updates that ask for more than the installed version, by Kite id. */
  const waiting = new Map<string, { dir: string; update: NonNullable<ExtensionInfo['pendingUpdate']> }>();
  /** Extensions being replaced right now, so an install and an update never swap the same folder at once. */
  const busy = new Set<string>();

  const pathOf = (id: string) => join(root, id);
  /** Retries: for a moment after an extension loads, Chromium is still writing its block rules' index into the folder. */
  const removeFiles = (id: string) => rm(pathOf(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  const save = () => writeFileSync(stateFile, JSON.stringify(saved));

  function readManifest(dir: string) {
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    let messages: unknown;
    const loc = typeof manifest.default_locale === 'string' ? manifest.default_locale.replace(/[^A-Za-z_-]/g, '') : '';
    if (loc) {
      try {
        messages = JSON.parse(readFileSync(join(dir, '_locales', loc, 'messages.json'), 'utf8'));
      } catch {
        /* names stay as written */
      }
    }
    return { manifest, summary: { ...summarizeManifest(manifest, messages), icon: iconOf(dir, manifest) } };
  }

  /** Icons by folder and version: lists are built often, and an icon only changes with an update. */
  const icons = new Map<string, string | undefined>();
  function iconOf(dir: string, manifest: Record<string, unknown>): string | undefined {
    const key = `${dir}\0${String(manifest.version)}`;
    if (!icons.has(key)) icons.set(key, readIcon(dir, manifest));
    return icons.get(key);
  }
  function readIcon(dir: string, manifest: Record<string, unknown>): string | undefined {
    const rel = largestIconPath(manifest);
    const type = rel && iconMimeType(rel);
    if (!rel || !type) return undefined;
    const file = resolve(dir, rel);
    if (!file.startsWith(resolve(dir) + sep)) return undefined;
    try {
      if (statSync(file).size > MAX_ICON) return undefined;
      return `data:${type};base64,${readFileSync(file).toString('base64')}`;
    } catch {
      return undefined;
    }
  }


  function commandsOf(id: string): ManifestCommand[] {
    try {
      return manifestCommands(readManifest(pathOf(id)).manifest, deps.isMac);
    } catch {
      return [];
    }
  }
  function taken(keys: string, exceptId: string) {
    return deps.kiteShortcuts().some((k) => k && sameKeys(k, keys)) || saved.some((o) => o.id !== exceptId && Object.values(o.shortcuts ?? {}).some((k) => k && sameKeys(k, keys)));
  }
  function ensureShortcuts(s: Saved) {
    const next = assignShortcuts(commandsOf(s.id), s.shortcuts, (k) => taken(k, s.id));
    if (JSON.stringify(next) === JSON.stringify(s.shortcuts ?? {})) return false;
    s.shortcuts = next;
    return true;
  }
  if (saved.map(ensureShortcuts).some(Boolean)) save();

  function shortcutsOf(s: Saved) {
    return commandsOf(s.id).map((c) => ({ name: c.name, description: c.description, keys: s.shortcuts?.[c.name] ?? '' }));
  }

  function setShortcut(id: string, name: string, keys: string) {
    const s = saved.find((x) => x.id === id);
    if (!s || !commandsOf(id).some((c) => c.name === name)) throw new Error('That extension has no such command.');
    const p = keys ? parseShortcut(keys) : null;
    if (keys && !(p && (p.mod || p.ctrl || p.alt || p.meta))) throw new Error('A shortcut needs Ctrl or Alt (⌘, ⌃ or ⌥ on a Mac) and one other key.');
    if (keys && taken(keys, id)) throw new Error('Those keys are already used by Kite or another extension.');
    s.shortcuts = { ...s.shortcuts, [name]: keys };
    if (keys) for (const other of Object.keys(s.shortcuts)) if (other !== name && s.shortcuts[other] && sameKeys(s.shortcuts[other], keys)) s.shortcuts[other] = '';
    save();
    changed();
  }

  function commandFor(e: KeyLike): { id: string; engineId: string; name: string } | null {
    for (const s of saved) {
      const engineId = engineIds.get(s.id);
      if (!s.enabled || !engineId || errors.has(s.id)) continue;
      for (const [name, keys] of Object.entries(s.shortcuts ?? {})) if (keys && matchesShortcut(e, keys, deps.isMac)) return { id: s.id, engineId, name };
    }
    return null;
  }

  function commandsForEngine(engineId: string) {
    const s = saved.find((x) => engineIds.get(x.id) === engineId);
    return s ? shortcutsOf(s).map((c) => ({ name: c.name, description: c.description, shortcut: shortcutText(c.keys, deps.isMac) })) : [];
  }

  function list(): ExtensionInfo[] {
    return saved.map((s) => {
      try {
        return { ...readManifest(pathOf(s.id)).summary, ...s, shortcuts: shortcutsOf(s), error: errors.get(s.id), pendingUpdate: waiting.get(s.id)?.update };
      } catch (err) {
        return { ...s, shortcuts: [], name: s.id, version: '', description: '', manifestVersion: 0, access: [], sites: [], hasPopup: false, hasOptions: false, error: (err as Error).message };
      }
    });
  }
  const changed = () => deps.onChange(list());

  async function loadInto(ses: Session, id: string, why: LoadReason = { reason: 'chrome_update' }) {
    try {
      prepareBackground(pathOf(id)); // extensions added before Kite did this, and Kite's own files kept current
      const ext = await ses.extensions.loadExtension(pathOf(id), { allowFileAccess: false });
      deps.loaded?.(ses, ext.id, why); // the worker may already be asking: the engine makes it wait for this
      engineIds.set(id, ext.id);
      errors.delete(id);
    } catch (err) {
      errors.set(id, (err as Error).message.replace(/^.*?Error: /, '').slice(0, 300));
      deps.log(`extensions: ${id} failed to load: ${(err as Error).message}`);
    }
  }

  function unloadFrom(ses: Session, id: string) {
    const eid = engineIds.get(id) ?? ses.extensions.getAllExtensions().find((e) => resolve(e.path) === resolve(pathOf(id)))?.id;
    if (eid && ses.extensions.getExtension(eid)) ses.extensions.removeExtension(eid);
    if (eid) deps.unloaded?.(ses, eid);
  }

  /** A new cookie jar: give it every extension that is turned on. */
  async function attach(ses: Session) {
    for (const s of saved) if (s.enabled) await loadInto(ses, s.id);
    changed();
  }

  // ---- installing ---------------------------------------------------------------

  /**
   * Makes an extension's background worker load Kite's stand-ins for missing Chrome APIs before its
   * own code. Electron's worker preload can miss a worker's first start (right after the extension is
   * loaded), and one missing API at start-up stops the whole background. Safe to run again: it only
   * rewrites Kite's own two files.
   */
  function prepareBackground(dir: string) {
    const file = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as { background?: { service_worker?: unknown; type?: unknown } };
    const bg = manifest.background;
    if (!bg || typeof bg.service_worker !== 'string') return;
    const compat = join(dir, COMPAT_DIR);
    const originalFile = join(compat, 'original.txt');
    const current = safeArchivePath(bg.service_worker.replace(/^\.?\/+/, ''));
    const wrapped = current.split('/').pop() === WRAPPER;
    const original = wrapped ? (existsSync(originalFile) ? readFileSync(originalFile, 'utf8').trim() : '') : current;
    if (!original || !existsSync(join(dir, original))) return;
    mkdirSync(compat, { recursive: true });
    writeFileSync(originalFile, original);
    writeFileSync(join(compat, 'shims.js'), `(${installChromeShims.toString()})();\n`);
    writeFileSync(join(compat, 'after.js'), 'globalThis.__kiteAfterStart && globalThis.__kiteAfterStart();\n');
    // Next to the original, so the worker's address (and every relative script it loads) stays the same folder.
    const wrapper = [...original.split('/').slice(0, -1), WRAPPER].join('/');
    const target = JSON.stringify(`/${original}`);
    writeFileSync(
      join(dir, wrapper),
      bg.type === 'module'
        ? `import '/${COMPAT_DIR}/shims.js';\nimport ${target};\nimport '/${COMPAT_DIR}/after.js';\n`
        : `importScripts('/${COMPAT_DIR}/shims.js', ${target}, '/${COMPAT_DIR}/after.js');\n`,
    );
    if (current !== wrapper) {
      bg.service_worker = wrapper;
      writeFileSync(file, JSON.stringify(manifest, null, 2));
    }
  }

  async function stage(source: ExtensionInfo['source'], fill: (dir: string) => void | Promise<void>, storeId?: string): Promise<ExtensionPreview> {
    const token = randomBytes(12).toString('hex');
    const dir = join(staging, token);
    mkdirSync(dir, { recursive: true });
    try {
      await fill(dir);
      if (!existsSync(join(dir, 'manifest.json'))) throw new Error('This isn’t a Chrome extension (no manifest.json at the top).');
      prepareBackground(dir);
      const { summary } = readManifest(dir);
      pending.set(token, { dir, source, storeId });
      return { ...summary, token, source };
    } catch (err) {
      rmSync(dir, { recursive: true, force: true });
      throw err instanceof SyntaxError ? new Error('This extension’s manifest.json can’t be read.') : err;
    }
  }

  /** Checks and unpacks a package in a process of its own (unpackWorker.ts). Returns the key it is signed with. */
  async function unpack(job: UnpackJob): Promise<Uint8Array | undefined> {
    const child = utilityProcess.fork(deps.unpackerFile, [], { serviceName: 'Kite Extension Unpacker', stdio: 'ignore' });
    try {
      const result = await new Promise<UnpackResult>((ok) => {
        child.once('message', ok);
        child.on('error', (type, location) => deps.log(`extensions: the unpacker failed: ${type} at ${location}`));
        child.once('exit', (code) => ok({ error: 'This extension couldn’t be unpacked.', detail: `the unpacker stopped with code ${code}` }));
        child.postMessage(job);
      });
      if (!('error' in result)) return result.publicKey;
      deps.log(`extensions: refused a package: ${result.detail}`);
      throw new Error(result.error);
    } finally {
      child.kill();
    }
  }

  /** Puts a package beside the staging folder with `get`, unpacks it into the folder, and drops the package. */
  async function fillFromPackage(dir: string, get: (file: string) => Promise<void>, store?: StoreCheck) {
    const file = `${dir}.crx`;
    try {
      await get(file);
      const key = await unpack({ file, dir, store });
      const manifestFile = join(dir, 'manifest.json');
      // The store's key goes into the manifest, so the extension gets the same id as in Chrome.
      if (!store || !key || !existsSync(manifestFile)) return;
      const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<string, unknown>;
      manifest.key = Buffer.from(key).toString('base64');
      writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    } finally {
      rmSync(file, { force: true });
    }
  }

  const previewFile = (path: string) =>
    stage('file', (dir) =>
      fillFromPackage(dir, async (file) => {
        if (statSync(path).size > MAX_PACKED) throw new Error('This extension file is too large.');
        // A copy, so the file can't change between being checked and being unpacked.
        await copyFile(path, file, constants.COPYFILE_FICLONE);
      }),
    );

  async function previewFolder(path: string) {
    if (!existsSync(join(path, 'manifest.json'))) throw new Error('That folder has no manifest.json, so it isn’t an unpacked extension.');
    let count = 0;
    return stage('folder', (dir) =>
      cpSync(path, dir, {
        recursive: true,
        dereference: false,
        filter: (src) => {
          const base = src.split(/[\\/]/).pop() ?? '';
          if (base === '.git' || base === 'node_modules' || base === '_metadata' || statSync(src, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
          if (++count > MAX_FILES) throw new Error('That folder has too many files.');
          return true;
        },
      }),
    );
  }

  async function previewStore(input: string): Promise<ExtensionPreview> {
    const id = webStoreId(input);
    if (!id) throw new Error('Paste a Chrome Web Store link or an extension id.');
    const get = async (file: string) => {
      const status = await downloadPackage(webStoreCrxUrl(id, process.versions.chrome), file);
      if (status === 204 || status === 404) throw new Error('The Chrome Web Store has no extension with that id (or it isn’t offered for this browser version).');
      if (status !== 200) throw new Error(`The Chrome Web Store answered ${status}.`);
    };
    return stage('store', (dir) => fillFromPackage(dir, get, { id }), id);
  }

  function cancel(token: string) {
    const p = pending.get(token);
    if (!p) return;
    pending.delete(token);
    rmSync(p.dir, { recursive: true, force: true });
  }

  async function confirm(token: string): Promise<void> {
    const p = pending.get(token);
    if (!p) throw new Error('That install is no longer waiting.');
    pending.delete(token);
    const id = p.storeId ?? `x-${randomBytes(8).toString('hex')}`;
    const existing = saved.find((s) => s.id === id);
    if (existing) {
      // Installing over an older copy replaces its files and keeps its saved settings.
      dropWaiting(id);
      await replaceFiles(id, p.dir);
      existing.updatedAt = Date.now();
    } else {
      renameSync(p.dir, pathOf(id));
      saved.push({ id, enabled: true, source: p.source, storeId: p.storeId, installedAt: Date.now() });
      ensureShortcuts(saved[saved.length - 1]);
      for (const ses of deps.sessions()) await loadInto(ses, id, { reason: 'install' });
    }
    save();
    changed();
  }

  // ---- updating -----------------------------------------------------------------

  const loadedEverywhere = (id: string) => !errors.has(id);

  /**
   * Swaps an extension's files for a newer copy in `dir`, in the same folder, so Electron gives it
   * the same id and it keeps its saved settings. If the new copy won't load, the old one comes back.
   */
  async function replaceFiles(id: string, dir: string) {
    if (busy.has(id)) throw new Error('This extension is being updated right now.');
    busy.add(id);
    const s = saved.find((x) => x.id === id);
    const old = join(root, `.old-${id}`);
    try {
      const previousVersion = String(readManifest(pathOf(id)).manifest.version ?? '');
      for (const ses of deps.sessions()) unloadFrom(ses, id);
      rmSync(old, { recursive: true, force: true });
      renameSync(pathOf(id), old);
      renameSync(dir, pathOf(id));
      if (s?.enabled) for (const ses of deps.sessions()) await loadInto(ses, id, { reason: 'update', previousVersion });
      if (!loadedEverywhere(id)) {
        const why = errors.get(id);
        for (const ses of deps.sessions()) unloadFrom(ses, id);
        await removeFiles(id);
        renameSync(old, pathOf(id));
        errors.delete(id);
        if (s?.enabled) for (const ses of deps.sessions()) await loadInto(ses, id);
        throw new Error(`The new version didn’t load (${why}), so the old one is back.`);
      }
      rmSync(old, { recursive: true, force: true });
      if (s) ensureShortcuts(s);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      busy.delete(id);
    }
  }

  function dropWaiting(id: string) {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    rmSync(w.dir, { recursive: true, force: true });
  }

  /** Downloads a whole (small) answer, giving up after `ms`. */
  async function download(url: string, ms: number): Promise<Uint8Array> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ms);
    try {
      const res = await net.fetch(url, { cache: 'no-store', signal: stop.signal });
      if (!res.ok) throw new Error(`the store answered ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } finally {
      clearTimeout(timer);
    }
  }

  /** Downloads a package straight to `file` and returns the answer's status; only a 200 writes anything. */
  async function downloadPackage(url: string, file: string): Promise<number> {
    const stop = new AbortController();
    const stalled = () => stop.abort(new Error('The download stopped. Check your connection and try again.'));
    let timer = setTimeout(stalled, DOWNLOAD_STALL_TIMEOUT);
    let size = 0;
    const meter = new Transform({
      transform(chunk: Uint8Array, _encoding, next) {
        clearTimeout(timer);
        timer = setTimeout(stalled, DOWNLOAD_STALL_TIMEOUT);
        size += chunk.length;
        next(size > MAX_PACKED ? new Error('This extension file is too large.') : null, chunk);
      },
    });
    try {
      const res = await net.fetch(url, { cache: 'no-store', signal: stop.signal });
      if (res.status !== 200 || !res.body) return res.status;
      await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), meter, createWriteStream(file), { signal: stop.signal });
      return 200;
    } catch (err) {
      throw stop.signal.aborted ? stop.signal.reason : err;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Checks one store extension and updates it, or leaves a newer version that asks for more waiting. */
  async function updateOne(s: Saved): Promise<'updated' | 'waiting' | 'current'> {
    if (!s.storeId || busy.has(s.id)) return 'current';
    const current = readManifest(pathOf(s.id)).summary;
    const answer = await download(webStoreUpdateCheckUrl(s.storeId, current.version, process.versions.chrome), UPDATE_CHECK_TIMEOUT);
    const check = parseUpdateCheck(new TextDecoder().decode(answer), s.storeId);
    if (!check) throw new Error('the store’s answer couldn’t be read');
    if (check.status === 'noupdate' || !isNewerVersion(check.version, current.version)) return 'current';
    if (waiting.get(s.id)?.update.version === check.version) return 'waiting';
    const { codebase, sha256 } = check;
    const get = async (file: string) => {
      const status = await downloadPackage(codebase, file);
      if (status !== 200) throw new Error(`the store answered ${status}`);
    };
    const store = { id: s.storeId, sha256 };
    const preview = await stage('store', (dir) => fillFromPackage(dir, get, store), store.id);
    const staged = pending.get(preview.token)!;
    pending.delete(preview.token);
    if (preview.version !== check.version) {
      rmSync(staged.dir, { recursive: true, force: true });
      throw new Error(`the download is version ${preview.version}, not ${check.version}`);
    }
    const asks = newAsks(current, preview);
    if (asks.access.length || asks.sites.length) {
      dropWaiting(s.id);
      waiting.set(s.id, { dir: staged.dir, update: { version: preview.version, ...asks } });
      return 'waiting';
    }
    await replaceFiles(s.id, staged.dir);
    s.updatedAt = Date.now();
    save();
    return 'updated';
  }

  /** Looks for newer versions of every extension from the Chrome Web Store, one at a time. */
  async function checkUpdates(): Promise<UpdateSummary> {
    const summary: UpdateSummary = { updated: 0, waiting: 0, failed: 0 };
    for (const s of [...saved]) {
      if (!s.storeId) continue;
      try {
        const result = await updateOne(s);
        if (result !== 'current') summary[result]++;
      } catch (err) {
        summary.failed++;
        deps.log(`extensions: updating ${s.id} failed: ${(err as Error).message}`);
      }
    }
    changed();
    return summary;
  }

  /** The user said yes to a waiting update that asks for more. */
  async function acceptUpdate(id: string) {
    const w = waiting.get(id);
    const s = saved.find((x) => x.id === id);
    if (!w || !s) throw new Error('That update is no longer waiting.');
    waiting.delete(id);
    try {
      await replaceFiles(id, w.dir);
      s.updatedAt = Date.now();
      save();
    } finally {
      changed();
    }
  }

  /** The user said no: keep the installed version. The next check offers it again. */
  function dismissUpdate(id: string) {
    dropWaiting(id);
    changed();
  }

  async function setEnabled(id: string, enabled: boolean) {
    const s = saved.find((x) => x.id === id);
    if (!s || s.enabled === enabled) return;
    s.enabled = enabled;
    save();
    for (const ses of deps.sessions()) {
      if (enabled) await loadInto(ses, id);
      else unloadFrom(ses, id);
    }
    if (!enabled) errors.delete(id);
    changed();
  }

  async function remove(id: string) {
    if (!saved.some((x) => x.id === id)) return;
    dropWaiting(id);
    for (const ses of deps.sessions()) unloadFrom(ses, id);
    const eid = engineIds.get(id);
    const gone = saved.find((x) => x.id === id);
    saved = saved.filter((x) => x.id !== id);
    engineIds.delete(id);
    errors.delete(id);
    save();
    await removeFiles(id);
    // Its saved data goes too.
    if (eid) for (const ses of deps.sessions()) await ses.clearStorageData({ origin: `chrome-extension://${eid}` }).catch(() => undefined);
    if (eid) deps.removed?.(eid);
    changed();
    const goodbye = gone?.uninstallUrl;
    if (goodbye) deps.openUrl(goodbye);
  }

  function setUninstallUrl(engineId: string, url: string) {
    const s = saved.find((x) => engineIds.get(x.id) === engineId);
    if (!s) return;
    if (url && !/^https?:\/\//i.test(url)) throw new Error('Invalid URL: only http and https addresses can be set.');
    if (url.length > 1023) throw new Error('URL is too long.');
    s.uninstallUrl = url || undefined;
    save();
  }

  function updateStatus(engineId: string) {
    const s = saved.find((x) => engineIds.get(x.id) === engineId);
    const w = s && waiting.get(s.id);
    return w ? { status: 'update_available', version: w.update.version } : { status: 'no_update' };
  }

  /** The address of an extension's popup or options page, for showing it inside Kite; null when it has none or is off. */
  function pageUrl(id: string, which: 'popup' | 'options' | 'newtab'): string | null {
    const s = saved.find((x) => x.id === id);
    const eid = engineIds.get(id);
    if (!s?.enabled || !eid) return null;
    const page = extensionPages(readManifest(pathOf(id)).manifest)[which];
    return page ? `chrome-extension://${eid}/${page}` : null;
  }

  /** Whether an address is a page of an extension that is installed and turned on. */
  function isOwnPage(url: string): boolean {
    const eid = extensionUrlOwner(url);
    return !!eid && saved.some((s) => s.enabled && engineIds.get(s.id) === eid);
  }

  /** Open an extension's popup or options page in a small window of its own. */
  function openPage(id: string, which: 'popup' | 'options') {
    const url = pageUrl(id, which);
    const eid = engineIds.get(id);
    if (!url || !eid) return false;
    const win = new BrowserWindow({
      width: which === 'popup' ? 420 : 760,
      height: which === 'popup' ? 600 : 640,
      title: list().find((x) => x.id === id)?.name ?? 'Extension',
      autoHideMenuBar: true,
      show: false,
      webPreferences: { session: deps.defaultSession(), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    // The window stays on the extension's own pages; web links open as tabs.
    const stay = (url: string) => url.startsWith(`chrome-extension://${eid}/`);
    win.webContents.on('will-navigate', (e, url) => {
      if (stay(url)) return;
      e.preventDefault();
      if (/^https?:/i.test(url)) deps.openUrl(url);
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) deps.openUrl(url);
      return { action: 'deny' };
    });
    win.once('ready-to-show', () => (deps.quiet() ? win.showInactive() : win.show()));
    void win.loadURL(url);
    return true;
  }

  /** Leftover folders from extensions that are no longer listed. */
  for (const name of readdirSync(root)) {
    if (name === 'extensions.json' || name === '.staging' || saved.some((s) => s.id === name)) continue;
    rmSync(join(root, name), { recursive: true, force: true });
  }

  /** Kite's id for an extension, from the id the engine gives it (the same in every session). */
  const kiteIdOf = (engineId: string) => [...engineIds].find(([, e]) => e === engineId)?.[0];
  const engineIdOf = (id: string) => engineIds.get(id);

  return { attach, kiteIdOf, engineIdOf, list, setShortcut, setUninstallUrl, updateStatus, commandFor, commandsForEngine, previewFile, previewFolder, previewStore, confirm, cancel, setEnabled, remove, openPage, pageUrl, isOwnPage, checkUpdates, acceptUpdate, dismissUpdate };
}

export type Extensions = ReturnType<typeof createExtensions>;
