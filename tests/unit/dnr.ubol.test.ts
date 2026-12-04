// Real-world check: uBlock Origin Lite's own rulesets, unpacked from the Chrome Web Store package
// into a directory given by KITE_UBOL_DIR (the test is skipped without it). The files are only
// ever parsed as JSON.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileRuleset, match, parseRules, type ExtensionRules } from '../../src/shared/dnr';

const dir = process.env.KITE_UBOL_DIR;
const run = dir && existsSync(join(dir, 'manifest.json')) ? describe : describe.skip;

run('dnr: uBlock Origin Lite rulesets', () => {
  const manifest = dir ? (JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { declarative_net_request: { rule_resources: { id: string; enabled: boolean; path: string }[] } }) : null;
  const enabled = manifest?.declarative_net_request.rule_resources.filter((r) => r.enabled) ?? [];
  let ext: ExtensionRules;

  it('loads the default-enabled rulesets', () => {
    const t0 = performance.now();
    let total = 0;
    let dropped = 0;
    const reasons: Record<string, number> = {};
    const rulesets = enabled.map((r) => {
      const p = parseRules(JSON.parse(readFileSync(join(dir!, r.path), 'utf8')));
      total += p.rules.length;
      dropped += p.dropped;
      for (const [k, v] of Object.entries(p.reasons)) reasons[k] = (reasons[k] ?? 0) + v;
      return compileRuleset(p.rules, r.id);
    });
    const ms = performance.now() - t0;
    ext = { extensionId: 'ddkjiahejlhfcafbddmgiahcphecmpfh', rulesets };
    console.log(`ubol: ${enabled.length} rulesets (${enabled.map((r) => r.id).join(', ')}); ${total} rules compiled, ${dropped} dropped ${JSON.stringify(reasons)}; read+parse+compile ${ms.toFixed(0)} ms`);
    expect(total).toBeGreaterThan(15_000);
  });

  it('blocks known ad and tracker requests from a third-party page, not ordinary ones', () => {
    const page = 'https://www.example-news.com/story';
    const asks = (url: string, type: 'script' | 'image' | 'xmlhttprequest' | 'sub_frame' = 'script') => match([ext], { url, type, initiator: page, thirdParty: true });
    // uBO neutralises this one: it redirects the script to an empty stand-in from its own package.
    expect(['block', 'redirect']).toContain(asks('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js')?.type);
    expect(asks('https://www.google-analytics.com/analytics.js')).not.toBeNull();
    expect(asks('https://securepubads.g.doubleclick.net/tag/js/gpt.js')).not.toBeNull();
    const fine = match([ext], { url: 'https://www.example-news.com/static/app.js', type: 'script', initiator: page, thirdParty: false });
    expect(fine).toBeNull();
    expect(match([ext], { url: 'https://cdn.jsdelivr.net/npm/vue@3/dist/vue.global.js', type: 'script', initiator: page, thirdParty: true })).toBeNull();
    const t0 = performance.now();
    for (let i = 0; i < 10_000; i++) match([ext], { url: `https://www.example-news.com/static/app-${i}.js?v=${i}`, type: 'script', initiator: page, thirdParty: false });
    console.log(`ubol: 10k first-party matches against the full set ${(performance.now() - t0).toFixed(0)} ms`);
  });
});
