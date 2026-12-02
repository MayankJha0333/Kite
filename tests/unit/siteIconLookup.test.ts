// Finding a site's icon: what wins, and how long a slow or dead site may hold things up.
import { describe, expect, it } from 'vitest';
import { findSiteIcon, type IconFetch } from '../../src/main/siteIcons';

const fast = { totalMs: 300, graceMs: 60, twinAfterMs: 120 };
const html = (head: string) => new Response(`<html><head>${head}</head><body></body></html>`, { headers: { 'content-type': 'text/html' } });
const image = () => new Response('x', { headers: { 'content-type': 'image/x-icon' } });
const missing = () => new Response('no', { status: 404, headers: { 'content-type': 'text/html' } });
const after = <T>(ms: number, v: () => T, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => resolve(v()), ms);
    signal.addEventListener('abort', () => (clearTimeout(t), reject(new Error('aborted'))));
  });
const never = (signal: AbortSignal) => new Promise<Response>((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));

describe('finding a site icon', () => {
  it("prefers the page's declared icon even when /favicon.ico answers first", async () => {
    const fetch: IconFetch = (url, _k, signal) => (url.endsWith('/favicon.ico') ? after(5, image, signal) : after(30, () => html('<link rel="icon" href="/logo.svg">'), signal));
    expect(await findSiteIcon('https://a.com', fetch, fast)).toBe('https://a.com/logo.svg');
  });

  it('uses /favicon.ico straight away once the page has nothing better', async () => {
    const fetch: IconFetch = (url, _k, signal) => (url.endsWith('/favicon.ico') ? after(5, image, signal) : after(10, () => html(''), signal));
    const t0 = Date.now();
    expect(await findSiteIcon('https://a.com', fetch, fast)).toBe('https://a.com/favicon.ico');
    expect(Date.now() - t0).toBeLessThan(fast.graceMs);
  });

  it('gives up on a site that never answers, and cancels what is still running', async () => {
    let aborted = 0;
    const fetch: IconFetch = (_url, _k, signal) => {
      signal.addEventListener('abort', () => aborted++);
      return never(signal);
    };
    const t0 = Date.now();
    expect(await findSiteIcon('https://dead.example', fetch, fast)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(fast.totalMs + 100);
    expect(aborted).toBe(4);
  });

  it('falls back to the www twin when the bare host has nothing', async () => {
    const fetch: IconFetch = (url, _k, signal) =>
      url.startsWith('https://www.a.com') ? after(5, () => (url.endsWith('.ico') ? missing() : html('<link rel="icon" href="/i.png">')), signal) : after(5, missing, signal);
    expect(await findSiteIcon('https://a.com', fetch, fast)).toBe('https://www.a.com/i.png');
  });

  it('says so when a site has no icon at all', async () => {
    const fetch: IconFetch = (_url, _k, signal) => after(5, missing, signal);
    expect(await findSiteIcon('https://a.com', fetch, fast)).toBeNull();
  });
});
