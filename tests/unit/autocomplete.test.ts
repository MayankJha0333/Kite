import { describe, expect, it } from 'vitest';
import { completeAddress, inlineCompletion, type CompletionCandidate } from '@shared/autocomplete';
import { newTab, recordVisit } from '@shared/ops';
import { makeSpace } from '@shared/defaults';
import { fresh, run, T0 } from './helpers';

const NOW = Date.UTC(2026, 10, 1);
const site = (url: string, visits = 1, ageDays = 0, boost = 0): CompletionCandidate => ({ url, visits, lastVisitAt: NOW - ageDays * 86_400_000, boost });
const complete = (typed: string, ...list: CompletionCandidate[]) => inlineCompletion(typed, [list], NOW);

describe('inlineCompletion', () => {
  it('completes a host from its beginning and keeps what was typed', () => {
    expect(complete('git', site('https://github.com/anthropics'))).toBe('github.com');
    expect(complete('Git', site('https://github.com/'))).toBe('Github.com');
    expect(complete('github.c', site('https://github.com/'))).toBe('github.com');
  });

  it('ignores www. on both sides', () => {
    expect(complete('git', site('https://www.github.com/'))).toBe('github.com');
    expect(complete('www.git', site('https://github.com/'))).toBe('www.github.com');
    expect(complete('www.git', site('https://www.github.com/'))).toBe('www.github.com');
  });

  it('never completes the middle of a word, nor nothing, nor a finished host', () => {
    expect(complete('hub', site('https://github.com/'))).toBeNull();
    expect(complete('', site('https://github.com/'))).toBeNull();
    expect(complete('www.', site('https://github.com/'))).toBeNull();
    expect(complete('github.com', site('https://github.com/'))).toBeNull();
    expect(complete('https://', site('https://github.com/'))).toBeNull();
  });

  it('does not complete search-like input with spaces', () => {
    expect(complete('git hub', site('https://github.com/'))).toBeNull();
    expect(complete('git ', site('https://github.com/'))).toBeNull();
  });

  it('keeps a typed scheme and completes the host after it', () => {
    expect(complete('https://git', site('https://github.com/x'))).toBe('https://github.com');
    expect(complete('http://loc', site('http://localhost:3000/app'))).toBe('http://localhost:3000');
  });

  it('once the text has a path, completes one folder at a time and never into the query', () => {
    const gh = site('https://github.com/anthropics/claude-code?tab=readme#top');
    expect(complete('github.com/an', gh)).toBe('github.com/anthropics/');
    expect(complete('github.com/anthropics/cl', gh)).toBe('github.com/anthropics/claude-code');
    expect(complete('github.com/anthropics/claude-code', gh)).toBeNull();
    expect(complete('github.com/anthropics/claude-code?t', gh)).toBeNull();
    expect(complete('github.com/b', gh)).toBeNull();
    expect(complete('www.github.com/an', gh)).toBe('www.github.com/anthropics/');
  });

  it('an address typed in full opens as typed, not a longer one with a query', () => {
    expect(complete('http://localhost:4000/cookie', site('http://localhost:4000/cookie?set'))).toBeNull();
  });

  it('skips pages that are not http(s) and addresses with a login in them', () => {
    expect(complete('kit', site('kite://newtab'), site('file:///kite.html'))).toBeNull();
    expect(complete('us', site('https://user:pw@example.com/'))).toBeNull();
  });

  it('ranks by visits, then recency, and lets a Favorite or open tab win a near tie', () => {
    expect(complete('g', site('https://github.com/', 5), site('https://gitlab.com/', 50))).toBe('gitlab.com');
    expect(complete('g', site('https://github.com/', 10, 0), site('https://gitlab.com/', 10, 90))).toBe('github.com');
    expect(complete('g', site('https://github.com/', 3), site('https://gitlab.com/', 3, 0, 4))).toBe('gitlab.com');
  });

  it('adds up the visits of every page of a host', () => {
    const pages = [1, 2, 3, 4, 5, 6].map((i) => site(`https://gitlab.com/p/${i}`, 2));
    expect(complete('g', ...pages, site('https://github.com/', 8))).toBe('gitlab.com');
  });

  it('is stable when two sites tie', () => {
    expect(complete('g', site('https://gitlab.com/'), site('https://git.io/'))).toBe('git.io');
  });

  it('completes 10,000 history entries in well under 5 ms', () => {
    const history = Array.from({ length: 10_000 }, (_, i) => site(`https://site${i % 997}.example${i % 7}.com/page/${i}?q=${i}`, (i % 9) + 1, i % 60));
    history.push(site('https://github.com/', 40));
    inlineCompletion('gi', [history], NOW); // warm up
    const runs = 20;
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) expect(inlineCompletion('gi', [history], NOW)).toBe('github.com');
    for (let i = 0; i < runs; i++) inlineCompletion('site5', [history], NOW);
    expect((performance.now() - t0) / (runs * 2)).toBeLessThan(5);
  });
});

describe('completeAddress', () => {
  it('draws on history, open tabs and Favorites', () => {
    let s = run(fresh(), (d) => recordVisit(d, 'https://example.org/', 'Example', T0))[0];
    expect(completeAddress(s, 'exa', T0)).toBe('example.org');
    s = run(s, (d) => void newTab(d, { url: 'https://zebra.dev/', title: 'Zebra', now: T0 }))[0];
    expect(completeAddress(s, 'zeb', T0)).toBe('zebra.dev');
    s = run(s, (d) => void newTab(d, { url: 'https://zinc.io/', title: 'Zinc', now: T0, list: 'favorites', activate: false }))[0];
    expect(completeAddress(s, 'z', T0)).toBe('zinc.io');
    // A Favorite of any Space counts, not only the open one.
    s = run(s, (d) => void d.spaces.push(makeSpace('Two', '2')))[0];
    s = run(s, (d) => void (d.activeSpaceId = d.spaces[1].id))[0];
    expect(completeAddress(s, 'z', T0)).toBe('zinc.io');
  });
});
