// A synthetic Chromium session (SNSS) file, built the way Chromium writes one. Used by the unit and Electron tests.

const i32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(n);
  return b;
};
const record = (cmd: number, payload: Buffer) => {
  const head = Buffer.alloc(3);
  head.writeUInt16LE(payload.length + 1);
  head[2] = cmd;
  return Buffer.concat([head, payload]);
};
const pad4 = (b: Buffer) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
export const navigation = (tab: number, index: number, url: string, title: string) => {
  const u = Buffer.from(url, 'utf8');
  const t = Buffer.from(title, 'utf16le');
  const body = Buffer.concat([i32(tab), i32(index), i32(u.length), pad4(u), i32(title.length), pad4(t)]);
  return record(6, Buffer.concat([i32(body.length), body]));
};
export const inWindow = (window: number, tab: number) => record(0, Buffer.concat([i32(window), i32(tab)]));
export const atIndex = (tab: number, index: number) => record(2, Buffer.concat([i32(tab), i32(index)]));
export const selected = (tab: number, index: number) => record(7, Buffer.concat([i32(tab), i32(index)]));
export const pinned = (tab: number) => record(12, Buffer.concat([i32(tab), Buffer.from([1, 0, 0, 0])]));
export const tabClosed = (tab: number) => record(16, Buffer.concat([i32(tab), Buffer.alloc(8)]));
export const windowClosed = (window: number) => record(17, Buffer.concat([i32(window), Buffer.alloc(8)]));
export const snss = (...records: Buffer[]) => new Uint8Array(Buffer.concat([Buffer.from('SNSS'), i32(3), ...records]));

