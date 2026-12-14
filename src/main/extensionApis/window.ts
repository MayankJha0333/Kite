import type { WebContents } from 'electron';
import { READ_CALLS, WRITE_CALLS, type HostEvent } from '../../shared/extensionHost';
import { num, str, type ApiCall, type Apis, type Emit } from './types';

const REPLY_WAIT = 10_000;
const TTS_CALLS = ['tts.speak', 'tts.stop', 'tts.pause', 'tts.resume', 'tts.isSpeaking', 'tts.getVoices'];

export interface WindowApisDeps {
  window(): WebContents;
  emit: Emit;
}

export function createWindowApis(deps: WindowApisDeps) {
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  let seq = 0;

  function ask(name: string, args: unknown[]): Promise<unknown> {
    const n = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(n, { resolve, reject });
      deps.window().send('ext-host-call', { seq: n, name, args });
      setTimeout(() => pending.delete(n) && reject(new Error('Kite’s window did not answer.')), REPLY_WAIT);
    });
  }

  function reply(n: number, r: { value?: unknown; error?: string }) {
    const p = pending.get(n);
    if (!p) return;
    pending.delete(n);
    if (typeof r?.error === 'string') p.reject(new Error(r.error));
    else p.resolve(r?.value);
  }

  const values = new Map<string, unknown>();
  const valueKey = ({ eid }: ApiCall, kind: string, id: unknown, key: unknown) => `${eid}\n${kind}\n${num(id)}\n${str(key)}`;
  const kept = (kind: 'tab' | 'window'): Apis => {
    const K = kind === 'tab' ? 'Tab' : 'Window';
    return {
      [`sessions.set${K}Value`]: { permission: ['sessions'], run: (c) => void values.set(valueKey(c, kind, c.args[0], c.args[1]), JSON.parse(JSON.stringify(c.args[2] ?? null))) },
      [`sessions.get${K}Value`]: { permission: ['sessions'], run: (c) => values.get(valueKey(c, kind, c.args[0], c.args[1])) },
      [`sessions.remove${K}Value`]: { permission: ['sessions'], run: (c) => void values.delete(valueKey(c, kind, c.args[0], c.args[1])) },
    };
  };

  const apis: Apis = {
    ...Object.fromEntries([...READ_CALLS, ...WRITE_CALLS, ...TTS_CALLS, 'search.query', 'fontSettings.getFontList'].map((name) => [name, { permission: [name.split('.')[0]], run: ({ args }: ApiCall) => ask(name, args) }])),
    'sessions.getDevices': { permission: ['sessions'], run: () => [] },
    ...kept('tab'),
    ...kept('window'),
  };

  return { apis, ask, reply, events: (list: HostEvent[]) => list.forEach((e) => deps.emit(e.name, e.args)) };
}
