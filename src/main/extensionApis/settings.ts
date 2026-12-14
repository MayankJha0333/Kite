import type { Session, WebContents } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { obj, str, type ApiCall, type Apis, type Emit } from './types';

const DEFAULTS: Record<string, unknown> = {
  'privacy.network.networkPredictionEnabled': true,
  'privacy.network.webRTCIPHandlingPolicy': 'default',
  'privacy.services.alternateErrorPagesEnabled': false,
  'privacy.services.autofillAddressEnabled': true,
  'privacy.services.autofillCreditCardEnabled': true,
  'privacy.services.passwordSavingEnabled': true,
  'privacy.services.safeBrowsingEnabled': false,
  'privacy.services.searchSuggestEnabled': true,
  'privacy.services.spellingServiceEnabled': false,
  'privacy.services.translationServiceEnabled': false,
  'privacy.websites.hyperlinkAuditingEnabled': false,
  'privacy.websites.referrersEnabled': true,
  'privacy.websites.doNotTrackEnabled': false,
  'privacy.websites.thirdPartyCookiesAllowed': true,
  'privacy.websites.topicsEnabled': false,
  'privacy.websites.protectedContentEnabled': true,
  'proxy.settings': { mode: 'system' },
};

export interface SettingsDeps {
  file: string;
  emit: Emit;
  withPermission(permission: string): string[];
  sessions(): Session[];
  pages(): WebContents[];
  log(msg: string): void;
}

type Controller = { eid: string; value: unknown };

export function createSettings(deps: SettingsDeps) {
  let held: Record<string, Controller[]> = {};
  try {
    held = JSON.parse(readFileSync(deps.file, 'utf8'));
  } catch {}
  const save = () => {
    try {
      writeFileSync(deps.file, JSON.stringify(held));
    } catch (err) {
      deps.log(`extension settings: ${(err as Error).message}`);
    }
  };

  const value = (name: string) => (held[name]?.at(-1) ?? { value: DEFAULTS[name] }).value;
  const level = (name: string, eid: string) => {
    const top = held[name]?.at(-1);
    return !top ? 'controllable_by_this_extension' : top.eid === eid ? 'controlled_by_this_extension' : 'controlled_by_other_extensions';
  };
  const known = (name: unknown): string => {
    if (typeof name !== 'string' || !Object.hasOwn(DEFAULTS, name)) throw new Error(`Kite has no setting ${String(name)}.`);
    return name;
  };
  const permissionOf = (name: string) => name.split('.')[0];

  function proxyConfig(v: unknown): Electron.ProxyConfig {
    const o = obj(v);
    const rules = obj(o.rules);
    const server = (p: unknown) => {
      const s = obj(p);
      return s.host ? `${str(s.scheme) || 'http'}://${str(s.host)}${typeof s.port === 'number' ? `:${s.port}` : ''}` : '';
    };
    switch (o.mode) {
      case 'direct':
        return { mode: 'direct' };
      case 'auto_detect':
        return { mode: 'auto_detect' };
      case 'pac_script': {
        const pac = obj(o.pacScript);
        const url = typeof pac.url === 'string' ? pac.url : `data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(str(pac.data)).toString('base64')}`;
        return { mode: 'pac_script', pacScript: url };
      }
      case 'fixed_servers': {
        const single = server(rules.singleProxy);
        const each = (['proxyForHttp', 'proxyForHttps', 'proxyForFtp', 'fallbackProxy'] as const)
          .map((k) => [k, server(rules[k])] as const)
          .filter(([, s]) => s)
          .map(([k, s]) => (k === 'fallbackProxy' ? s : `${k.slice(8).toLowerCase()}=${s}`));
        const bypass = Array.isArray(rules.bypassList) ? rules.bypassList.map(String).join(',') : '';
        return { mode: 'fixed_servers', proxyRules: single || each.join(';'), ...(bypass ? { proxyBypassRules: bypass } : {}) };
      }
      default:
        return { mode: 'system' };
    }
  }

  function apply(name: string) {
    if (name === 'proxy.settings') for (const ses of deps.sessions()) void ses.setProxy(proxyConfig(value(name))).catch((err) => deps.log(`proxy: ${(err as Error).message}`));
    if (name === 'privacy.network.webRTCIPHandlingPolicy') for (const page of deps.pages()) applyToPage(page);
  }
  function applyToPage(page: WebContents) {
    const policy = value('privacy.network.webRTCIPHandlingPolicy');
    if (held['privacy.network.webRTCIPHandlingPolicy']?.length && !page.isDestroyed()) page.setWebRTCIPHandlingPolicy(policy as Parameters<WebContents['setWebRTCIPHandlingPolicy']>[0]);
  }

  function changed(name: string) {
    apply(name);
    save();
    for (const eid of deps.withPermission(permissionOf(name))) deps.emit(`settings.onChange.${name}`, [{ value: value(name), levelOfControl: level(name, eid) }], eid);
  }

  function set({ eid, args }: ApiCall) {
    const name = known(args[0]);
    const details = obj(args[1]);
    if (!('value' in details)) throw new Error('A value is required.');
    held[name] = [...(held[name] ?? []).filter((c) => c.eid !== eid), { eid, value: JSON.parse(JSON.stringify(details.value)) }];
    changed(name);
  }

  function clear({ eid, args }: ApiCall) {
    const name = known(args[0]);
    if (!held[name]?.some((c) => c.eid === eid)) return;
    held[name] = held[name].filter((c) => c.eid !== eid);
    if (!held[name].length) delete held[name];
    changed(name);
  }

  function forget(eid: string) {
    for (const name of Object.keys(held)) if (held[name].some((c) => c.eid === eid)) clear({ eid, args: [name] } as ApiCall);
  }

  const gated = (run: (c: ApiCall) => unknown) => (c: ApiCall) => {
    const name = known(c.args[0]);
    const perm = permissionOf(name);
    const m = c.ses.extensions.getExtension(c.eid)?.manifest as { permissions?: string[]; optional_permissions?: string[] } | undefined;
    if (![m?.permissions, m?.optional_permissions].some((l) => Array.isArray(l) && l.includes(perm))) throw new Error(`The '${perm}' permission is required.`);
    return run(c);
  };

  const apis: Apis = {
    'settings.get': { run: gated(({ eid, args }) => ({ value: value(args[0] as string), levelOfControl: level(args[0] as string, eid) })) },
    'settings.set': { run: gated(set) },
    'settings.clear': { run: gated(clear) },
  };

  function applyToSession(ses: Session) {
    if (held['proxy.settings']?.length) void ses.setProxy(proxyConfig(value('proxy.settings'))).catch((err) => deps.log(`proxy: ${(err as Error).message}`));
  }

  return { apis, forget, applyToSession, applyToPage, proxyConfig };
}
