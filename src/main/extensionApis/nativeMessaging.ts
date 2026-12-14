// Messages are JSON, each preceded by its length in bytes (32 bits, native order), over the host's stdin/stdout.

import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Apis, CallContext, Emit } from './types';

export const NOT_FOUND = 'Specified native messaging host not found.';
export const FORBIDDEN = 'Access to the specified native messaging host is forbidden.';
export const EXITED = 'Native host has exited.';
export const FAILED_START = 'Failed to start native messaging host.';
export const BROKEN = 'Error when communicating with the native messaging host.';

/** Chrome's limits: what a host may send, and what an extension may send it. */
const MAX_FROM_HOST = 1024 * 1024;
const MAX_TO_HOST = 64 * 1024 * 1024;

export interface HostManifest {
  name: string;
  path: string;
  allowed_origins: string[];
}

export const validHostName = (name: string) => /^[a-z0-9_]+(\.[a-z0-9_]+)*$/.test(name);

export function hostFolders(platform: NodeJS.Platform, home: string, userData: string): string[] {
  const own = join(userData, 'NativeMessagingHosts');
  if (platform === 'darwin') {
    const lib = join(home, 'Library', 'Application Support');
    return [
      own,
      join(lib, 'Google', 'Chrome', 'NativeMessagingHosts'),
      '/Library/Google/Chrome/NativeMessagingHosts',
      join(lib, 'Chromium', 'NativeMessagingHosts'),
      '/Library/Application Support/Chromium/NativeMessagingHosts',
      join(lib, 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts'),
      join(lib, 'Microsoft Edge', 'NativeMessagingHosts'),
      '/Library/Microsoft/Edge/NativeMessagingHosts',
      join(lib, 'Vivaldi', 'NativeMessagingHosts'),
      join(lib, 'Arc', 'User Data', 'NativeMessagingHosts'),
    ];
  }
  const config = process.env.XDG_CONFIG_HOME || join(home, '.config');
  return [
    own,
    join(config, 'google-chrome', 'NativeMessagingHosts'),
    '/etc/opt/chrome/native-messaging-hosts',
    join(config, 'chromium', 'NativeMessagingHosts'),
    '/etc/chromium/native-messaging-hosts',
    join(config, 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts'),
    join(config, 'microsoft-edge', 'NativeMessagingHosts'),
    '/etc/opt/edge/native-messaging-hosts',
    join(config, 'vivaldi', 'NativeMessagingHosts'),
  ];
}

const REGISTRY_KEYS = ['Google\\Chrome', 'Chromium', 'BraveSoftware\\Brave-Browser', 'Microsoft\\Edge', 'Vivaldi'].flatMap((b) => ['HKCU', 'HKLM'].map((hive) => `${hive}\\Software\\${b}\\NativeMessagingHosts`));

function registryDefault(key: string): Promise<string | null> {
  return new Promise((ok) =>
    execFile('reg', ['query', key, '/ve'], { windowsHide: true }, (err, out) => {
      if (err) return ok(null);
      const line = String(out).split(/\r?\n/).find((l) => /REG_(EXPAND_)?SZ/.test(l));
      ok(line ? line.replace(/^.*?REG_(?:EXPAND_)?SZ\s+/, '').trim() || null : null);
    }),
  );
}

async function readManifest(file: string, name: string): Promise<HostManifest | null> {
  try {
    const m = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    if (m.name !== name || m.type !== 'stdio' || typeof m.path !== 'string' || !Array.isArray(m.allowed_origins)) return null;
    // A relative path is relative to the manifest (allowed on Windows only, as in Chrome).
    const path = isAbsolute(m.path) ? m.path : process.platform === 'win32' ? resolve(dirname(file), m.path) : '';
    if (!path) return null;
    return { name, path, allowed_origins: m.allowed_origins.filter((o): o is string => typeof o === 'string') };
  } catch {
    return null;
  }
}

export async function findHost(name: string, folders: string[], platform: NodeJS.Platform = process.platform): Promise<HostManifest | null> {
  if (!validHostName(name)) return null;
  if (platform === 'win32') {
    for (const key of REGISTRY_KEYS) {
      const file = await registryDefault(`${key}\\${name}`);
      const m = file && (await readManifest(file, name));
      if (m) return m;
    }
  }
  for (const dir of folders) {
    const m = await readManifest(join(dir, `${name}.json`), name);
    if (m) return m;
  }
  return null;
}

export function messageReader(onMessage: (m: unknown) => void, onError: (why: string) => void) {
  let buf = Buffer.alloc(0);
  return (chunk: Buffer) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (len > MAX_FROM_HOST) return onError(BROKEN);
      if (buf.length < 4 + len) return;
      const body = buf.subarray(4, 4 + len);
      buf = buf.subarray(4 + len);
      let message: unknown;
      try {
        message = JSON.parse(body.toString('utf8'));
      } catch {
        return onError(BROKEN);
      }
      onMessage(message);
    }
  };
}

export function frame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message ?? null), 'utf8');
  if (body.length > MAX_TO_HOST) throw new Error('Message exceeds maximum allowed size of 64 MiB.');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

interface Deps {
  emit: Emit;
  userData(): string;
  log(msg: string): void;
}

/**
 * A background worker with a port open is kept running, as Chrome does (it would otherwise be stopped
 * after half a minute and the port with it). The answer ends that.
 */
function keepAlive(from: CallContext): () => void {
  try {
    const task = from.worker?.startTask();
    return () => task?.end();
  } catch {
    return () => undefined;
  }
}

export function createNativeMessaging(deps: Deps) {
  const folders = () => hostFolders(process.platform, homedir(), deps.userData());

  async function launch(eid: string, application: unknown): Promise<ChildProcess> {
    const name = typeof application === 'string' ? application : '';
    const host = await findHost(name, folders());
    if (!host) throw new Error(NOT_FOUND);
    const origin = `chrome-extension://${eid}/`;
    if (!host.allowed_origins.includes(origin)) throw new Error(FORBIDDEN);
    try {
      if (!(await stat(host.path)).isFile()) throw new Error('not a file');
    } catch {
      throw new Error(FAILED_START);
    }
    // As Chrome does: the extension's origin as the argument, in the host's own folder. A .bat or .cmd host needs cmd.exe.
    const viaShell = process.platform === 'win32' && /\.(bat|cmd)$/i.test(host.path);
    const child = spawn(host.path, [origin], { cwd: dirname(host.path), stdio: ['pipe', 'pipe', 'pipe'], shell: viaShell, windowsHide: true });
    await new Promise<void>((ok, fail) => {
      child.once('spawn', ok);
      child.once('error', () => fail(new Error(FAILED_START)));
    });
    child.stderr?.on('data', (d: Buffer) => deps.log(`native host ${name}: ${String(d).slice(0, 500)}`));
    child.stdin?.on('error', () => undefined);
    return child;
  }

  interface Port {
    eid: string;
    child: ChildProcess | null;
    queue: unknown[];
    closed: boolean;
    release: () => void;
  }
  const ports = new Map<string, Port>();
  const channel = (id: string) => `kite.nativePort.${id}`;

  function close(id: string, why: string | null) {
    const port = ports.get(id);
    if (!port || port.closed) return;
    port.closed = true;
    ports.delete(id);
    port.release();
    if (port.child && port.child.exitCode === null) {
      port.child.stdin?.end();
      port.child.kill();
    }
    if (why !== null) deps.emit(channel(id), ['close', why], port.eid);
  }

  const apis: Apis = {
    'runtime.nativeOpen': {
      permission: ['nativeMessaging'],
      run: async ({ eid, args, from }) => {
        const id = String(args[0] ?? '');
        if (!id || ports.has(id)) throw new Error(BROKEN);
        const port: Port = { eid, child: null, queue: [], closed: false, release: keepAlive(from) };
        ports.set(id, port);
        from.page?.once('destroyed', () => close(id, null));
        let child: ChildProcess;
        try {
          child = await launch(eid, args[1]);
        } catch (err) {
          close(id, (err as Error).message);
          return;
        }
        if (port.closed) return void child.kill();
        port.child = child;
        child.stdout?.on('data', messageReader((m) => !port.closed && deps.emit(channel(id), ['message', m], eid), (why) => close(id, why)));
        child.on('exit', () => close(id, EXITED));
        for (const m of port.queue.splice(0)) child.stdin?.write(frame(m));
      },
    },
    'runtime.nativePost': {
      permission: ['nativeMessaging'],
      run: ({ eid, args }) => {
        const port = ports.get(String(args[0] ?? ''));
        if (!port || port.eid !== eid) throw new Error('Attempting to use a disconnected port object');
        if (port.child) port.child.stdin?.write(frame(args[1]));
        else port.queue.push(args[1]);
      },
    },
    'runtime.nativeClose': {
      permission: ['nativeMessaging'],
      run: ({ eid, args }) => {
        const port = ports.get(String(args[0] ?? ''));
        if (port?.eid === eid) close(String(args[0]), null);
      },
    },
    'runtime.sendNativeMessage': {
      permission: ['nativeMessaging'],
      run: async ({ eid, args, from }) => {
        const child = await launch(eid, args[0]);
        const release = keepAlive(from);
        try {
          return await new Promise((ok, fail) => {
            child.stdout?.on('data', messageReader(ok, (why) => fail(new Error(why))));
            child.on('exit', () => fail(new Error(EXITED)));
            child.stdin?.write(frame(args[1]));
          });
        } finally {
          release();
          child.stdin?.end();
          if (child.exitCode === null) child.kill();
        }
      },
    },
  };

  function unloaded(eid: string) {
    for (const [id, port] of ports) if (port.eid === eid) close(id, EXITED);
  }

  return { apis, unloaded, openPorts: () => ports.size };
}
