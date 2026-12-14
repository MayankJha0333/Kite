import type { Session, WebContents } from 'electron';
import type { DownloadEntry } from '../../shared/downloads';
import { num, obj, str, type ApiCall, type Apis, type Emit } from './types';

type Action = 'pause' | 'resume' | 'cancel' | 'open' | 'reveal' | 'remove' | 'trash';

export interface DownloadsApiDeps {
  emit: Emit;
  list(): DownloadEntry[];
  act(action: Action, id: string): Promise<string | null>;
  start(from: Session | WebContents, url: string, opts: { name?: string; saveAs?: boolean }): void;
  showFolder(): void;
  fileIcon(path: string, size: 'small' | 'normal' | 'large'): Promise<string>;
}

const START_WAIT = 10_000;

export function createDownloadsApi(deps: DownloadsApiDeps) {
  const numbers = new Map<string, number>();
  let next = 1;
  const numberOf = (id: string) => {
    let n = numbers.get(id);
    if (n === undefined) numbers.set(id, (n = next++));
    return n;
  };
  const entryOf = (n: unknown) => {
    const e = deps.list().find((d) => numbers.get(d.id) === n);
    if (!e) throw new Error(`Invalid download id ${String(n)}`);
    return e;
  };

  const iso = (t?: number) => (t ? new Date(t).toISOString() : undefined);
  function item(e: DownloadEntry) {
    const done = e.state === 'completed';
    const stopped = e.state === 'failed' || e.state === 'cancelled';
    return {
      id: numberOf(e.id),
      url: e.url,
      finalUrl: e.url,
      referrer: e.referrer ?? '',
      filename: e.path,
      incognito: false,
      danger: 'safe',
      mime: '',
      startTime: iso(e.startedAt)!,
      ...(e.endedAt ? { endTime: iso(e.endedAt) } : {}),
      ...(e.state === 'progressing' && e.speed > 0 && e.total > 0 ? { estimatedEndTime: iso(Date.now() + ((e.total - e.received) / e.speed) * 1000) } : {}),
      state: done ? 'complete' : stopped ? 'interrupted' : 'in_progress',
      paused: e.state === 'paused',
      canResume: e.state === 'paused' && e.resumable,
      ...(stopped ? { error: e.state === 'cancelled' ? 'USER_CANCELED' : 'NETWORK_FAILED' } : {}),
      bytesReceived: e.received,
      totalBytes: e.total,
      fileSize: done ? e.received : e.total,
      exists: !e.missing,
    };
  }
  type Item = ReturnType<typeof item>;

  function search(q: Record<string, unknown>): Item[] {
    const terms = Array.isArray(q.query) ? q.query.map(String) : [];
    const re = (v: unknown) => (typeof v === 'string' ? new RegExp(v) : null);
    const urlRe = re(q.urlRegex);
    const nameRe = re(q.filenameRegex);
    const time = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? new Date(v).getTime() : undefined);
    const before = time(q.startedBefore);
    const after = time(q.startedAfter);
    let found = deps
      .list()
      .map((e) => ({ e, it: item(e) }))
      .filter(
        ({ e, it }) =>
          (q.id === undefined || it.id === q.id) &&
          (q.url === undefined || it.url === q.url) &&
          (!urlRe || urlRe.test(it.url)) &&
          (q.filename === undefined || it.filename === q.filename) &&
          (!nameRe || nameRe.test(it.filename)) &&
          (q.state === undefined || it.state === q.state) &&
          (q.paused === undefined || it.paused === q.paused) &&
          (q.exists === undefined || it.exists === q.exists) &&
          (q.danger === undefined || q.danger === 'safe') &&
          (before === undefined || e.startedAt < before) &&
          (after === undefined || e.startedAt > after) &&
          terms.every((t) => (t.startsWith('-') ? !`${it.url} ${it.filename}`.includes(t.slice(1)) : `${it.url} ${it.filename}`.includes(t))),
      )
      .map(({ it }) => it);
    const order = Array.isArray(q.orderBy) ? q.orderBy.map(String) : ['-startTime'];
    found.sort((a, b) => {
      for (const key of order) {
        const desc = key.startsWith('-');
        const k = (desc ? key.slice(1) : key) as keyof Item;
        const x = a[k] ?? '';
        const y = b[k] ?? '';
        if (x !== y) return (x < y ? -1 : 1) * (desc ? -1 : 1);
      }
      return 0;
    });
    const limit = num(q.limit) ?? 1000;
    if (limit > 0) found = found.slice(0, limit);
    return found;
  }

  async function download({ ses, args, from }: ApiCall): Promise<number> {
    const o = obj(args[0]);
    const url = str(o.url);
    if (!/^(https?|data|blob):/i.test(url)) throw new Error('Invalid URL');
    const had = new Set(deps.list().map((d) => d.id));
    deps.start(from.page && !from.page.isDestroyed() ? from.page : ses, url, { name: typeof o.filename === 'string' ? o.filename.split(/[\\/]/).pop() : undefined, saveAs: o.saveAs === true });
    for (const end = Date.now() + START_WAIT; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      const made = deps.list().find((d) => !had.has(d.id) && d.url === url);
      if (made) return numberOf(made.id);
    }
    throw new Error('Download failed to start.');
  }

  async function act(action: Action, n: unknown) {
    const why = await deps.act(action, entryOf(n).id);
    if (why) throw new Error(why);
  }

  const perm = { permission: ['downloads'] };
  const apis: Apis = {
    'downloads.download': { ...perm, run: download },
    'downloads.search': { ...perm, run: ({ args }) => search(obj(args[0])) },
    'downloads.pause': { ...perm, run: ({ args }) => act('pause', args[0]) },
    'downloads.resume': { ...perm, run: ({ args }) => act('resume', args[0]) },
    'downloads.cancel': { ...perm, run: ({ args }) => act('cancel', args[0]) },
    'downloads.erase': {
      ...perm,
      run: async ({ args }) => {
        const ids = search(obj(args[0])).map((it) => it.id);
        for (const id of ids) await deps.act('remove', entryOf(id).id);
        return ids;
      },
    },
    'downloads.open': { permission: ['downloads.open'], run: ({ args }) => act('open', args[0]) },
    'downloads.show': { ...perm, run: ({ args }) => act('reveal', args[0]) },
    'downloads.showDefaultFolder': { ...perm, run: () => deps.showFolder() },
    'downloads.removeFile': { ...perm, run: ({ args }) => act('trash', args[0]) },
    'downloads.getFileIcon': {
      ...perm,
      run: ({ args }) => {
        const e = entryOf(args[0]);
        const size = num(obj(args[1]).size);
        return deps.fileIcon(e.path, size === 16 ? 'small' : size === 32 || size === undefined ? 'normal' : 'large');
      },
    },
    'downloads.acceptDanger': { ...perm, run: () => undefined },
    'downloads.setUiOptions': { ...perm, run: () => undefined },
    'downloads.setShelfEnabled': { ...perm, run: () => undefined },
  };

  let last = new Map(deps.list().map((e) => [e.id, item(e)]));
  function changed(list: DownloadEntry[]) {
    const now = new Map(list.map((e) => [e.id, item(e)]));
    for (const [id, it] of now) {
      const was = last.get(id);
      if (!was) {
        deps.emit('downloads.onCreated', [it]);
        continue;
      }
      const delta: Record<string, unknown> = {};
      for (const key of ['url', 'filename', 'state', 'paused', 'canResume', 'error', 'totalBytes', 'fileSize', 'exists', 'endTime'] as const)
        if (was[key as keyof Item] !== it[key as keyof Item]) delta[key] = { previous: was[key as keyof Item], current: it[key as keyof Item] };
      if (Object.keys(delta).length) deps.emit('downloads.onChanged', [{ id: it.id, ...delta }]);
    }
    for (const [id, it] of last) if (!now.has(id)) deps.emit('downloads.onErased', [it.id]);
    last = now;
  }

  return { apis, changed };
}
