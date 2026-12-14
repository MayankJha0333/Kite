import type { Session, WebContents } from 'electron';
import { obj, str, type ApiCall, type Apis, type Emit } from './types';

export interface DebuggerDeps {
  emit: Emit;
  pageFor(ses: Session, tabId: unknown): WebContents | null;
  awake(ses: Session): { tab: { id: number; title?: unknown; url?: unknown }; page: WebContents }[];
}

interface Attachment {
  eid: string;
  tabId: number;
  page: WebContents;
  own: boolean;
  stop(): void;
}

export function createDebugger(deps: DebuggerDeps) {
  const attached = new Map<number, Attachment>();

  function target(ses: Session, args: unknown[]): { tabId: number; page: WebContents } {
    const t = obj(args[0]);
    if (typeof t.tabId !== 'number') throw new Error('Kite can debug tabs only: give a tabId.');
    const page = deps.pageFor(ses, t.tabId);
    if (!page || page.isDestroyed()) throw new Error(`Cannot access a sleeping tab: open tab ${t.tabId} first.`);
    return { tabId: t.tabId, page };
  }

  function mine({ ses, eid, args }: ApiCall): WebContents {
    const { tabId, page } = target(ses, args);
    if (attached.get(page.id)?.eid !== eid) throw new Error(`Debugger is not attached to the tab with id: ${tabId}.`);
    return page;
  }

  function release(pageId: number, why: string | null) {
    const a = attached.get(pageId);
    if (!a) return;
    attached.delete(pageId);
    a.stop();
    if (a.own && !a.page.isDestroyed() && a.page.debugger.isAttached()) a.page.debugger.detach();
    if (why) deps.emit('debugger.onDetach', [{ tabId: a.tabId }, why], a.eid);
  }

  function attach({ ses, eid, args }: ApiCall) {
    const { tabId, page } = target(ses, args);
    if (attached.has(page.id)) throw new Error(`Another debugger is already attached to the tab with id: ${tabId}.`);
    const own = !page.debugger.isAttached();
    if (own) page.debugger.attach(str(args[1]) || '1.3');
    const onMessage = (_e: unknown, method: string, params: unknown) => deps.emit('debugger.onEvent', [{ tabId }, method, params], eid);
    const onDetach = () => release(page.id, 'canceled_by_user');
    const onGone = () => release(page.id, 'target_closed');
    page.debugger.on('message', onMessage);
    page.debugger.on('detach', onDetach);
    page.once('destroyed', onGone);
    attached.set(page.id, {
      eid,
      tabId,
      page,
      own,
      stop: () => {
        page.debugger.off('message', onMessage);
        page.debugger.off('detach', onDetach);
        if (!page.isDestroyed()) page.off('destroyed', onGone);
      },
    });
  }

  const apis: Apis = {
    'debugger.attach': { permission: ['debugger'], run: attach },
    'debugger.detach': {
      permission: ['debugger'],
      run: (c) => release(mine(c).id, null),
    },
    'debugger.sendCommand': {
      permission: ['debugger'],
      run: (c) => mine(c).debugger.sendCommand(str(c.args[1]), obj(c.args[2])),
    },
    'debugger.getTargets': {
      permission: ['debugger'],
      run: ({ ses }) => deps.awake(ses).map(({ tab, page }) => ({ type: 'page', id: String(page.id), tabId: tab.id, title: str(tab.title), url: str(tab.url), attached: attached.has(page.id) || page.debugger.isAttached() })),
    },
  };

  function unloaded(eid: string) {
    for (const [pageId, a] of [...attached]) if (a.eid === eid) release(pageId, null);
  }

  return { apis, unloaded };
}
