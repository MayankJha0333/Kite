import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { installChromeShims } from '../../src/shared/extensionShims';
import { crxPublicKey, extensionIdOf } from '../../src/main/crxKey';
import { summarizeManifest } from '../../src/shared/extensions';

const g = globalThis as unknown as {
  chrome?: Record<string, any>;
  browser?: Record<string, any>;
  __kiteExt?: (name: string, args: unknown[]) => Promise<unknown>;
  __kiteListen?: (extensionId: string, name: string, fn: (...args: unknown[]) => void) => void;
  __kiteAfterStart?: () => void;
};
afterEach(() => {
  delete g.chrome;
  delete g.browser;
  delete g.__kiteExt;
  delete g.__kiteListen;
  delete g.__kiteAfterStart;
  vi.useRealTimers();
});

function extensionContext(manifest: Record<string, unknown> = {}, answer: (name: string, args: unknown[]) => unknown = () => undefined) {
  const asked: [string, unknown[]][] = [];
  const listening: Record<string, (...args: unknown[]) => void> = {};
  g.__kiteExt = async (name, args) => {
    asked.push([name, args]);
    return answer(name, args);
  };
  g.__kiteListen = (_id, name, fn) => void (listening[name] = fn);
  g.chrome = { runtime: { id: 'abcdefghijklmnopabcdefghijklmnop', getManifest: () => manifest } };
  return { asked, listening };
}

describe('stand-ins for the APIs Electron leaves out', () => {
  it('adds the missing namespaces so start-up code does not throw, and keeps what exists', () => {
    const own = () => 'mine';
    extensionContext({ action: {} });
    g.chrome!.extension = { getURL: own };
    installChromeShims('early');
    expect(g.chrome!.extension.getURL).toBe(own);
    expect(() => g.chrome!.webNavigation.onTabReplaced.addListener(() => {})).not.toThrow();
    expect(() => g.chrome!.contextMenus.onShown.addListener(() => {})).not.toThrow();
    expect(() => g.chrome!.tabs.onMoved.addListener(() => {})).not.toThrow();
    expect(g.chrome!.tabs.TAB_ID_NONE).toBe(-1);
  });

  it('adds an API that needs a permission only for an extension that asks for it, as Chrome does', () => {
    extensionContext({ permissions: ['history'], optional_permissions: ['bookmarks'] });
    installChromeShims('early');
    expect(typeof g.chrome!.history.search).toBe('function');
    expect(typeof g.chrome!.bookmarks.getTree).toBe('function');
    expect(g.chrome!.downloads).toBeUndefined();
    expect(g.chrome!.tabGroups).toBeUndefined();
  });

  it('the late phase replaces the engine’s calls that answer nothing, and only those', () => {
    const { asked } = extensionContext({ permissions: ['downloads'], action: {} }, (name) => (name === 'downloads.search' ? [{ id: 1 }] : undefined));
    const engineSetTitle = () => 'engine';
    g.chrome!.downloads = { search: async () => undefined, onCreated: { addListener() {} } };
    g.chrome!.action = { setTitle: engineSetTitle, enable: async () => undefined };
    installChromeShims('late');
    expect(g.chrome!.action.setTitle).toBe(engineSetTitle);
    void g.chrome!.action.enable(3);
    return expect(g.chrome!.downloads.search({})).resolves.toEqual([{ id: 1 }]).then(() => expect(asked.map(([n]) => n)).toEqual(['action.enable', 'downloads.search']));
  });

  it('answers by promise or by callback', async () => {
    g.chrome = { extension: {} };
    installChromeShims();
    await expect(g.chrome!.extension.isAllowedFileSchemeAccess()).resolves.toBe(false);
    const got = await new Promise((resolve) => g.chrome!.extension.isAllowedIncognitoAccess(resolve));
    expect(got).toBe(false);
  });

  it('makes a separate `browser` the same object as `chrome`, as in Chrome, once the engine has built it', () => {
    extensionContext({ permissions: ['tabGroups'] });
    g.browser = {};
    installChromeShims('early');
    expect(g.browser).not.toBe(g.chrome);
    installChromeShims('late');
    expect(g.browser).toBe(g.chrome);
    expect(typeof g.browser!.tabGroups.query).toBe('function');
  });

  it('alarms are Kite’s: calls go to Kite, and onAlarm is an event Kite fires', async () => {
    const { asked, listening } = extensionContext({ permissions: ['alarms'] }, (name) => (name === 'alarms.getAll' ? [{ name: 'a', scheduledTime: 1 }] : undefined));
    installChromeShims();
    const fired: string[] = [];
    g.chrome!.alarms.onAlarm.addListener((a: { name: string }) => fired.push(a.name));
    await g.chrome!.alarms.create('once', { delayInMinutes: 1 });
    expect(await g.chrome!.alarms.getAll()).toEqual([{ name: 'a', scheduledTime: 1 }]);
    expect(asked[0]).toEqual(['alarms.create', ['once', { delayInMinutes: 1 }]]);
    listening['alarms.onAlarm']({ name: 'once', scheduledTime: 2 });
    expect(fired).toEqual(['once']);
  });
});

describe('what only Kite can answer', () => {
  it('an extension page asks Kite for its side panel, by promise or by callback, with a clean error', async () => {
    const { asked } = extensionContext({}, (name) => {
      if (name === 'sidePanel.getPanelBehavior') return true;
      throw new Error("Error invoking remote method 'ext:api': Error: This extension has no side panel to open.");
    });
    installChromeShims();
    await expect(g.chrome!.sidePanel.getPanelBehavior()).resolves.toBe(true);
    await expect(g.chrome!.sidePanel.open({ tabId: 1 })).rejects.toThrow('This extension has no side panel to open.');
    const seen = await new Promise((resolve) => g.chrome!.sidePanel.open({ tabId: 1 }, () => resolve(g.chrome!.runtime.lastError?.message)));
    expect(seen).toBe('This extension has no side panel to open.');
    expect(g.chrome!.runtime.lastError).toBeUndefined();
    expect(asked[0]).toEqual(['sidePanel.getPanelBehavior', []]);
  });

  it('identity: the redirect address is Chrome’s, and getAuthToken fails the way it does without a Google account', async () => {
    extensionContext({}, () => {
      throw new Error('OAuth2 request failed: this browser is not signed in to a Google account.');
    });
    installChromeShims();
    expect(g.chrome!.identity.getRedirectURL('cb')).toBe('https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/cb');
    await expect(g.chrome!.identity.getAuthToken({ interactive: true })).rejects.toThrow(/not signed in/);
  });

  it('an omnibox listener gets a suggest function that hands the suggestions back to Kite', async () => {
    const { asked, listening } = extensionContext({ omnibox: { keyword: 'k' } });
    installChromeShims();
    g.chrome!.omnibox.onInputChanged.addListener((text: string, suggest: (s: unknown[]) => void) => suggest([{ content: `${text}!`, description: 'd' }]));
    listening['omnibox.onInputChanged']('hi', 7);
    await vi.waitFor(() => expect(asked).toContainEqual(['omnibox.suggest', [7, [{ content: 'hi!', description: 'd' }]]]));
  });

  it('fires runtime.onInstalled listeners once Kite says why the extension loaded', async () => {
    const fired: unknown[] = [];
    const listeners: ((d: unknown) => void)[] = [];
    g.chrome = { runtime: { onInstalled: { addListener: (fn: (d: unknown) => void) => listeners.push(fn) } } };
    g.__kiteExt = async (name: string) => (name === 'runtime.takeLoadReason' ? { reason: 'install' } : undefined);
    installChromeShims();
    g.chrome!.runtime.onInstalled.addListener((d: unknown) => fired.push(d));
    g.__kiteAfterStart!();
    await vi.waitFor(() => expect(fired).toEqual([{ reason: 'install' }]));
    // Electron's own event is still registered with the listener.
    expect(listeners).toHaveLength(1);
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

describe('no compatibility grades: any valid extension is summarized like any other', () => {
  const base = { manifest_version: 3, name: 'X', version: '1' };
  it('summarizes a rules-only blocker, a side-panel extension and a new-tab page without judging them', () => {
    for (const m of [
      { ...base, permissions: ['declarativeNetRequest'], declarative_net_request: { rule_resources: [{ id: 'r', enabled: true, path: 'r.json' }] } },
      { ...base, side_panel: { default_path: 'p.html' } },
      { ...base, chrome_url_overrides: { newtab: 'n.html' } },
      { ...base, permissions: ['history', 'bookmarks', 'downloads', 'nativeMessaging', 'tabGroups', 'commands'] },
    ]) {
      const s = summarizeManifest(m) as unknown as Record<string, unknown>;
      expect(s.name).toBe('X');
      expect(s).not.toHaveProperty('verdict');
      expect(s).not.toHaveProperty('limits');
    }
  });
});

describe("Kite's own background wrapper", () => {
  it('the stand-ins survive being copied as source text into an extension', () => {
    const run = new Function(`(${installChromeShims.toString()})();`);
    extensionContext({ permissions: ['history'] });
    g.chrome!.tabs = { query: async () => [], get: async () => ({}) };
    run();
    expect(typeof g.chrome!.tabs.move).toBe('function');
    expect(typeof g.chrome!.history.onVisited.addListener).toBe('function');
  });
});
