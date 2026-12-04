// Making Chrome extensions work in Kite: the stand-in APIs, the active-tab answer, Chrome's ids,
// and saying up front when an extension's main job can't work.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { answerActiveTab, installChromeShims } from '../../src/shared/extensionShims';
import { crxPublicKey, extensionIdOf } from '../../src/main/crxKey';
import { summarizeManifest } from '../../src/shared/extensions';

const g = globalThis as unknown as { chrome?: Record<string, any>; browser?: Record<string, any>; __kiteActiveTab?: () => Promise<number> };
afterEach(() => {
  delete g.chrome;
  delete g.browser;
  delete g.__kiteActiveTab;
  vi.useRealTimers();
});

describe('stand-ins for the APIs Electron leaves out', () => {
  it('adds the missing namespaces so start-up code does not throw, and keeps what exists', () => {
    const own = () => 'mine';
    g.chrome = { runtime: { getManifest: () => ({ action: {} }) }, extension: { getURL: own }, commands: { getAll: own } };
    installChromeShims();
    expect(() => g.chrome!.commands.onCommand.addListener(() => {})).not.toThrow();
    expect(g.chrome!.commands.getAll).toBe(own);
    expect(g.chrome!.extension.getURL).toBe(own);
    expect(() => g.chrome!.webNavigation.onCommitted.addListener(() => {})).not.toThrow();
    expect(() => g.chrome!.contextMenus.create({ id: 'x', title: 'X' })).not.toThrow();
    expect(typeof g.chrome!.action.setBadgeText).toBe('function');
  });

  it('answers by promise or by callback', async () => {
    g.chrome = { extension: {} };
    installChromeShims();
    await expect(g.chrome!.extension.isAllowedFileSchemeAccess()).resolves.toBe(false);
    const got = await new Promise((resolve) => g.chrome!.extension.isAllowedIncognitoAccess(resolve));
    expect(got).toBe(false);
  });

  it('fills `browser` too when it is a separate object', () => {
    g.chrome = {};
    g.browser = {};
    installChromeShims();
    expect(typeof g.browser!.commands.onCommand.addListener).toBe('function');
  });

  it('runs alarms on real timers, once or repeating, and clears them', async () => {
    vi.useFakeTimers();
    g.chrome = {};
    installChromeShims();
    const fired: string[] = [];
    g.chrome!.alarms.onAlarm.addListener((a: { name: string }) => fired.push(a.name));
    await g.chrome!.alarms.create('once', { delayInMinutes: 1 });
    await g.chrome!.alarms.create('every', { periodInMinutes: 2 });
    vi.advanceTimersByTime(60_000);
    expect(fired).toEqual(['once']);
    vi.advanceTimersByTime(4 * 60_000);
    expect(fired).toEqual(['once', 'every', 'every']);
    expect((await g.chrome!.alarms.getAll()).map((a: { name: string }) => a.name)).toEqual(['every']);
    expect(await g.chrome!.alarms.clear('every')).toBe(true);
    vi.advanceTimersByTime(10 * 60_000);
    expect(fired).toHaveLength(3);
  });
});

describe('which tab an extension is for', () => {
  const tab = { id: 7, url: 'https://a.com/' };
  const fakeTabs = (found: unknown[]) => ({ query: vi.fn(async () => found), get: vi.fn(async (id: number) => ({ ...tab, id })) });

  it('answers the tab you came from when Electron finds no active tab', async () => {
    g.chrome = { tabs: fakeTabs([]) };
    answerActiveTab(7);
    expect(await g.chrome!.tabs.query({ active: true, currentWindow: true })).toEqual([{ ...tab, active: true, highlighted: true, selected: true }]);
  });

  it('keeps what Electron found, and leaves other queries alone', async () => {
    const other = { id: 3, url: 'https://b.com/' };
    g.chrome = { tabs: fakeTabs([other]) };
    answerActiveTab(7);
    expect(await g.chrome!.tabs.query({ active: true })).toEqual([other]);
    g.chrome = { tabs: fakeTabs([]) };
    answerActiveTab(7);
    expect(await g.chrome!.tabs.query({ url: '*://c.com/*' })).toEqual([]);
  });

  it('asks Kite each time in a background worker, and works with a callback', async () => {
    g.chrome = { tabs: fakeTabs([]) };
    g.__kiteActiveTab = async () => 9;
    answerActiveTab(null);
    const got = await new Promise((resolve) => g.chrome!.tabs.query({ active: true }, resolve));
    expect(got).toMatchObject([{ id: 9, active: true }]);
  });
});

describe("Chrome's id for a store extension", () => {
  // A CRX3 header: magic, version 3, header size, then the protobuf CrxFileHeader.
  const varint = (n: number) => {
    const out: number[] = [];
    while (n > 127) (out.push((n & 127) | 128), (n = Math.floor(n / 128)));
    out.push(n);
    return out;
  };
  const bytesField = (field: number, data: Uint8Array) => Uint8Array.from([...varint(field * 8 + 2), ...varint(data.length), ...data]);
  const crx = (keys: Uint8Array[]) => {
    const header = Uint8Array.from(keys.flatMap((k) => [...bytesField(2, Uint8Array.from([...bytesField(1, k), ...bytesField(2, new Uint8Array(4))]))]));
    const head = new Uint8Array(12);
    head.set([67, 114, 50, 52]);
    new DataView(head.buffer).setUint32(4, 3, true);
    new DataView(head.buffer).setUint32(8, header.length, true);
    return Uint8Array.from([...head, ...header, 80, 75, 3, 4]);
  };
  const key = () => new Uint8Array(generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'der' }));

  it("works out Chrome's id from a public key", () => {
    const k = key();
    const hash = createHash('sha256').update(k).digest();
    expect(extensionIdOf(k)).toMatch(/^[a-p]{32}$/);
    expect(extensionIdOf(k).charCodeAt(0) - 97).toBe(hash[0]! >> 4);
  });

  it("finds the developer's key among the package's keys", () => {
    const store = key();
    const developer = key();
    const pkg = crx([store, developer]);
    expect(crxPublicKey(pkg, extensionIdOf(developer))).toEqual(developer);
    expect(crxPublicKey(pkg, 'a'.repeat(32))).toBeNull();
  });

  it('gives nothing for a plain zip or a broken header', () => {
    expect(crxPublicKey(Uint8Array.from([80, 75, 3, 4]), 'a'.repeat(32))).toBeNull();
    const broken = crx([key()]);
    new DataView(broken.buffer).setUint32(8, 99999, true);
    expect(crxPublicKey(broken, 'a'.repeat(32))).toBeNull();
  });
});

describe('saying when an extension cannot do its job in Kite', () => {
  const base = { manifest_version: 3, name: 'X', version: '1' };
  it('flags blockers that only use declarativeNetRequest rules', () => {
    const blocker = { ...base, permissions: ['declarativeNetRequest'], declarative_net_request: { rule_resources: [{ id: 'r', enabled: true, path: 'r.json' }] } };
    expect(summarizeManifest(blocker).verdict?.level).toBe('wont-work');
    expect(summarizeManifest({ ...base, permissions: ['declarativeNetRequest'], background: { service_worker: 'sw.js' } }).verdict?.level).not.toBe('wont-work');
  });

  it('flags side-panel-only extensions, and leaves ordinary ones alone', () => {
    expect(summarizeManifest({ ...base, side_panel: { default_path: 'p.html' } }).verdict).toMatchObject({ level: 'wont-work', reason: expect.stringMatching(/side panel/) });
    expect(summarizeManifest({ ...base, side_panel: { default_path: 'p.html' }, action: { default_popup: 'pop.html' } }).verdict?.level).not.toBe('wont-work');
    expect(summarizeManifest({ ...base, action: { default_popup: 'pop.html' } }).verdict?.level).not.toBe('wont-work');
  });
});

describe("Kite's own background wrapper", () => {
  it('the stand-ins survive being copied as source text into an extension', () => {
    const run = new Function(`(${installChromeShims.toString()})(); (${answerActiveTab.toString()})(null);`);
    g.chrome = { tabs: { query: async () => [], get: async () => ({}) } };
    run();
    expect(typeof g.chrome!.commands.onCommand.addListener).toBe('function');
  });
});
