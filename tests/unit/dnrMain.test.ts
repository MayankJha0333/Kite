import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from 'electron';
import { createDnr, type DnrRequest } from '../../src/main/dnr';

const block = (id: number, urlFilter: string, extra: Record<string, unknown> = {}) => ({ id, priority: 1, action: { type: 'block' }, condition: { urlFilter, ...extra } });

function fixture(rules: unknown[], enabled = true) {
  const dir = mkdtempSync(join(tmpdir(), 'kite-dnr-'));
  mkdirSync(join(dir, 'ext'));
  writeFileSync(join(dir, 'ext', 'manifest.json'), JSON.stringify({ manifest_version: 3, declarative_net_request: { rule_resources: [{ id: 'main', enabled, path: 'rules.json' }, { id: 'extra', enabled: false, path: 'extra.json' }] } }));
  writeFileSync(join(dir, 'ext', 'rules.json'), JSON.stringify(rules));
  writeFileSync(join(dir, 'ext', 'extra.json'), JSON.stringify([block(1, '||extra.test')]));
  return { path: join(dir, 'ext'), dataDir: join(dir, 'data'), id: 'abcdefghijklmnopabcdefghijklmnop', version: '1.0' };
}
const ses = () => ({}) as Session;
const r = (url: string, extra: Partial<DnrRequest> = {}): DnrRequest => ({ url, type: 'script', method: 'GET', tabId: 1, initiator: 'https://page.test/', thirdParty: true, ...extra });

describe('dnr (main): static rulesets', () => {
  it('blocks with a manifest ruleset once loaded, and does nothing to others', async () => {
    const dnr = createDnr({ log: () => {} });
    const s = ses();
    const ext = fixture([block(1, '||ads.test^')]);
    expect(dnr.active(s)).toBe(false);
    await dnr.load(s, ext);
    expect(dnr.active(s)).toBe(true);
    expect(dnr.beforeRequest(s, r('https://ads.test/x.js'))).toEqual({ cancel: true });
    expect(dnr.beforeRequest(s, r('https://fine.test/x.js'))).toBeNull();
    expect(dnr.beforeRequest(ses(), r('https://ads.test/x.js'))).toBeNull(); // another session without the extension
    expect(await dnr.handle(ext.id, 'getEnabledRulesets')).toEqual(['main']);
    expect(await dnr.handle(ext.id, 'getAvailableStaticRuleCount')).toBe(330_000 - 1);
    dnr.unload(s, ext.id);
    expect(dnr.beforeRequest(s, r('https://ads.test/x.js'))).toBeNull();
  });

  it('enabling a ruleset, and switching one rule off, take effect and are remembered', async () => {
    const ext = fixture([block(1, '||ads.test^'), block(2, '||trk.test^')]);
    let dnr = createDnr({ log: () => {} });
    let s = ses();
    await dnr.load(s, ext);
    await dnr.handle(ext.id, 'updateEnabledRulesets', [{ enableRulesetIds: ['extra'] }]);
    expect(dnr.beforeRequest(s, r('https://extra.test/'))).toEqual({ cancel: true });
    await dnr.handle(ext.id, 'updateStaticRules', [{ rulesetId: 'main', disableRuleIds: [2] }]);
    expect(dnr.beforeRequest(s, r('https://trk.test/'))).toBeNull();
    expect(dnr.beforeRequest(s, r('https://ads.test/'))).toEqual({ cancel: true });
    await dnr.handle(ext.id, 'updateEnabledRulesets', [{ disableRulesetIds: ['main'] }]);
    expect(dnr.beforeRequest(s, r('https://ads.test/'))).toBeNull();
    await expect(dnr.handle(ext.id, 'updateEnabledRulesets', [{ enableRulesetIds: ['nope'] }])).rejects.toThrow(/Invalid ruleset/);
    await new Promise((res) => setTimeout(res, 50));
    // A new run of the browser picks up what was chosen.
    dnr = createDnr({ log: () => {} });
    s = ses();
    await dnr.load(s, ext);
    expect(await dnr.handle(ext.id, 'getEnabledRulesets')).toEqual(['extra']);
    expect(dnr.beforeRequest(s, r('https://extra.test/'))).toEqual({ cancel: true });
  });
});

describe('dnr (main): dynamic and session rules', () => {
  it('are added, listed, removed, validated atomically, and dynamic ones are saved', async () => {
    const ext = fixture([]);
    let dnr = createDnr({ log: () => {} });
    let s = ses();
    await dnr.load(s, ext);
    await dnr.handle(ext.id, 'updateDynamicRules', [{ addRules: [block(1, '||dyn.test')] }]);
    await dnr.handle(ext.id, 'updateSessionRules', [{ addRules: [block(1, '||sess.test')] }]);
    expect(dnr.beforeRequest(s, r('https://dyn.test/'))).toEqual({ cancel: true });
    expect(dnr.beforeRequest(s, r('https://sess.test/'))).toEqual({ cancel: true });
    expect(await dnr.handle(ext.id, 'getDynamicRules', [{ ruleIds: [1] }])).toHaveLength(1);
    // one bad rule: nothing changes
    await expect(dnr.handle(ext.id, 'updateDynamicRules', [{ addRules: [block(2, '||ok.test'), { id: 3 }] }])).rejects.toThrow();
    await expect(dnr.handle(ext.id, 'updateDynamicRules', [{ addRules: [block(1, '||again.test')] }])).rejects.toThrow(/unique/);
    expect(await dnr.handle(ext.id, 'getDynamicRules')).toHaveLength(1);
    await expect(dnr.handle(ext.id, 'updateDynamicRules', [{ addRules: [{ id: 9, action: { type: 'block' }, condition: { regexFilter: '(a)\\1' } }] }])).rejects.toThrow();
    await dnr.handle(ext.id, 'updateDynamicRules', [{ removeRuleIds: [1], addRules: [block(1, '||swapped.test')] }]);
    expect(dnr.beforeRequest(s, r('https://dyn.test/'))).toBeNull();
    expect(dnr.beforeRequest(s, r('https://swapped.test/'))).toEqual({ cancel: true });
    await new Promise((res) => setTimeout(res, 50));
    expect(JSON.parse(readFileSync(join(ext.dataDir, 'dnr.json'), 'utf8')).dynamic).toHaveLength(1);
    dnr = createDnr({ log: () => {} });
    s = ses();
    await dnr.load(s, ext);
    expect(dnr.beforeRequest(s, r('https://swapped.test/'))).toEqual({ cancel: true });
    expect(await dnr.handle(ext.id, 'getSessionRules')).toEqual([]); // session rules do not survive a restart
  });

  it('isRegexSupported and unknown methods', async () => {
    const dnr = createDnr({ log: () => {} });
    const ext = fixture([]);
    await dnr.load(ses(), ext);
    expect(await dnr.handle(ext.id, 'isRegexSupported', [{ regex: '^a+$' }])).toEqual({ isSupported: true });
    expect(await dnr.handle(ext.id, 'isRegexSupported', [{ regex: '(?<=a)b' }])).toMatchObject({ isSupported: false });
    await expect(dnr.handle(ext.id, 'nonsense')).rejects.toThrow(/not supported/);
    await expect(dnr.handle('zzz', 'getDynamicRules')).rejects.toThrow(/not loaded/);
  });
});

describe('dnr (main): requests', () => {
  it('redirects, upgrades, changes headers, remembers allowAllRequests for the page, counts matches', async () => {
    const dnr = createDnr({ log: () => {} });
    const s = ses();
    const ext = fixture([
      { id: 1, priority: 1, action: { type: 'redirect', redirect: { extensionPath: '/noop.js' } }, condition: { urlFilter: '||redir.test', resourceTypes: ['script'] } },
      { id: 2, priority: 1, action: { type: 'upgradeScheme' }, condition: { urlFilter: '||up.test', resourceTypes: ['main_frame'] } },
      { id: 3, priority: 1, action: { type: 'modifyHeaders', requestHeaders: [{ header: 'x-kite', operation: 'set', value: '1' }], responseHeaders: [{ header: 'x-frame-options', operation: 'remove' }] }, condition: { urlFilter: '||hdr.test', resourceTypes: ['xmlhttprequest'] } },
      { id: 4, priority: 5, action: { type: 'allowAllRequests' }, condition: { urlFilter: '||trusted.test', resourceTypes: ['main_frame'] } },
      block(5, '||ads.test'),
    ]);
    await dnr.load(s, ext);
    await dnr.handle(ext.id, 'setExtensionActionOptions', [{ displayActionCountAsBadgeText: true }]);
    expect(dnr.beforeRequest(s, r('https://redir.test/a.js'))).toEqual({ redirectURL: `chrome-extension://${ext.id}/noop.js` });
    expect(dnr.beforeRequest(s, r('http://up.test/', { type: 'mainFrame', initiator: undefined }))).toEqual({ redirectURL: 'https://up.test/' });
    const h: Record<string, string> = {};
    expect(dnr.requestHeaders(s, r('https://hdr.test/', { type: 'xhr' }), h)).toBe(true);
    expect(h).toEqual({ 'x-kite': '1' });
    const rh: Record<string, string[]> = { 'X-Frame-Options': ['DENY'], A: ['b'] };
    expect(dnr.responseHeaders(s, r('https://hdr.test/', { type: 'xhr' }), rh)).toBe(true);
    expect(rh).toEqual({ A: ['b'] });
    // a page the extension allowed entirely: its sub-requests are not blocked; another tab's are
    expect(dnr.beforeRequest(s, r('https://ads.test/x.js', { tabId: 2 }))).toEqual({ cancel: true });
    dnr.beforeRequest(s, r('https://trusted.test/', { type: 'mainFrame', tabId: 2, initiator: undefined }));
    expect(dnr.beforeRequest(s, r('https://ads.test/x.js', { tabId: 2 }))).toBeNull();
    expect(dnr.beforeRequest(s, r('https://ads.test/x.js', { tabId: 3 }))).toEqual({ cancel: true });
    dnr.beforeRequest(s, r('https://elsewhere.test/', { type: 'mainFrame', tabId: 2, initiator: undefined })); // navigating away ends it
    expect(dnr.beforeRequest(s, r('https://ads.test/x.js', { tabId: 2 }))).toEqual({ cancel: true });
    const got = (await dnr.handle(ext.id, 'getMatchedRules', [{ tabId: 3 }])) as { rulesMatchedInfo: { rule: { ruleId: number } }[] };
    expect(got.rulesMatchedInfo.map((m) => m.rule.ruleId)).toEqual([5]);
    expect(dnr.badgeText(ext.id, 3)).toBe('1');
    expect(dnr.badgeText(ext.id, 99)).toBe('');
  });
});
