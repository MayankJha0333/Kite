import { describe, expect, it } from 'vitest';
import {
  applyHeaderOps, compileRuleset, isRegexSupported, match, matchHeaders, parseRules, resourceTypeOf, urlFilterToRegex,
  type DnrRule, type ExtensionRules, type MatchRequest,
} from '../../src/shared/dnr';

const rule = (id: number, action: Record<string, unknown>, condition: Record<string, unknown>, priority = 1) => ({ id, priority, action, condition });
const ext = (extensionId: string, raw: unknown[], rulesetId = 'r'): ExtensionRules => {
  const p = parseRules(raw);
  expect(p.dropped).toBe(0);
  return { extensionId, rulesets: [compileRuleset(p.rules, rulesetId)] };
};
const req = (url: string, type: MatchRequest['type'] = 'script', extra: Partial<MatchRequest> = {}): MatchRequest => ({ url, type, initiator: 'https://page.test/', ...extra });
const typeOf = (e: ExtensionRules[], r: MatchRequest) => match(e, r)?.type ?? null;
const block = { type: 'block' };

describe('dnr: urlFilter syntax', () => {
  const t = (filter: string, url: string, cs = false) => {
    const e = ext('a', [rule(1, block, { urlFilter: filter, isUrlFilterCaseSensitive: cs, resourceTypes: ['script', 'main_frame'] })]);
    return typeOf([e], req(url)) === 'block';
  };
  it('plain text matches anywhere', () => {
    expect(t('ads/banner', 'https://x.com/a/ads/banner.js')).toBe(true);
    expect(t('ads/banner', 'https://x.com/a/ad/banner.js')).toBe(false);
  });
  it('|| anchors at a domain, including subdomains, not look-alikes', () => {
    expect(t('||example.com', 'https://example.com/x.js')).toBe(true);
    expect(t('||example.com', 'https://cdn.example.com/x.js')).toBe(true);
    expect(t('||example.com/x', 'https://notexample.com/x.js')).toBe(false);
    expect(t('||example.com/x', 'https://evil.com/?u=example.com/x')).toBe(false);
    expect(t('||example.com^', 'https://example.com.evil.io/')).toBe(false);
  });
  it('| anchors the start and end', () => {
    expect(t('|https://a.com/', 'https://a.com/x')).toBe(true);
    expect(t('|a.com', 'https://a.com/x')).toBe(false);
    expect(t('.js|', 'https://a.com/x.js')).toBe(true);
    expect(t('.js|', 'https://a.com/x.js?v=1')).toBe(false);
  });
  it('^ is a separator, also at the end of the address', () => {
    expect(t('||a.com^', 'https://a.com/x')).toBe(true);
    expect(t('||a.com^', 'https://a.com')).toBe(true);
    expect(t('||a.com^', 'https://a.com:8080/')).toBe(true);
    expect(t('a.com^x', 'https://a.com-x/')).toBe(false);
    expect(t('/ad^', 'https://a.com/ads')).toBe(false);
    expect(t('/ad^', 'https://a.com/ad?x')).toBe(true);
  });
  it('* matches anything', () => {
    expect(t('||a.com/*/banner', 'https://a.com/x/y/banner.gif')).toBe(true);
    expect(t('||a.com/*/banner', 'https://a.com/banner.gif')).toBe(false);
  });
  it('case: insensitive by default, optionally sensitive', () => {
    expect(t('/Banner', 'https://a.com/banner')).toBe(true);
    expect(t('/Banner', 'https://a.com/banner', true)).toBe(false);
    expect(t('/Banner', 'https://a.com/Banner', true)).toBe(true);
  });
  it('escapes regex characters in the filter', () => {
    expect(urlFilterToRegex('a.b?c')).toBe('a\\.b\\?c');
    expect(t('a.b', 'https://x.com/axb')).toBe(false);
  });
  it('a rule with only conditions matches every request of the right type', () => {
    const e = ext('a', [rule(1, block, { resourceTypes: ['script'], domainType: 'thirdParty' })]);
    expect(typeOf([e], req('https://cdn.other.test/x.js'))).toBe('block');
  });
});

describe('dnr: conditions', () => {
  it('initiatorDomains and excluded ones cover subdomains', () => {
    const e = ext('a', [rule(1, block, { urlFilter: '||t.com', initiatorDomains: ['news.com'], excludedInitiatorDomains: ['safe.news.com'] })]);
    expect(typeOf([e], req('https://t.com/x', 'script', { initiator: 'https://www.news.com/a' }))).toBe('block');
    expect(typeOf([e], req('https://t.com/x', 'script', { initiator: 'https://safe.news.com/a' }))).toBe(null);
    expect(typeOf([e], req('https://t.com/x', 'script', { initiator: 'https://other.org/' }))).toBe(null);
    expect(typeOf([e], req('https://t.com/x', 'script', { initiator: undefined }))).toBe(null);
  });
  it('requestDomains and excludedRequestDomains', () => {
    const e = ext('a', [rule(1, block, { requestDomains: ['ads.com', 'trk.net'], excludedRequestDomains: ['ok.ads.com'] })]);
    expect(typeOf([e], req('https://x.ads.com/a'))).toBe('block');
    expect(typeOf([e], req('https://trk.net/a'))).toBe('block');
    expect(typeOf([e], req('https://ok.ads.com/a'))).toBe(null);
    expect(typeOf([e], req('https://notads.com/a'))).toBe(null);
  });
  it('resourceTypes: default is everything but main_frame; excluded types are left out', () => {
    const e = ext('a', [rule(1, block, { urlFilter: '||a.com' })]);
    expect(typeOf([e], req('https://a.com/', 'image'))).toBe('block');
    expect(typeOf([e], req('https://a.com/', 'main_frame'))).toBe(null);
    const f = ext('a', [rule(1, block, { urlFilter: '||a.com', excludedResourceTypes: ['image'] })]);
    expect(typeOf([f], req('https://a.com/', 'image'))).toBe(null);
    expect(typeOf([f], req('https://a.com/', 'font'))).toBe('block');
    const g = ext('a', [rule(1, block, { urlFilter: '||a.com', resourceTypes: ['main_frame'] })]);
    expect(typeOf([g], req('https://a.com/', 'main_frame', { initiator: undefined }))).toBe('block');
  });
  it('maps Electron resource types', () => {
    expect(resourceTypeOf('xhr')).toBe('xmlhttprequest');
    expect(resourceTypeOf('mainFrame')).toBe('main_frame');
    expect(resourceTypeOf('webSocket')).toBe('websocket');
    expect(resourceTypeOf('whatever')).toBe('other');
  });
  it('domainType, methods and tabs', () => {
    const e = ext('a', [
      rule(1, block, { urlFilter: '||third.com', domainType: 'thirdParty', resourceTypes: ['script'] }),
      rule(2, block, { urlFilter: '||m.com', requestMethods: ['post'] }),
      rule(3, block, { urlFilter: '||t.com', tabIds: [5] }),
      rule(4, block, { urlFilter: '||nt.com', excludedTabIds: [5] }),
    ]);
    expect(typeOf([e], req('https://third.com/a', 'script', { thirdParty: true }))).toBe('block');
    expect(typeOf([e], req('https://third.com/a', 'script', { thirdParty: false }))).toBe(null);
    expect(typeOf([e], req('https://third.com/a', 'script', { initiator: 'https://third.com/' }))).toBe(null);
    expect(typeOf([e], req('https://m.com/', 'xmlhttprequest', { method: 'POST' }))).toBe('block');
    expect(typeOf([e], req('https://m.com/', 'xmlhttprequest', { method: 'GET' }))).toBe(null);
    expect(typeOf([e], req('https://t.com/', 'image', { tabId: 5 }))).toBe('block');
    expect(typeOf([e], req('https://t.com/', 'image', { tabId: 6 }))).toBe(null);
    expect(typeOf([e], req('https://nt.com/', 'image', { tabId: 5 }))).toBe(null);
    expect(typeOf([e], req('https://nt.com/', 'image', { tabId: 6 }))).toBe('block');
  });
});

describe('dnr: precedence', () => {
  const r = req('https://a.com/x.js');
  it('the highest priority wins', () => {
    const e = ext('a', [rule(1, block, { urlFilter: '||a.com' }, 1), rule(2, { type: 'allow' }, { urlFilter: '||a.com' }, 2), rule(3, block, { urlFilter: '||a.com' }, 3)]);
    expect(match([e], r)).toMatchObject({ type: 'block', ruleId: 3 });
  });
  it('at equal priority allow beats block beats upgradeScheme beats redirect', () => {
    const c = { urlFilter: '||a.com' };
    const redirect = { type: 'redirect', redirect: { url: 'https://b.com/y.js' } };
    expect(typeOf([ext('a', [rule(1, redirect, c), rule(2, { type: 'upgradeScheme' }, c)])], req('http://a.com/x.js'))).toBe('upgradeScheme');
    expect(typeOf([ext('a', [rule(1, { type: 'upgradeScheme' }, c), rule(2, block, c)])], req('http://a.com/x.js'))).toBe('block');
    expect(typeOf([ext('a', [rule(1, block, c), rule(2, { type: 'allow' }, c)])], r)).toBe('allow');
  });
  it('across extensions a block beats an allow and a redirect; the newest wins a tie', () => {
    const c = { urlFilter: '||a.com' };
    const allow = ext('old', [rule(1, { type: 'allow' }, c, 100)]);
    const blocker = ext('mid', [rule(1, block, c)]);
    const red1 = ext('red1', [rule(1, { type: 'redirect', redirect: { url: 'https://one.test/' } }, c)]);
    const red2 = ext('red2', [rule(1, { type: 'redirect', redirect: { url: 'https://two.test/' } }, c)]);
    expect(match([allow, blocker], r)?.extensionId).toBe('mid');
    expect(match([blocker, red2], r)?.type).toBe('block');
    expect(match([red1, red2], r)).toMatchObject({ extensionId: 'red2', url: 'https://two.test/' });
    expect(match([red2, red1], r)).toMatchObject({ extensionId: 'red1' });
    expect(match([allow], r)?.type).toBe('allow');
  });
  it('an allowAllRequests that covers the frame silences lower or equal priorities', () => {
    const e = ext('a', [rule(1, block, { urlFilter: '||a.com' }, 5), rule(2, block, { urlFilter: '||a.com' }, 9)]);
    expect(match([e], { ...r, allowAllPriority: () => 5 })).toMatchObject({ ruleId: 2 });
    expect(match([e], { ...r, allowAllPriority: () => 9 })).toBe(null);
  });
  it('disabled static rules are skipped', () => {
    const e = ext('a', [rule(1, block, { urlFilter: '||a.com' })]);
    e.rulesets[0].disabled.add(1);
    expect(match([e], r)).toBe(null);
  });
  it('allowAllRequests is reported as such', () => {
    const e = ext('a', [rule(1, { type: 'allowAllRequests' }, { urlFilter: '||a.com', resourceTypes: ['main_frame'] }, 3)]);
    expect(match([e], req('https://a.com/', 'main_frame'))).toMatchObject({ type: 'allowAllRequests', priority: 3 });
  });
});

describe('dnr: upgradeScheme and redirect', () => {
  it('upgrades http and ws, and leaves https alone', () => {
    const e = ext('a', [rule(1, { type: 'upgradeScheme' }, { urlFilter: '||a.com', resourceTypes: ['main_frame', 'websocket'] })]);
    expect(match([e], req('http://a.com:80/x?y=1', 'main_frame'))?.url).toBe('https://a.com/x?y=1');
    expect(match([e], req('ws://a.com/s', 'websocket'))?.url).toBe('wss://a.com/s');
    expect(match([e], req('https://a.com/x', 'main_frame'))).toBe(null);
  });
  it('redirects to a url, an extension file, a transform and a regex substitution', () => {
    const c = { resourceTypes: ['script'] };
    const e = ext('abc', [
      rule(1, { type: 'redirect', redirect: { url: 'https://safe.test/n.js' } }, { ...c, urlFilter: '||u.com' }),
      rule(2, { type: 'redirect', redirect: { extensionPath: '/noop.js' } }, { ...c, urlFilter: '||e.com' }),
      rule(3, { type: 'redirect', redirect: { transform: { scheme: 'https', queryTransform: { removeParams: ['utm'], addOrReplaceParams: [{ key: 'k', value: 'v' }] } } } }, { ...c, urlFilter: '||t.com' }),
      rule(4, { type: 'redirect', redirect: { regexSubstitution: 'https://mirror.test/\\1/\\2' } }, { ...c, regexFilter: '^https://r\\.com/(\\w+)/(\\w+)$' }),
    ]);
    expect(match([e], req('https://u.com/a.js'))?.url).toBe('https://safe.test/n.js');
    expect(match([e], req('https://e.com/a.js'))?.url).toBe('chrome-extension://abc/noop.js');
    expect(match([e], req('http://t.com/a.js?utm=1&z=2'))?.url).toBe('https://t.com/a.js?z=2&k=v');
    expect(match([e], req('https://r.com/x/y'))?.url).toBe('https://mirror.test/x/y');
  });
  it('does not redirect a request to where it already is', () => {
    const e = ext('a', [rule(1, { type: 'redirect', redirect: { url: 'https://a.com/x.js' } }, { urlFilter: '||a.com' })]);
    expect(match([e], req('https://a.com/x.js'))).toBe(null);
  });
});

describe('dnr: modifyHeaders', () => {
  const mh = (id: number, action: Record<string, unknown>, priority = 1, extra: Record<string, unknown> = {}) => rule(id, { type: 'modifyHeaders', ...action }, { urlFilter: '||a.com', resourceTypes: ['sub_frame', 'xmlhttprequest'], ...extra }, priority);
  it('sets, appends and removes request headers (case-insensitively)', () => {
    const e = ext('a', [mh(1, { requestHeaders: [{ header: 'X-A', operation: 'set', value: '1' }, { header: 'cookie', operation: 'remove' }, { header: 'accept', operation: 'append', value: 'x/y' }] })]);
    const ch = matchHeaders([e], req('https://a.com/', 'xmlhttprequest'), 'request');
    const h: Record<string, string> = { Cookie: 'a=b', Accept: 'text/html' };
    expect(applyHeaderOps(h, ch, false)).toBe(true);
    expect(h).toEqual({ Accept: 'text/html, x/y', 'X-A': '1' });
  });
  it('changes response headers as lists', () => {
    const e = ext('a', [mh(1, { responseHeaders: [{ header: 'content-security-policy', operation: 'append', value: "worker-src 'none'" }] })]);
    const h: Record<string, string[]> = { 'content-security-policy': ["default-src 'self'"] };
    applyHeaderOps(h, matchHeaders([e], req('https://a.com/', 'sub_frame'), 'response'), true);
    expect(h['content-security-policy']).toEqual(["default-src 'self'", "worker-src 'none'"]);
    expect(matchHeaders([e], req('https://a.com/', 'sub_frame'), 'request')).toEqual([]);
  });
  it('a removed header stays removed; a set one only takes appends; higher priority first', () => {
    const e = ext('a', [
      mh(1, { requestHeaders: [{ header: 'x', operation: 'remove' }] }, 5),
      mh(2, { requestHeaders: [{ header: 'x', operation: 'set', value: 'low' }] }, 1),
      mh(3, { requestHeaders: [{ header: 'y', operation: 'set', value: 'hi' }] }, 5),
      mh(4, { requestHeaders: [{ header: 'y', operation: 'set', value: 'lo' }, { header: 'y', operation: 'append', value: 'more' }] }, 1),
    ]);
    const h: Record<string, string> = { x: '0' };
    applyHeaderOps(h, matchHeaders([e], req('https://a.com/', 'xmlhttprequest'), 'request'), false);
    expect(h).toEqual({ y: 'hi, more' });
  });
  it('an allow of at least the same priority stops header changes; modifyHeaders never blocks', () => {
    const e = ext('a', [mh(1, { requestHeaders: [{ header: 'x', operation: 'set', value: '1' }] }, 2), rule(2, { type: 'allow' }, { urlFilter: '||a.com', resourceTypes: ['xmlhttprequest'] }, 2)]);
    expect(matchHeaders([e], req('https://a.com/', 'xmlhttprequest'), 'request')).toEqual([]);
    expect(match([e], req('https://a.com/', 'xmlhttprequest'))?.type).toBe('allow');
    expect(match([ext('a', [mh(1, { requestHeaders: [{ header: 'x', operation: 'set', value: '1' }] })])], req('https://a.com/', 'xmlhttprequest'))).toBe(null);
  });
});

describe('dnr: regexFilter', () => {
  it('matches, case-insensitive unless asked', () => {
    const e = ext('a', [rule(1, block, { regexFilter: '^https://a\\.com/ad[0-9]+\\.js$' })]);
    expect(typeOf([e], req('https://a.com/ad12.js'))).toBe('block');
    expect(typeOf([e], req('https://A.com/AD12.js'))).toBe('block');
    const f = ext('a', [rule(1, block, { regexFilter: '/AD', isUrlFilterCaseSensitive: true })]);
    expect(typeOf([f], req('https://a.com/ad'))).toBe(null);
    expect(typeOf([f], req('https://a.com/AD'))).toBe('block');
  });
  it('rejects what RE2 does not support, without throwing', () => {
    expect(isRegexSupported('^a(b|c)+$').isSupported).toBe(true);
    expect(isRegexSupported('(?<=a)b')).toEqual({ isSupported: false, reason: 'syntaxError' });
    expect(isRegexSupported('(?!a)b').isSupported).toBe(false);
    expect(isRegexSupported('(a)\\1').isSupported).toBe(false);
    expect(isRegexSupported('(a\\\\1)').isSupported).toBe(true);
    expect(isRegexSupported('(').isSupported).toBe(false);
    expect(isRegexSupported('a'.repeat(3000))).toEqual({ isSupported: false, reason: 'memoryLimitExceeded' });
    const p = parseRules([rule(1, block, { regexFilter: '(?=x)y' })]);
    expect(p.rules).toHaveLength(0);
    expect(p.reasons['unsupported regexFilter']).toBe(1);
  });
});

describe('dnr: invalid rules', () => {
  it('are dropped and counted, never thrown', () => {
    const p = parseRules([
      rule(1, block, { urlFilter: '||ok.com' }),
      rule(1, block, { urlFilter: '||dup.com' }),
      rule(0, block, {}),
      rule(2, { type: 'explode' }, {}),
      rule(3, { type: 'redirect' }, {}),
      rule(4, { type: 'redirect', redirect: { url: 'https://a/', extensionPath: '/x' } }, {}),
      rule(5, { type: 'modifyHeaders' }, {}),
      rule(6, { type: 'modifyHeaders', requestHeaders: [{ header: 'x', operation: 'set' }] }, {}),
      rule(7, block, { urlFilter: 'a', regexFilter: 'b' }),
      rule(8, block, { urlFilter: '||*x' }),
      rule(9, block, { initiatorDomains: [] }),
      rule(10, block, { resourceTypes: ['nonsense'] }),
      rule(11, { type: 'allowAllRequests' }, { resourceTypes: ['script'] }),
      rule(12, block, { responseHeaders: [{ header: 'x' }] }),
      rule(13, block, { urlFilter: '||fine.com' }, 0),
      null,
      'text',
      { id: 'x' },
    ]);
    expect(p.rules.map((r) => r.id)).toEqual([1]);
    expect(p.dropped).toBe(17);
    expect(p.reasons['duplicate id']).toBe(1);
    expect(parseRules({ not: 'an array' })).toEqual({ rules: [], dropped: 0, reasons: {} });
  });
  it('priority defaults to 1', () => {
    const p = parseRules([{ id: 1, action: block, condition: {} }]);
    expect((p.rules[0] as DnrRule).priority).toBe(1);
  });
});

describe('dnr: performance', () => {
  it('compiles 50k rules and answers 10k requests', () => {
    const rules: unknown[] = [];
    const words = ['ads', 'track', 'pixel', 'beacon', 'banner', 'stat', 'metric', 'sync', 'tag', 'analytics'];
    for (let i = 0; i < 50_000; i++) {
      const w = words[i % words.length];
      const kind = i % 5;
      const condition =
        kind === 0 ? { urlFilter: `||${w}${i}.example${i % 97}.com^`, resourceTypes: ['script', 'image'] }
        : kind === 1 ? { urlFilter: `/${w}/${i}/*.js`, domainType: 'thirdParty' }
        : kind === 2 ? { urlFilter: `||cdn${i}.net/${w}`, initiatorDomains: [`site${i % 500}.com`] }
        : kind === 3 ? { requestDomains: [`d${i}.org`] }
        : { urlFilter: `/${w}${i}_*` };
      rules.push(rule(i + 1, i % 20 === 0 ? { type: 'allow' } : block, condition, 1 + (i % 3)));
    }
    const t0 = performance.now();
    const p = parseRules(rules);
    const e: ExtensionRules = { extensionId: 'perf', rulesets: [compileRuleset(p.rules, 'perf')] };
    const compileMs = performance.now() - t0;
    expect(p.rules).toHaveLength(50_000);
    let hits = 0;
    const t1 = performance.now();
    for (let i = 0; i < 10_000; i++) {
      const u = i % 4 === 0 ? `https://ads${(i * 5) % 50_000}.example${((i * 5) % 50_000) % 97}.com/x.js` : `https://www.site${i}.com/assets/app-${i}.js?v=${i}`;
      if (match([e], req(u, 'script', { thirdParty: true }))) hits++;
    }
    const matchMs = performance.now() - t1;
    console.log(`dnr perf: parse+compile 50k rules ${compileMs.toFixed(0)} ms; 10k matches ${matchMs.toFixed(0)} ms (${((matchMs / 10_000) * 1000).toFixed(1)} us each, incl. URL parsing, condition checks and lazy regex builds); ${hits} hit`);
    expect(compileMs).toBeLessThan(3000);
    expect(matchMs).toBeLessThan(1500);
    expect(hits).toBeGreaterThan(0);
  });
});
