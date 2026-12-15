import { describe, expect, it } from 'vitest';
import { IDLE_TIMEOUT_MS, idleBatch, type IdleDeadline } from '@shared/idleBatch';

/** A host whose idle time comes only when the test says so. */
function host() {
  const runs: { run: (d?: IdleDeadline) => void; timeout: number }[] = [];
  return { runs, request: (run: (d?: IdleDeadline) => void, timeout: number) => void runs.push({ run, timeout }) };
}

describe('idleBatch', () => {
  it('does nothing when an item is added: the work waits for idle time', () => {
    const h = host();
    const done: string[] = [];
    const q = idleBatch<string>(h, (x) => done.push(x));
    q.add('a');
    q.add('b');
    expect(done).toEqual([]);
    expect(h.runs).toHaveLength(1); // one pass asked for, however many items
    expect(h.runs[0].timeout).toBe(IDLE_TIMEOUT_MS);
    h.runs[0].run();
    expect(done).toEqual(['a', 'b']);
    expect(q.size()).toBe(0);
  });

  it('works an item once, however often it was queued before its turn', () => {
    const h = host();
    const done: string[] = [];
    const q = idleBatch<string>(h, (x) => done.push(x));
    q.add('a');
    q.add('a');
    q.add('a');
    h.runs[0].run();
    expect(done).toEqual(['a']);
  });

  it('stops when idle time runs out and carries on in the next pass', () => {
    const h = host();
    const done: number[] = [];
    const q = idleBatch<number>(h, (x) => done.push(x));
    for (let i = 0; i < 5; i++) q.add(i);
    let left = 2;
    h.runs[0].run({ timeRemaining: () => (left-- > 0 ? 10 : 0) });
    expect(done).toEqual([0, 1, 2]);
    expect(h.runs).toHaveLength(2);
    h.runs[1].run();
    expect(done).toEqual([0, 1, 2, 3, 4]);
  });

  it('asks for a new pass after the last one ran, and one bad item does not stop the rest', () => {
    const h = host();
    const done: string[] = [];
    const q = idleBatch<string>(h, (x) => {
      if (x === 'bad') throw new Error('no');
      done.push(x);
    });
    q.add('bad');
    q.add('a');
    h.runs[0].run();
    expect(done).toEqual(['a']);
    q.add('b');
    expect(h.runs).toHaveLength(2);
    h.runs[1].run();
    expect(done).toEqual(['a', 'b']);
  });
});
