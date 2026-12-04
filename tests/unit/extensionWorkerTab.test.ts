// In its own file: the channel between an extension's pages and its worker is shared by everything in
// one process, so pages left open by other tests would answer too.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerActiveTab } from '../../src/shared/extensionShims';

const g = globalThis as unknown as { chrome?: Record<string, any> };
afterEach(() => delete g.chrome);

describe('a background worker asking an open page for its tab', () => {
  it('gets the tab from a page of the same extension over their shared channel', async () => {
    const tabs = { query: vi.fn(async () => []), get: vi.fn(async (id: number) => ({ id, url: 'https://a.com/' })) };
    // The page: knows its tab.
    g.chrome = { tabs: { query: vi.fn(async () => []), get: tabs.get } };
    answerActiveTab(5);
    // The worker: no answer from Kite, so it asks the page.
    g.chrome = { tabs };
    answerActiveTab(null);
    const [a, b] = await Promise.all([g.chrome!.tabs.query({ active: true }), g.chrome!.tabs.query({ currentWindow: true })]);
    expect(a).toMatchObject([{ id: 5, active: true }]);
    expect(b).toMatchObject([{ id: 5, active: true }]);
  });
});
