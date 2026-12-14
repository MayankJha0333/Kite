import { BrowserWindow, type Session, type WebContents } from 'electron';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { groupNumber, moved, type ModelTab, type TabAction, type TabModel } from '../../shared/extensionTabs';
import { num, obj, str, type ApiCall, type Apis, type Emit } from './types';

type Tab = Record<string, unknown> & { id: number; index: number; windowId: number };

export interface TabsDeps {
  emit: Emit;
  pageOf(kiteId: string): WebContents | null;
  kiteIdOf(wcId: number): string | undefined;
  details(wc: WebContents): Record<string, unknown> | undefined;
  store(ses: Session): { tabs: Set<WebContents>; lastFocusedWindowId?: number } | undefined;
  changed(wc: WebContents): void;
  session(partition: string): Session | undefined;
}

const NONE = -1;
const ANSWER_WAIT = 2000;
const SLEEPING_TAB_ID_BASE = 2 ** 30;

export function createTabs(deps: TabsDeps) {
  const windows = new Map<number, { host: WebContents; windowId: number; model: TabModel }>();
  const sleeping = new Map<string, number>();
  let nextSleeping = SLEEPING_TAB_ID_BASE;
  const sleepingId = (kiteId: string) => {
    let n = sleeping.get(kiteId);
    if (n === undefined) sleeping.set(kiteId, (n = nextSleeping++));
    return n;
  };
  const waiting = new Map<number, (() => void)[]>();

  function strip(ses: Session) {
    const out: { tab: ModelTab | null; page: WebContents | null; index: number; windowId: number; active: boolean; host: WebContents | null }[] = [];
    const seen = new Set<number>();
    for (const w of windows.values()) {
      let index = 0;
      for (const tab of w.model.tabs) {
        if (deps.session(tab.partition) !== ses) continue;
        const page = deps.pageOf(tab.id);
        if (page) seen.add(page.id);
        out.push({ tab, page, index: index++, windowId: w.windowId, active: w.model.active === tab.id, host: w.host });
      }
    }
    for (const page of deps.store(ses)?.tabs ?? []) {
      if (page.isDestroyed() || seen.has(page.id)) continue;
      const d = deps.details(page);
      out.push({ tab: null, page, index: 0, windowId: num(d?.windowId) ?? NONE, active: d?.active === true, host: null });
    }
    return out;
  }
  type Entry = ReturnType<typeof strip>[number];

  const groupOf = (tab: ModelTab | null) => (tab?.folder ? groupNumber(tab.folder) : NONE);

  function toTab(e: Entry): Tab {
    const base = e.page && !e.page.isDestroyed() ? deps.details(e.page) : undefined;
    const known = { index: e.index, windowId: e.windowId, active: e.active, highlighted: e.active, selected: e.active };
    if (base) return { ...base, ...(e.tab ? { ...known, pinned: e.tab.pinned, groupId: groupOf(e.tab) } : {}) } as Tab;
    const t = e.tab!;
    return {
      id: sleepingId(t.id),
      ...known,
      pinned: t.pinned,
      groupId: groupOf(t),
      url: t.url,
      title: t.title,
      favIconUrl: t.favicon,
      status: 'unloaded',
      discarded: true,
      autoDiscardable: true,
      frozen: false,
      audible: false,
      mutedInfo: { muted: false },
      incognito: false,
    };
  }

  const idOf = (e: Entry) => (e.page ? e.page.id : sleepingId(e.tab!.id));
  function find(ses: Session, tabId: unknown): Entry {
    const e = typeof tabId === 'number' ? strip(ses).find((x) => idOf(x) === tabId || (x.tab && sleeping.get(x.tab.id) === tabId)) : undefined;
    if (!e) throw new Error(`No tab with id: ${String(tabId)}.`);
    return e;
  }
  const findById = (ses: Session, tabId: number) => toTab(find(ses, tabId));

  function currentWindow({ ses, from }: ApiCall): number {
    const page = from.page;
    if (page && !page.isDestroyed()) {
      const mine = strip(ses).find((e) => e.page?.id === page.id);
      if (mine) return mine.windowId;
    }
    return deps.store(ses)?.lastFocusedWindowId ?? [...windows.values()][0]?.windowId ?? NONE;
  }

  function act(e: Entry, action: TabAction): Promise<void> {
    if (!e.host || e.host.isDestroyed()) throw new Error('Kite cannot do that to this tab.');
    const host = e.host;
    return new Promise((resolve) => {
      const list = waiting.get(host.id) ?? [];
      list.push(resolve);
      waiting.set(host.id, list);
      host.send('ext-tab-action', action);
      setTimeout(resolve, ANSWER_WAIT);
    });
  }

  async function until(ok: () => boolean) {
    for (const end = Date.now() + ANSWER_WAIT; !ok() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
  }

  function kiteIds(ses: Session, ids: unknown): { entries: Entry[]; ids: string[] } {
    const list = (Array.isArray(ids) ? ids : [ids]).map((i) => find(ses, i));
    if (list.some((e) => !e.tab)) throw new Error('Kite cannot do that to a tab outside its sidebar.');
    return { entries: list, ids: list.map((e) => e.tab!.id) };
  }

  const matches = (pattern: string, url: string) => {
    if (pattern === '<all_urls>') return /^(https?|wss?|ftp|file):/.test(url);
    const m = /^(\*|[a-z-]+):\/\/(\*|\*\.[^/*]+|[^/*]*)(\/.*)$/.exec(pattern);
    if (!m) return false;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    const scheme = u.protocol.slice(0, -1);
    if (m[1] === '*' ? !['http', 'https'].includes(scheme) : m[1] !== scheme) return false;
    if (m[2] !== '*' && !(m[2].startsWith('*.') ? u.hostname === m[2].slice(2) || u.hostname.endsWith(m[2].slice(1)) : u.hostname === m[2])) return false;
    const glob = (g: string) => new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    return glob(m[3]).test(u.pathname + u.search);
  };
  const titleMatches = (pattern: string, title: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i').test(title);

  function query(call: ApiCall): Tab[] {
    const q = obj(call.args[0]);
    const current = q.currentWindow === true || q.lastFocusedWindow === true || q.windowId === -2 ? currentWindow(call) : undefined;
    const notCurrent = q.currentWindow === false || q.lastFocusedWindow === false ? currentWindow(call) : undefined;
    const same = (key: string, v: unknown) => q[key] === undefined || q[key] === v;
    const urls = q.url === undefined ? null : (Array.isArray(q.url) ? q.url : [q.url]).map(String);
    return strip(call.ses)
      .map(toTab)
      .filter(
        (t) =>
          (current === undefined || t.windowId === current) &&
          (notCurrent === undefined || t.windowId !== notCurrent) &&
          (typeof q.windowId !== 'number' || q.windowId < 0 || t.windowId === q.windowId) &&
          (q.windowType === undefined || q.windowType === 'normal') &&
          ['active', 'pinned', 'audible', 'highlighted', 'discarded', 'autoDiscardable', 'frozen', 'groupId', 'status', 'index'].every((k) => same(k, t[k])) &&
          (q.muted === undefined || q.muted === (t.mutedInfo as { muted?: boolean } | undefined)?.muted) &&
          (typeof q.title !== 'string' || titleMatches(q.title, str(t.title))) &&
          (!urls || urls.some((p) => matches(p, str(t.url)))),
      );
  }

  function current(ses: Session, kiteId: string): Tab {
    const e = strip(ses).find((x) => x.tab?.id === kiteId);
    if (!e) throw new Error('The tab was closed.');
    return toTab(e);
  }

  async function update({ ses, eid, args }: ApiCall): Promise<Tab> {
    const [first, second] = args;
    const props = obj(typeof first === 'number' ? second : first);
    const tabs = strip(ses);
    const e = typeof first === 'number' ? find(ses, first) : tabs.find((x) => x.active && x.windowId === (deps.store(ses)?.lastFocusedWindowId ?? x.windowId));
    if (!e) throw new Error('No tab is active.');
    const page = e.page;
    if (typeof props.url === 'string') {
      const url = new URL(props.url, `chrome-extension://${eid}/`).href;
      if (/^javascript:/i.test(url)) throw new Error('Cannot navigate to a javascript: URL.');
      if (page) await page.loadURL(url).catch(() => undefined);
      else await act(e, { kind: 'navigate', id: e.tab!.id, url });
    }
    if (typeof props.muted === 'boolean' && page) page.setAudioMuted(props.muted);
    if ((props.active === true || props.highlighted === true) && e.tab) {
      await act(e, { kind: 'activate', id: e.tab.id });
      await until(() => !!deps.pageOf(e.tab!.id));
    }
    if (typeof props.pinned === 'boolean' && e.tab) await act(e, { kind: 'pin', id: e.tab.id, pinned: props.pinned });
    return e.tab ? current(ses, e.tab.id) : toTab(e);
  }

  async function remove({ ses, args }: ApiCall) {
    const { entries, ids } = kiteIds(ses, args[0]);
    await act(entries[0], { kind: 'close', ids });
  }

  async function move({ ses, args }: ApiCall) {
    const props = obj(args[1]);
    const index = num(props.index);
    if (index === undefined) throw new Error('Moving a tab needs an index.');
    const { entries, ids } = kiteIds(ses, args[0]);
    const rest = strip(ses).filter((e) => e.tab && e.windowId === entries[0].windowId && !ids.includes(e.tab.id));
    const before = index < 0 || index >= rest.length ? null : rest[index].tab!.id;
    await act(entries[0], { kind: 'move', ids, before });
    const moved = ids.map((id) => current(ses, id));
    return Array.isArray(args[0]) ? moved : moved[0];
  }

  async function duplicate({ ses, args }: ApiCall) {
    const { entries, ids } = kiteIds(ses, args[0]);
    const had = new Set(strip(ses).map((e) => e.tab?.id));
    await act(entries[0], { kind: 'duplicate', id: ids[0] });
    const made = strip(ses).find((e) => e.tab && !had.has(e.tab.id))?.tab;
    if (!made) return undefined;
    await until(() => !!deps.pageOf(made.id));
    return current(ses, made.id);
  }

  async function highlight(call: ApiCall) {
    const info = obj(call.args[0]);
    const windowId = num(info.windowId) ?? currentWindow(call);
    const indexes = (Array.isArray(info.tabs) ? info.tabs : [info.tabs]).filter((i): i is number => typeof i === 'number');
    const inWindow = strip(call.ses).filter((e) => e.windowId === windowId);
    const first = inWindow[indexes[0] ?? NONE];
    if (!first) throw new Error(`No tab at index: ${String(indexes[0])}.`);
    if (first.tab) await act(first, { kind: 'activate', id: first.tab.id });
    return { id: windowId, focused: true, incognito: false, alwaysOnTop: false, type: 'normal', state: 'normal', tabs: query({ ...call, args: [{ windowId }] }) };
  }

  async function discard({ ses, args }: ApiCall) {
    const e = typeof args[0] === 'number' ? find(ses, args[0]) : strip(ses).find((x) => !x.active && x.page && x.tab);
    if (!e?.tab) return undefined;
    if (e.active) throw new Error('Cannot discard the tab on screen.');
    await act(e, { kind: 'discard', id: e.tab.id });
    await until(() => !deps.pageOf(e.tab!.id));
    return current(ses, e.tab.id);
  }

  function shown(call: ApiCall, windowId: unknown): Entry | undefined {
    const win = typeof windowId === 'number' && windowId >= 0 ? windowId : currentWindow(call);
    return strip(call.ses).find((x) => x.windowId === win && x.active);
  }

  async function captureVisibleTab(call: ApiCall) {
    const m = call.ses.extensions.getExtension(call.eid)?.manifest as { permissions?: string[]; host_permissions?: string[] } | undefined;
    const granted = [...(m?.permissions ?? []), ...(m?.host_permissions ?? [])];
    if (!granted.includes('<all_urls>') && !granted.includes('activeTab')) throw new Error("Either the '<all_urls>' or 'activeTab' permission is required.");
    const [a, b] = call.args;
    const opts = obj(typeof a === 'number' || a === null ? b : a);
    const page = shown(call, a)?.page;
    if (!page || page.isDestroyed()) throw new Error('No active tab to capture.');
    const image = await page.capturePage();
    if (opts.format === 'png') return image.toDataURL();
    return `data:image/jpeg;base64,${image.toJPEG(num(opts.quality) ?? 92).toString('base64')}`;
  }

  async function detectLanguage(call: ApiCall) {
    const e = typeof call.args[0] === 'number' ? find(call.ses, call.args[0]) : shown(call, undefined);
    if (!e?.page || e.page.isDestroyed()) return 'und';
    const lang = String(await e.page.executeJavaScript('document.documentElement.lang || ""').catch(() => '')).trim();
    if (!lang) return 'und';
    const [primary, region] = lang.split(/[-_]/);
    return primary.toLowerCase() === 'zh' && region ? `zh-${region.toUpperCase()}` : primary.toLowerCase();
  }

  async function saveAsMHTML({ ses, args }: ApiCall) {
    const page = find(ses, obj(args[0]).tabId).page;
    if (!page || page.isDestroyed()) throw new Error('The tab is asleep: open it first.');
    const dir = await mkdtemp(join(tmpdir(), 'kite-mhtml-'));
    try {
      const file = join(dir, 'page.mhtml');
      await page.savePage(file, 'MHTML');
      return (await readFile(file)).toString('base64');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }


  function groups(ses: Session) {
    const out: { id: number; folder: string; title: string; collapsed: boolean; windowId: number; host: WebContents }[] = [];
    for (const w of windows.values())
      for (const g of w.model.groups) if (deps.session(g.partition) === ses) out.push({ id: groupNumber(g.id), folder: g.id, title: g.title, collapsed: g.collapsed, windowId: w.windowId, host: w.host });
    return out;
  }
  const toGroup = (g: ReturnType<typeof groups>[number]) => ({ id: g.id, title: g.title, collapsed: g.collapsed, color: 'grey', windowId: g.windowId });
  function group(ses: Session, groupId: unknown) {
    const g = groups(ses).find((x) => x.id === groupId);
    if (!g) throw new Error(`No group with id: ${String(groupId)}.`);
    return g;
  }

  async function groupTabs({ ses, args }: ApiCall): Promise<number> {
    const o = obj(args[0]);
    const { entries, ids } = kiteIds(ses, o.tabIds);
    const into = o.groupId === undefined ? null : group(ses, o.groupId).folder;
    const had = new Set(groups(ses).map((g) => g.folder));
    await act(entries[0], { kind: 'group', ids, folder: into });
    const folder = into ?? groups(ses).find((g) => !had.has(g.folder))?.folder;
    if (!folder) throw new Error('Kite could not group those tabs.');
    return groupNumber(folder);
  }

  async function ungroupTabs({ ses, args }: ApiCall) {
    const { entries, ids } = kiteIds(ses, args[0]);
    await act(entries[0], { kind: 'ungroup', ids });
  }

  async function updateGroup({ ses, args }: ApiCall) {
    const g = group(ses, args[0]);
    const props = obj(args[1]);
    await act({ tab: null, page: null, index: 0, windowId: g.windowId, active: false, host: g.host }, { kind: 'folder', id: g.folder, title: typeof props.title === 'string' ? props.title : undefined, collapsed: typeof props.collapsed === 'boolean' ? props.collapsed : undefined });
    return toGroup(group(ses, args[0]));
  }

  async function moveGroup({ ses, args }: ApiCall) {
    const g = group(ses, args[0]);
    const index = num(obj(args[1]).index) ?? NONE;
    const rest = strip(ses).filter((e) => e.tab && e.windowId === g.windowId && e.tab.folder !== g.folder);
    const before = index < 0 || index >= rest.length ? null : rest[index].tab!.id;
    await act({ tab: null, page: null, index: 0, windowId: g.windowId, active: false, host: g.host }, { kind: 'move', ids: [g.folder], before });
    return toGroup(group(ses, args[0]));
  }


  function push(host: WebContents, model: TabModel) {
    const windowId = BrowserWindow.fromWebContents(host)?.id ?? NONE;
    const before = windows.get(host.id);
    windows.set(host.id, { host, windowId, model });
    if (!before) host.once('destroyed', () => windows.delete(host.id));
    for (const resolve of waiting.get(host.id) ?? []) resolve();
    waiting.delete(host.id);
    if (before) changes(before.model, model, windowId);
  }

  function changes(was: TabModel, now: TabModel, windowId: number) {
    const ids = (m: TabModel) => m.tabs.map((t) => t.id);
    const idNow = (kiteId: string) => deps.pageOf(kiteId)?.id ?? sleepingId(kiteId);
    for (const t of was.tabs)
      if (!now.tabs.some((x) => x.id === t.id) && !deps.pageOf(t.id)) {
        deps.emit('tabs.onRemoved', [sleepingId(t.id), { windowId, isWindowClosing: false }]);
        sleeping.delete(t.id);
      }
    const old = ids(was).filter((id) => now.tabs.some((t) => t.id === id));
    const fresh = ids(now).filter((id) => was.tabs.some((t) => t.id === id));
    for (const id of moved(old, fresh)) deps.emit('tabs.onMoved', [idNow(id), { windowId, fromIndex: ids(was).indexOf(id), toIndex: ids(now).indexOf(id) }]);
    for (const t of now.tabs) {
      const p = was.tabs.find((x) => x.id === t.id);
      const page = deps.pageOf(t.id);
      if (p && page && (p.pinned !== t.pinned || p.folder !== t.folder || ids(was).indexOf(t.id) !== ids(now).indexOf(t.id))) deps.changed(page);
    }
    if (now.active && now.active !== was.active) deps.emit('tabs.onHighlighted', [{ windowId, tabIds: [idNow(now.active)] }]);
    const group = (g: TabModel['groups'][number]) => ({ id: groupNumber(g.id), title: g.title, collapsed: g.collapsed, color: 'grey', windowId });
    for (const g of now.groups) {
      const p = was.groups.find((x) => x.id === g.id);
      if (!p) deps.emit('tabGroups.onCreated', [group(g)]);
      else if (p.title !== g.title || p.collapsed !== g.collapsed) deps.emit('tabGroups.onUpdated', [group(g)]);
    }
    for (const g of was.groups) if (!now.groups.some((x) => x.id === g.id)) deps.emit('tabGroups.onRemoved', [group(g)]);
  }

  function assign(details: Record<string, unknown>, wc: WebContents) {
    const kiteId = deps.kiteIdOf(wc.id);
    if (!kiteId) return;
    for (const w of windows.values()) {
      const tabs = w.model.tabs.filter((t) => deps.session(t.partition) === wc.session);
      const index = tabs.findIndex((t) => t.id === kiteId);
      if (index < 0) continue;
      Object.assign(details, { index, pinned: tabs[index].pinned, groupId: groupOf(tabs[index]), windowId: w.windowId });
      return;
    }
  }

  const apis: Apis = {
    'tabs.query': { run: query },
    'tabs.get': { run: ({ ses, args }) => findById(ses, args[0] as number) },
    'tabs.update': { run: update },
    'tabs.remove': { run: remove },
    'tabs.move': { run: move },
    'tabs.duplicate': { run: duplicate },
    'tabs.highlight': { run: highlight },
    'tabs.discard': { run: discard },
    'tabs.group': { run: groupTabs },
    'tabs.ungroup': { run: ungroupTabs },
    'tabs.captureVisibleTab': { run: captureVisibleTab },
    'pageCapture.saveAsMHTML': { permission: ['pageCapture'], run: saveAsMHTML },
    'tabs.detectLanguage': { run: detectLanguage },
    'tabGroups.get': { permission: ['tabGroups'], run: ({ ses, args }) => toGroup(group(ses, args[0])) },
    'tabGroups.query': {
      permission: ['tabGroups'],
      run: (call) => {
        const q = obj(call.args[0]);
        const win = q.windowId === -2 ? currentWindow(call) : num(q.windowId);
        return groups(call.ses)
          .filter((g) => (win === undefined || g.windowId === win) && (typeof q.title !== 'string' || titleMatches(q.title, g.title)) && (q.collapsed === undefined || q.collapsed === g.collapsed) && (q.color === undefined || q.color === 'grey'))
          .map(toGroup);
      },
    },
    'tabGroups.update': { permission: ['tabGroups'], run: updateGroup },
    'tabGroups.move': { permission: ['tabGroups'], run: moveGroup },
  };

  const pageFor = (ses: Session, tabId: unknown) => find(ses, tabId).page;
  const awake = (ses: Session) => strip(ses).flatMap((e) => (e.page && !e.page.isDestroyed() ? [{ tab: toTab(e), page: e.page }] : []));

  return { apis, push, assign, pageFor, awake };
}
