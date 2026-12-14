// Electron clears site storage whole or per origin, not by age: a "since" applies to history and
// downloads only.

import type { Session } from 'electron';
import { num, obj, type ApiCall, type Apis } from './types';

const STORAGES: Record<string, string> = {
  cookies: 'cookies',
  localStorage: 'localstorage',
  indexedDB: 'indexdb',
  serviceWorkers: 'serviceworkers',
  cacheStorage: 'cachestorage',
  fileSystems: 'filesystem',
  webSQL: 'websql',
};
const OTHER = ['appcache', 'cache', 'downloads', 'formData', 'history', 'passwords', 'pluginData'];
const ALL = [...Object.keys(STORAGES), ...OTHER];

export interface BrowsingDataDeps {
  sessions(): Session[];
  history(since: number): Promise<unknown>;
  downloads(since: number): Promise<void>;
}

export function createBrowsingData(deps: BrowsingDataDeps) {
  async function remove(options: Record<string, unknown>, what: Record<string, unknown>) {
    const since = num(options.since) ?? 0;
    const origins = Array.isArray(options.origins) ? options.origins.map(String) : null;
    const storages = Object.keys(STORAGES).filter((k) => what[k] === true).map((k) => STORAGES[k]);
    for (const ses of deps.sessions()) {
      if (storages.length) {
        if (origins) for (const origin of origins) await ses.clearStorageData({ origin, storages: storages as never });
        else await ses.clearStorageData({ storages: storages as never });
      }
      if (what.cache === true || what.appcache === true) await ses.clearCache();
    }
    if (what.history === true) await deps.history(since);
    if (what.downloads === true) await deps.downloads(since);
  }

  const one = (kind: string) => ({ permission: ['browsingData'], run: ({ args }: ApiCall) => remove(obj(args[0]), { [kind]: true }) });
  const apis: Apis = {
    'browsingData.remove': { permission: ['browsingData'], run: ({ args }) => remove(obj(args[0]), obj(args[1])) },
    'browsingData.settings': {
      permission: ['browsingData'],
      run: () => ({ options: { since: 0 }, dataToRemove: Object.fromEntries(ALL.map((k) => [k, false])), dataRemovalPermitted: Object.fromEntries(ALL.map((k) => [k, true])) }),
    },
    ...Object.fromEntries(ALL.map((k) => [`browsingData.remove${k[0].toUpperCase()}${k.slice(1)}`, one(k)])),
  };

  return { apis };
}
