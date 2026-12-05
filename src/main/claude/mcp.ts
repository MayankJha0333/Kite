// The server side of MCP over Streamable HTTP, with plain JSON replies: one POST per JSON-RPC message
// (or batch). No sockets here, so it can be tested by calling handleMcp with a request.

import { createHash, timingSafeEqual } from 'node:crypto';

export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export interface ToolResult {
  content: Content[];
  isError?: boolean;
}

/** One thing Claude can do. `run` gets the arguments as sent; it checks them itself. */
export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run(args: Record<string, unknown>): Promise<ToolResult>;
}

export interface McpRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}
export interface McpReply {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}
export interface McpOptions {
  token: string;
  tools: readonly Tool[];
  /** A tool was called (for "Last used"). */
  onCall?(tool: string): void;
}

export const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'kite', version: '1' };

type Id = string | number | null;
interface Rpc {
  jsonrpc: '2.0';
  id?: Id;
  method?: unknown;
  params?: unknown;
}
const ERR = { parse: -32700, request: -32600, method: -32601, params: -32602 } as const;

const json = (status: number, body: unknown): McpReply => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const fail = (id: Id, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
const ok = (id: Id, result: unknown) => ({ jsonrpc: '2.0', id, result });

const header = (h: McpRequest['headers'], name: string) => {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
};

/** Same answer in the same time whether the token is close or not. */
export function tokenMatches(given: string | undefined, token: string): boolean {
  const a = createHash('sha256').update(given ?? '').digest();
  const b = createHash('sha256').update(token).digest();
  return timingSafeEqual(a, b);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

async function answer(msg: unknown, o: McpOptions): Promise<object | null> {
  if (!isRecord(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    // A response to a request of ours: nothing to do. Anything else is not a request.
    return isRecord(msg) && msg.jsonrpc === '2.0' && ('result' in msg || 'error' in msg) ? null : fail(isRecord(msg) && (typeof msg.id === 'string' || typeof msg.id === 'number') ? msg.id : null, ERR.request, 'Not a JSON-RPC request.');
  }
  const req = msg as unknown as Rpc & { method: string };
  const notification = req.id === undefined;
  const id: Id = req.id ?? null;
  const params = isRecord(req.params) ? req.params : {};
  switch (req.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return ok(id, { protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], serverInfo: SERVER_INFO, capabilities: { tools: {} } });
    }
    case 'ping':
      return notification ? null : ok(id, {});
    case 'tools/list':
      return ok(id, { tools: o.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const tool = o.tools.find((t) => t.name === params.name);
      if (!tool) return fail(id, ERR.params, `Unknown tool: ${String(params.name)}`);
      o.onCall?.(tool.name);
      try {
        return ok(id, await tool.run(isRecord(params.arguments) ? params.arguments : {}));
      } catch (err) {
        return ok(id, { content: [{ type: 'text', text: (err as Error).message || 'That failed.' }], isError: true } satisfies ToolResult);
      }
    }
    default:
      // notifications/initialized, notifications/cancelled … need no answer.
      if (notification || req.method.startsWith('notifications/')) return null;
      return fail(id, ERR.method, `Unknown method: ${req.method}`);
  }
}

export async function handleMcp(req: McpRequest, o: McpOptions): Promise<McpReply> {
  if (new URL(req.url, 'http://localhost').pathname !== '/mcp') return { status: 404 };
  // A web page can reach 127.0.0.1 too (DNS rebinding); only callers that are not web pages get in.
  const origin = header(req.headers, 'origin');
  if (origin !== undefined && origin !== 'null') return { status: 403 };
  const auth = header(req.headers, 'authorization') ?? '';
  if (!auth.startsWith('Bearer ') || !tokenMatches(auth.slice(7), o.token)) return { status: 401, headers: { 'www-authenticate': 'Bearer' } };
  if (req.method !== 'POST') return { status: 405, headers: { allow: 'POST' } };

  let body: unknown;
  try {
    body = JSON.parse(req.body);
  } catch {
    return json(400, fail(null, ERR.parse, 'That is not JSON.'));
  }
  if (Array.isArray(body)) {
    if (!body.length) return json(400, fail(null, ERR.request, 'An empty batch.'));
    const replies = (await Promise.all(body.map((m) => answer(m, o)))).filter((r): r is object => r !== null);
    return replies.length ? json(200, replies) : { status: 202 };
  }
  const reply = await answer(body, o);
  return reply ? json(200, reply) : { status: 202 };
}
