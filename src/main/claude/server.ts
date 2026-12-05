// Puts the MCP handler on a local port. 127.0.0.1 only, so nothing else on the network can reach it.

import { createServer, type Server } from 'node:http';
import { handleMcp, type McpOptions } from './mcp';

const MAX_BODY = 1_000_000;

export interface RunningServer {
  port: number;
  close(): Promise<void>;
}

/** Listens on `port` (0 = any free port) until closed. Rejects when the port is taken. */
export function listen(port: number, options: () => McpOptions): Promise<RunningServer> {
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) req.destroy();
      else chunks.push(c);
    });
    req.on('end', () => {
      handleMcp({ method: req.method ?? 'GET', url: req.url ?? '/', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') }, options())
        .then((r) => {
          res.writeHead(r.status, r.headers);
          res.end(r.body);
        })
        .catch(() => {
          res.writeHead(500);
          res.end();
        });
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve({
        port: (server.address() as { port: number }).port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
