// The connection Claude Code uses, kept at userData/claude.json (readable by you only).

import { randomBytes } from 'node:crypto';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';

export interface ClaudeConfig {
  enabled: boolean;
  /** Chosen once, so the address Claude Code was given stays valid. */
  port: number;
  /** 32 random bytes, hex. Every request must carry it. */
  token: string;
  /** Kite ran `claude mcp add` and it worked. */
  added?: boolean;
}

export const newToken = () => randomBytes(32).toString('hex');

/** A saved file is checked like anything else that comes in: a bad one is no config at all. */
export function parseConfig(raw: unknown): ClaudeConfig | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.token !== 'string' || !/^[0-9a-f]{64}$/.test(r.token)) return null;
  if (typeof r.port !== 'number' || !Number.isInteger(r.port) || r.port < 0 || r.port > 65535) return null;
  return { enabled: r.enabled === true, port: r.port, token: r.token, ...(r.added === true ? { added: true } : {}) };
}

export function loadConfig(path: string): ClaudeConfig | null {
  try {
    return parseConfig(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
}

export function saveConfig(path: string, cfg: ClaudeConfig): void {
  writeFileSync(path, JSON.stringify(cfg), { mode: 0o600 });
  chmodSync(path, 0o600); // a file that already existed keeps its old mode otherwise
}
