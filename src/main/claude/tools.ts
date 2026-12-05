// What Claude can do in Kite. A table of tools, each acting on one tab of Claude's Space.
// Every tool that takes a tabId goes through `browser.page`, which refuses a tab that is not in that Space.

import type { Tool, ToolResult } from './mcp';
import { agentExpression, type AgentOp } from './pageAgent';

/** An answer for Claude: the message is shown to it as the tool's error. */
export class ToolError extends Error {}

/** One page, as the tools see it. */
export interface TabPage {
  /** A Chrome DevTools Protocol command (trusted input, screenshots), which works for a tab nobody is looking at. */
  cdp(method: string, params?: Record<string, unknown>): Promise<any>;
  /** Run JavaScript in the page and return its value. */
  evaluate(expression: string): Promise<any>;
  /** Wait until the page has stopped loading (at most `ms`). */
  settle(ms?: number): Promise<void>;
  go(to: { url: string } | { action: 'back' | 'forward' | 'reload' }): Promise<void>;
}

export interface ClaudeBrowser {
  tabs(): { tabId: string; url: string; title: string }[];
  /** The page of a tab in Claude's Space; throws ToolError for any other tab. */
  page(tabId: string): Promise<TabPage>;
  /** Opens a tab in Claude's Space (in the background) and returns its id once its page is up. */
  open(url: string): Promise<string>;
  close(tabId: string): Promise<void>;
}

const text = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] });

function str(args: Record<string, unknown>, key: string, optional?: false): string;
function str(args: Record<string, unknown>, key: string, optional: true): string | undefined;
function str(args: Record<string, unknown>, key: string, optional = false): string | undefined {
  const v = args[key];
  if (typeof v === 'string' && v) return v;
  if (optional && v === undefined) return undefined;
  throw new ToolError(`${key} must be ${optional ? 'text' : 'given, as text'}.`);
}
const ref = (args: Record<string, unknown>): number => {
  const v = typeof args.ref === 'string' ? Number(args.ref.replace(/^\[|\]$/g, '')) : args.ref;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new ToolError('ref must be a number from a snapshot, like 12.');
  return v;
};

/** Runs a page-script call and throws what went wrong as a message for Claude. */
async function agent(page: TabPage, op: AgentOp, arg?: unknown): Promise<any> {
  return page.evaluate(agentExpression(op, arg));
}

const snapshot = (page: TabPage) => agent(page, 'snapshot') as Promise<string>;

/** A page after something was done to it: wait for what that started, then show it. */
async function after(page: TabPage, done: string): Promise<ToolResult> {
  await page.settle();
  return text(`${done}\n\n${await snapshot(page)}`);
}

function normalizeUrl(input: string): string {
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    throw new ToolError('That is not a web address.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ToolError('Only http and https pages can be opened.');
  return u.href;
}

// ---- keys ------------------------------------------------------------------------------

const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  Delete: { key: 'Delete', code: 'Delete', vk: 46 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 },
};
const MODIFIERS: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
/** What Control/Command + a letter means: the editing commands pages expect. */
const EDIT_COMMANDS: Record<string, string> = { a: 'selectAll', c: 'copy', x: 'cut', v: 'paste', z: 'undo', y: 'redo' };

export async function pressKey(page: TabPage, combo: string): Promise<void> {
  const parts = combo.split('+');
  const name = parts.pop() ?? '';
  let modifiers = 0;
  for (const m of parts) {
    if (!MODIFIERS[m]) throw new ToolError(`Unknown modifier “${m}”. Use Alt, Control, Meta or Shift.`);
    modifiers |= MODIFIERS[m];
  }
  const named = KEYS[name] ?? (name.length === 1 ? { key: name, code: /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : '', vk: name.toUpperCase().charCodeAt(0), text: name } : null);
  if (!named) throw new ToolError(`Unknown key “${name}”. Use a character or one of: ${Object.keys(KEYS).join(', ')}.`);
  const typing = !(modifiers & (MODIFIERS.Control | MODIFIERS.Meta | MODIFIERS.Alt));
  const base = { modifiers, key: named.key, code: named.code, windowsVirtualKeyCode: named.vk, nativeVirtualKeyCode: named.vk };
  const command = !typing ? EDIT_COMMANDS[name.toLowerCase()] : undefined;
  await page.cdp('Input.dispatchKeyEvent', { ...base, type: typing && named.text ? 'keyDown' : 'rawKeyDown', ...(typing && named.text ? { text: named.text } : {}), ...(command ? { commands: [command] } : {}) });
  await page.cdp('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

// ---- the tools ---------------------------------------------------------------------------

const tabId = { type: 'string', description: 'A tab id from list_tabs or open_tab.' };
const refProp = { type: 'integer', description: 'The number in square brackets from a snapshot, e.g. 12 for “[12] button "Sign in"”.' };
const schema = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });

export function makeTools(b: ClaudeBrowser): Tool[] {
  return [
    {
      name: 'list_tabs',
      description: 'List the tabs in Claude’s Space in Kite. These are the only tabs you can use.',
      inputSchema: schema({}, []),
      run: async () => text(b.tabs().length ? b.tabs().map((t) => JSON.stringify(t)).join('\n') : 'No tabs are open. Use open_tab to open one.'),
    },
    {
      name: 'open_tab',
      description: 'Open a web page in a new tab in Claude’s Space (in the background; the person’s own tabs are not touched). Waits for it to load and returns the tab id with a snapshot.',
      inputSchema: schema({ url: { type: 'string', description: 'A web address. https:// is assumed when it has no scheme.' } }, ['url']),
      run: async (a) => {
        const id = await b.open(normalizeUrl(str(a, 'url')));
        return after(await b.page(id), `Opened tab ${id}.`);
      },
    },
    {
      name: 'close_tab',
      description: 'Close a tab in Claude’s Space.',
      inputSchema: schema({ tabId }, ['tabId']),
      run: async (a) => {
        const id = str(a, 'tabId');
        await b.page(id);
        await b.close(id);
        return text(`Closed tab ${id}.`);
      },
    },
    {
      name: 'navigate',
      description: 'Go to a web address in a tab, or go back, forward or reload. Give url or action.',
      inputSchema: schema({ tabId, url: { type: 'string' }, action: { type: 'string', enum: ['back', 'forward', 'reload'] } }, ['tabId']),
      run: async (a) => {
        const page = await b.page(str(a, 'tabId'));
        const url = str(a, 'url', true);
        const action = str(a, 'action', true);
        if (url) await page.go({ url: normalizeUrl(url) });
        else if (action === 'back' || action === 'forward' || action === 'reload') await page.go({ action });
        else throw new ToolError('Give a url, or an action: back, forward or reload.');
        return after(page, 'Done.');
      },
    },
    {
      name: 'snapshot',
      description: 'Read a tab: its title, address, the text on the page, and a numbered ref for everything you can click or type into, like “[12] button "Sign in"”. Use the refs with click and type. Refs stay the same for the same element until the page drops it.',
      inputSchema: schema({ tabId }, ['tabId']),
      run: async (a) => text(await snapshot(await b.page(str(a, 'tabId')))),
    },
    {
      name: 'click',
      description: 'Click something in a tab by its ref from a snapshot. Returns the page afterwards.',
      inputSchema: schema({ tabId, ref: refProp }, ['tabId', 'ref']),
      run: async (a) => {
        const page = await b.page(str(a, 'tabId'));
        const r = ref(a);
        const at = await agent(page, 'target', r);
        const point = { x: at.x, y: at.y, button: 'left', clickCount: 1 };
        await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
        await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...point });
        await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point });
        return after(page, at.covered ? `Clicked [${r}], but a <${at.covered}> was on top of it at that spot, so the click may have gone to that instead.` : `Clicked [${r}].`);
      },
    },
    {
      name: 'type',
      description: 'Type into a text field by its ref, replacing what is in it. With submit, presses Enter afterwards and returns the page.',
      inputSchema: schema({ tabId, ref: refProp, text: { type: 'string' }, submit: { type: 'boolean' } }, ['tabId', 'ref', 'text']),
      run: async (a) => {
        const page = await b.page(str(a, 'tabId'));
        const r = ref(a);
        if (typeof a.text !== 'string') throw new ToolError('text must be given, as text.');
        await agent(page, 'focus', r);
        if (a.text) await page.cdp('Input.insertText', { text: a.text });
        else await pressKey(page, 'Backspace');
        if (a.submit === true) {
          await pressKey(page, 'Enter');
          return after(page, `Typed into [${r}] and pressed Enter.`);
        }
        return text(`Typed into [${r}].`);
      },
    },
    {
      name: 'press_key',
      description: 'Press a key in a tab, such as Enter, Escape, Tab, ArrowDown, or a combination like Shift+Tab or Control+a. Goes to whatever has focus.',
      inputSchema: schema({ tabId, key: { type: 'string' } }, ['tabId', 'key']),
      run: async (a) => {
        const page = await b.page(str(a, 'tabId'));
        const key = str(a, 'key');
        await pressKey(page, key);
        return after(page, `Pressed ${key}.`);
      },
    },
    {
      name: 'scroll',
      description: 'Scroll a tab: give direction (up, down, left, right) to move about one screen, or a ref to bring that element into view.',
      inputSchema: schema({ tabId, direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, ref: refProp }, ['tabId']),
      run: async (a) => {
        const page = await b.page(str(a, 'tabId'));
        const direction = str(a, 'direction', true);
        if (a.ref !== undefined) await agent(page, 'target', ref(a));
        else {
          const sizes = await agent(page, 'scrollInfo');
          const dx = direction === 'left' ? -1 : direction === 'right' ? 1 : 0;
          const dy = direction === 'up' ? -1 : direction === 'down' ? 1 : 0;
          if (!dx && !dy) throw new ToolError('Give a direction (up, down, left, right) or a ref.');
          await page.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: sizes.width / 2, y: sizes.height / 2, deltaX: dx * sizes.width * 0.8, deltaY: dy * sizes.height * 0.8 });
          await new Promise((r) => setTimeout(r, 350));
        }
        const now = await agent(page, 'scrollInfo');
        return text(`Scrolled to ${now.y} of ${now.max} pixels down.`);
      },
    },
    {
      name: 'screenshot',
      description: 'A picture of what a tab shows, as a PNG.',
      inputSchema: schema({ tabId }, ['tabId']),
      run: async (a) => {
        const page = await b.page(str(a, 'tabId'));
        const shot = (await page.cdp('Page.captureScreenshot', { format: 'png' })) as { data: string };
        return { content: [{ type: 'image', data: shot.data, mimeType: 'image/png' }] };
      },
    },
    {
      name: 'evaluate',
      description: 'Run a JavaScript expression in a tab and return its value as JSON. A promise is awaited.',
      inputSchema: schema({ tabId, expression: { type: 'string' } }, ['tabId', 'expression']),
      run: async (a) => {
        const page = await b.page(str(a, 'tabId'));
        const value = await page.evaluate(str(a, 'expression'));
        return text(value === undefined ? 'undefined' : (JSON.stringify(value, null, 2) ?? 'undefined'));
      },
    },
    {
      name: 'wait_for',
      description: 'Wait until text appears on the page (any case), or, with no text, until the page has stopped loading. Gives up after timeoutMs (default 10000, at most 60000).',
      inputSchema: schema({ tabId, text: { type: 'string' }, timeoutMs: { type: 'integer' } }, ['tabId']),
      run: async (a) => {
        const page = await b.page(str(a, 'tabId'));
        const want = str(a, 'text', true);
        const timeout = Math.min(60_000, Math.max(100, typeof a.timeoutMs === 'number' ? a.timeoutMs : 10_000));
        if (!want) {
          await page.settle(timeout);
          return text('The page has stopped loading.');
        }
        const end = Date.now() + timeout;
        for (;;) {
          if ((await agent(page, 'hasText', want)) === true) return text(`Found “${want}”.`);
          if (Date.now() >= end) throw new ToolError(`“${want}” did not appear within ${timeout} ms.`);
          await new Promise((r) => setTimeout(r, 250));
        }
      },
    },
  ];
}
