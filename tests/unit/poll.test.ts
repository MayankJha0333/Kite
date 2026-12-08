import { describe, expect, it } from 'vitest';
import { pollUntil } from '../../src/main/poll';

describe('pollUntil', () => {
  it('is true as soon as the check passes, without waiting the rest of the time', async () => {
    let calls = 0;
    const slept: number[] = [];
    const ok = await pollUntil(() => ++calls === 3, 20_000, 500, async (ms) => void slept.push(ms));
    expect(ok).toBe(true);
    expect(slept).toEqual([500, 500]);
  });

  it('is false when the answer never comes', async () => {
    let slept = 0;
    const ok = await pollUntil(() => false, 2000, 500, async (ms) => void (slept += ms));
    expect(ok).toBe(false);
    expect(slept).toBe(2000);
  });
});
