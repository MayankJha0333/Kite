// chrome.alarms, kept by Kite rather than inside the extension: a background worker is stopped after
// half a minute without work, and its timers with it. Here an alarm goes off on time and wakes the
// worker for onAlarm, and alarms are kept across restarts (one due while Kite was closed goes off at start).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { obj, str, num, type Apis, type Emit } from './types';

export interface Alarm {
  name: string;
  scheduledTime: number;
  periodInMinutes?: number;
}

/** setTimeout's longest wait; a later alarm is waited for in steps. */
const MAX_WAIT = 2 ** 31 - 1;

export function createAlarms(deps: { file: string; emit: Emit; now?: () => number }) {
  const now = deps.now ?? Date.now;
  const alarms = new Map<string, Map<string, Alarm>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const key = (eid: string, name: string) => `${eid}\u0000${name}`;

  try {
    const saved = existsSync(deps.file) ? (JSON.parse(readFileSync(deps.file, 'utf8')) as Record<string, Alarm[]>) : {};
    for (const [eid, list] of Object.entries(saved))
      if (/^[a-p]{32}$/.test(eid) && Array.isArray(list))
        for (const a of list) if (a && typeof a.name === 'string' && typeof a.scheduledTime === 'number') of(eid).set(a.name, { name: a.name, scheduledTime: a.scheduledTime, ...(typeof a.periodInMinutes === 'number' ? { periodInMinutes: a.periodInMinutes } : {}) });
  } catch {}

  function of(eid: string) {
    let m = alarms.get(eid);
    if (!m) alarms.set(eid, (m = new Map()));
    return m;
  }
  function save() {
    const out: Record<string, Alarm[]> = {};
    for (const [eid, m] of alarms) if (m.size) out[eid] = [...m.values()];
    try {
      writeFileSync(deps.file, JSON.stringify(out));
    } catch {}
  }

  function arm(eid: string, alarm: Alarm) {
    const k = key(eid, alarm.name);
    clearTimeout(timers.get(k));
    const wait = Math.max(0, alarm.scheduledTime - now());
    timers.set(
      k,
      setTimeout(() => (wait > MAX_WAIT ? arm(eid, alarm) : ring(eid, alarm.name)), Math.min(wait, MAX_WAIT)),
    );
  }

  function ring(eid: string, name: string) {
    const alarm = alarms.get(eid)?.get(name);
    if (!alarm) return;
    deps.emit('alarms.onAlarm', [{ ...alarm }], eid);
    if (alarm.periodInMinutes) {
      const period = alarm.periodInMinutes * 60_000;
      alarm.scheduledTime += period * (Math.floor(Math.max(0, now() - alarm.scheduledTime) / period) + 1);
      arm(eid, alarm);
    } else {
      alarms.get(eid)?.delete(name);
      timers.delete(key(eid, name));
    }
    save();
  }

  function clear(eid: string, name: string) {
    const had = !!alarms.get(eid)?.delete(name);
    clearTimeout(timers.get(key(eid, name)));
    timers.delete(key(eid, name));
    if (had) save();
    return had;
  }

  function started(eid: string) {
    for (const a of alarms.get(eid)?.values() ?? []) arm(eid, a);
  }
  function forget(eid: string) {
    for (const name of [...(alarms.get(eid)?.keys() ?? [])]) clear(eid, name);
    alarms.delete(eid);
    save();
  }

  const apis: Apis = {
    'alarms.create': {
      permission: ['alarms'],
      run: ({ eid, args }) => {
        const name = typeof args[0] === 'string' ? args[0] : '';
        const info = obj(typeof args[0] === 'string' ? args[1] : args[0]);
        const when = num(info.when);
        const delay = num(info.delayInMinutes);
        const period = num(info.periodInMinutes);
        if (when === undefined && delay === undefined && period === undefined) throw new Error('Must set at least one of when, delayInMinutes, or periodInMinutes.');
        if (when !== undefined && delay !== undefined) throw new Error('Cannot set both when and delayInMinutes.');
        const scheduledTime = when ?? now() + (delay ?? period ?? 0) * 60_000;
        const alarm: Alarm = { name, scheduledTime, ...(period && period > 0 ? { periodInMinutes: period } : {}) };
        of(eid).set(name, alarm);
        arm(eid, alarm);
        save();
      },
    },
    'alarms.get': { permission: ['alarms'], run: ({ eid, args }) => alarms.get(eid)?.get(str(args[0])) ?? undefined },
    'alarms.getAll': { permission: ['alarms'], run: ({ eid }) => [...(alarms.get(eid)?.values() ?? [])] },
    'alarms.clear': { permission: ['alarms'], run: ({ eid, args }) => clear(eid, str(args[0])) },
    'alarms.clearAll': {
      permission: ['alarms'],
      run: ({ eid }) => {
        const names = [...(alarms.get(eid)?.keys() ?? [])];
        for (const n of names) clear(eid, n);
        return names.length > 0;
      },
    },
  };

  return { apis, started, forget };
}
