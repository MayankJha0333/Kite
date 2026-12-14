import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAlarms } from '../../src/main/extensionApis/alarms';

afterEach(() => vi.useRealTimers());

describe('chrome.alarms', () => {
  it('a repeating alarm that goes off late keeps its schedule, as Chrome’s does', async () => {
    vi.useFakeTimers();
    let clock = 1_000_000;
    const fired: number[] = [];
    const alarms = createAlarms({ file: join(mkdtempSync(join(tmpdir(), 'kite-alarms-')), 'a.json'), now: () => clock, emit: (_n, args) => fired.push((args[0] as { scheduledTime: number }).scheduledTime) });
    const call = (name: string, ...args: unknown[]) => alarms.apis[name].run({ eid: 'e', args } as never);
    await call('alarms.create', 'tick', { when: clock + 60_000, periodInMinutes: 1 });
    // The computer slept: the first ring comes 2.5 periods late.
    clock += 60_000 + 150_000;
    vi.advanceTimersByTime(60_000);
    expect(fired).toEqual([1_060_000]);
    expect((await call('alarms.get', 'tick')) as { scheduledTime: number }).toMatchObject({ scheduledTime: 1_240_000 });
  });
});
