import { describe, expect, it } from 'vitest';
import { claudeSpace, deleteSpace, ensureClaudeSpace, inClaudeSpace } from '@shared/spaces';
import { newTab } from '@shared/ops';
import { keepAwake, sleepAllBut } from '@shared/sleep';
import { fresh, run, T0 } from './helpers';

describe('Claude Space', () => {
  it('is made once, isolated, never archived, and does not take you there', () => {
    let s = fresh();
    const home = s.activeSpaceId;
    let a: string, b: string;
    [s, a] = run(s, (d) => ensureClaudeSpace(d));
    [s, b] = run(s, (d) => ensureClaudeSpace(d));
    expect(b).toBe(a);
    expect(s.spaces.filter((x) => x.claude)).toHaveLength(1);
    expect(claudeSpace(s)).toMatchObject({ name: 'Claude', icon: '✳', isolated: true, archiveAfterMs: null });
    expect(s.activeSpaceId).toBe(home);
  });

  it('is gone with its Space, and a new one can be made after', () => {
    let s = fresh();
    let id: string;
    [s, id] = run(s, (d) => ensureClaudeSpace(d));
    [s] = run(s, (d) => deleteSpace(d, id, T0));
    expect(claudeSpace(s)).toBeUndefined();
    [s, id] = run(s, (d) => ensureClaudeSpace(d));
    expect(claudeSpace(s)?.id).toBe(id);
  });

  it('its tabs never sleep, by the limit or by "free up memory"', () => {
    let s = fresh();
    let claudeId: string;
    [s, claudeId] = run(s, (d) => ensureClaudeSpace(d));
    let c: string, h: string;
    [s, c] = run(s, (d) => newTab(d, { url: 'https://c.test/', now: T0, spaceId: claudeId, activate: false }));
    [s, h] = run(s, (d) => newTab(d, { url: 'https://h.test/', now: T0 }));
    expect(inClaudeSpace(s, c)).toBe(true);
    expect(inClaudeSpace(s, h)).toBe(false);
    const keep = (x: string) => inClaudeSpace(s, x);
    let loaded: string[] = [];
    for (const id of [c, 'a', 'b', 'd', 'e']) loaded = keepAwake(loaded, id, 2, keep);
    expect(loaded).toContain(c);
    expect(sleepAllBut([c, h], keep)).toEqual([c]);
  });
});
