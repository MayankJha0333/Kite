import { describe, expect, it } from 'vitest';
import { makeTools, pressKey, ToolError, type ClaudeBrowser, type TabPage } from '../../src/main/claude/tools';

const OUTSIDE = "That tab isn't in the Claude Space.";
const calls: [string, unknown][] = [];
const page: TabPage = {
  cdp: async (m, p) => (calls.push([m, p]), {}),
  evaluate: async () => ({ x: 1, y: 2, covered: null }),
  screenshot: async () => 'AAAA',
  settle: async () => undefined,
  go: async () => undefined,
};
const browser: ClaudeBrowser = {
  tabs: () => [{ tabId: 'mine', url: 'https://a.test/', title: 'A' }],
  page: async (id) => {
    if (id !== 'mine') throw new ToolError(OUTSIDE);
    return page;
  },
  open: async () => 'mine',
  close: async () => undefined,
};
const tools = makeTools(browser);
const byName = (n: string) => tools.find((t) => t.name === n)!;

describe('Claude tools', () => {
  it('every tool that takes a tab refuses one outside Claude’s Space, before doing anything', async () => {
    const withTab = tools.filter((t) => (t.inputSchema as { properties: object }).properties && 'tabId' in (t.inputSchema as { properties: object }).properties);
    expect(withTab.map((t) => t.name)).toEqual(['close_tab', 'navigate', 'snapshot', 'click', 'type', 'press_key', 'scroll', 'screenshot', 'evaluate', 'wait_for']);
    const args = { ref: 1, text: 'x', key: 'a', direction: 'down', expression: '1', url: 'https://x.test' };
    for (const t of withTab) await expect(t.run({ tabId: 'theirs', ...args }), t.name).rejects.toThrow(OUTSIDE);
    expect(calls).toEqual([]);
  });

  it('describes itself: a name, text, and a schema for each, with no duplicates', () => {
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
    for (const t of tools) {
      expect(t.description.length, t.name).toBeGreaterThan(10);
      expect(t.inputSchema).toMatchObject({ type: 'object' });
    }
  });

  it('opens only web pages, adding https when there is no scheme', async () => {
    await expect(byName('open_tab').run({ url: 'file:///etc/passwd' })).rejects.toThrow('Only http and https');
    await expect(byName('open_tab').run({ url: 'javascript:alert(1)' })).rejects.toThrow('Only http and https');
    await expect(byName('navigate').run({ tabId: 'mine', url: 'data:text/html,hi' })).rejects.toThrow('Only http and https');
    expect((await byName('list_tabs').run({})).content[0]).toMatchObject({ type: 'text' });
  });

  it('click sends a trusted press and release at the ref’s spot', async () => {
    calls.length = 0;
    await byName('click').run({ tabId: 'mine', ref: 7 });
    expect(calls.map(([m, p]) => `${m}:${(p as { type: string }).type}`)).toEqual(['Input.dispatchMouseEvent:mouseMoved', 'Input.dispatchMouseEvent:mousePressed', 'Input.dispatchMouseEvent:mouseReleased']);
    await expect(byName('click').run({ tabId: 'mine', ref: 'x' })).rejects.toThrow('ref must be a number');
  });

  it('keys: a letter types, a combination is a command, an unknown one is refused', async () => {
    calls.length = 0;
    await pressKey(page, 'a');
    expect(calls[0][1]).toMatchObject({ type: 'keyDown', text: 'a', modifiers: 0 });
    calls.length = 0;
    await pressKey(page, 'Control+a');
    expect(calls[0][1]).toMatchObject({ type: 'rawKeyDown', modifiers: 2, commands: ['selectAll'] });
    await expect(pressKey(page, 'Hyper+a')).rejects.toThrow('Unknown modifier');
    await expect(pressKey(page, 'Nope')).rejects.toThrow('Unknown key');
  });
});
