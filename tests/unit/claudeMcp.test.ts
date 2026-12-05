import { describe, expect, it } from 'vitest';
import { handleMcp, type McpOptions, type McpRequest, type Tool } from '../../src/main/claude/mcp';
import { listen } from '../../src/main/claude/server';

const TOKEN = 'a'.repeat(64);
const echo: Tool = {
  name: 'echo',
  description: 'Says it back.',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
  run: async (a) => ({ content: [{ type: 'text', text: String(a.text) }] }),
};
const boom: Tool = { name: 'boom', description: 'Fails.', inputSchema: { type: 'object' }, run: async () => Promise.reject(new Error('It broke.')) };
const calls: string[] = [];
const opts: McpOptions = { token: TOKEN, tools: [echo, boom], onCall: (t) => calls.push(t) };

const post = (body: unknown, headers: McpRequest['headers'] = {}): Promise<{ status: number; json: any }> =>
  handleMcp({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${TOKEN}`, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }, opts).then((r) => ({ status: r.status, json: r.body ? JSON.parse(r.body) : undefined }));

describe('MCP protocol', () => {
  it('initialize answers with a supported version, kite, and tools', async () => {
    const r = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'kite', version: '1' }, capabilities: { tools: {} } } });
    const newer = await post({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2099-01-01' } });
    expect(newer.json.result.protocolVersion).toBe('2025-06-18');
  });

  it('initialized is accepted with 202 and no body; ping answers {}', async () => {
    expect(await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual({ status: 202, json: undefined });
    expect((await post({ jsonrpc: '2.0', id: 'p', method: 'ping' })).json).toEqual({ jsonrpc: '2.0', id: 'p', result: {} });
  });

  it('tools/list names every tool with its schema', async () => {
    const r = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(r.json.result.tools.map((t: Tool) => t.name)).toEqual(['echo', 'boom']);
    expect(r.json.result.tools[0]).toEqual({ name: 'echo', description: 'Says it back.', inputSchema: echo.inputSchema });
  });

  it('tools/call runs the tool; a thrown error is a tool error, not a protocol error', async () => {
    const r = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } });
    expect(r.json.result).toEqual({ content: [{ type: 'text', text: 'hi' }] });
    const b = await post({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'boom' } });
    expect(b.json.result).toEqual({ content: [{ type: 'text', text: 'It broke.' }], isError: true });
    expect(calls).toEqual(['echo', 'boom']);
    const u = await post({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope' } });
    expect(u.json.error.code).toBe(-32602);
  });

  it('answers a batch in order, leaving out notifications', async () => {
    const r = await post([
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { text: 'x' } } },
    ]);
    expect(r.json.map((x: { id: number }) => x.id)).toEqual([1, 2]);
    expect((await post([{ jsonrpc: '2.0', method: 'notifications/initialized' }])).status).toBe(202);
  });

  it('an unknown method is -32601; bad JSON is -32700', async () => {
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'resources/list' })).json.error.code).toBe(-32601);
    const r = await post('{nope');
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe(-32700);
  });

  it('refuses a missing or wrong token with 401', async () => {
    const send = (authorization?: string) => handleMcp({ method: 'POST', url: '/mcp', headers: authorization ? { authorization } : {}, body: '{}' }, opts);
    expect((await send()).status).toBe(401);
    expect((await send('Bearer wrong')).status).toBe(401);
    expect((await send(`Bearer ${TOKEN}x`)).status).toBe(401);
    expect((await send(TOKEN)).status).toBe(401);
  });

  it('refuses a request that carries an Origin (a web page) with 403, even with the right token', async () => {
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'http://127.0.0.1:1234' })).status).toBe(403);
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'null' })).status).toBe(200);
  });

  it('GET is 405, and other paths 404', async () => {
    const get = await handleMcp({ method: 'GET', url: '/mcp', headers: { authorization: `Bearer ${TOKEN}` }, body: '' }, opts);
    expect(get.status).toBe(405);
    expect((await handleMcp({ method: 'POST', url: '/other', headers: { authorization: `Bearer ${TOKEN}` }, body: '{}' }, opts)).status).toBe(404);
  });

  it('works over a real socket on 127.0.0.1 and stops when closed', async () => {
    const srv = await listen(0, () => opts);
    const call = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${srv.port}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    expect((await call({ authorization: `Bearer ${TOKEN}` })).status).toBe(200);
    expect((await call({})).status).toBe(401);
    await srv.close();
    await expect(call({ authorization: `Bearer ${TOKEN}` })).rejects.toThrow();
  });
});
