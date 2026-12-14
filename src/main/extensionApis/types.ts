import type { ServiceWorkerMain, Session, WebContents } from 'electron';

export interface ApiCall {
  ses: Session;
  eid: string;
  args: unknown[];
  from: CallContext;
}

export interface CallContext {
  page?: WebContents;
  worker?: ServiceWorkerMain;
}

export interface Api {
  permission?: string[];
  run(call: ApiCall): unknown;
}

export type Apis = Record<string, Api>;

export type Emit = (name: string, args: unknown[], eid?: string) => void;

export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const str = (v: unknown): string => (typeof v === 'string' ? v : '');
export const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
