// chrome.declarativeNetRequest (DNR), as a pure module: parse and check Chrome's rule JSON,
// compile rules into an index, and decide what happens to a request. Nothing here touches
// Electron or the disk (see src/main/dnr.ts and network.ts for that).
//
// Matching follows Chrome's documented order (developer.chrome.com, declarativeNetRequest,
// "Rule evaluation"):
//  - per extension: the highest priority wins; at equal priority allow/allowAllRequests beat block,
//    block beats upgradeScheme, upgradeScheme beats redirect. An allow winner means "this extension
//    does nothing". modifyHeaders rules are handled apart, in the headers phases.
//  - across extensions: block beats upgradeScheme/redirect beats allow; between two rules of the
//    same type the more recently installed extension wins (extensions are passed oldest first).

export type ResourceType =
  | 'main_frame' | 'sub_frame' | 'stylesheet' | 'script' | 'image' | 'font' | 'object' | 'xmlhttprequest'
  | 'ping' | 'csp_report' | 'media' | 'websocket' | 'webtransport' | 'webbundle' | 'other';

export const RESOURCE_TYPES: readonly ResourceType[] = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest',
  'ping', 'csp_report', 'media', 'websocket', 'webtransport', 'webbundle', 'other',
];
const TYPE_BIT = new Map(RESOURCE_TYPES.map((t, i) => [t, 1 << i] as const));
const ALL_BUT_MAIN = RESOURCE_TYPES.reduce((m, t) => (t === 'main_frame' ? m : m | TYPE_BIT.get(t)!), 0);

const ELECTRON_TYPES: Record<string, ResourceType> = {
  mainFrame: 'main_frame', subFrame: 'sub_frame', stylesheet: 'stylesheet', script: 'script', image: 'image', font: 'font',
  object: 'object', xhr: 'xmlhttprequest', ping: 'ping', cspReport: 'csp_report', media: 'media', webSocket: 'websocket',
  webTransport: 'webtransport', webBundle: 'webbundle',
};
/** Electron's webRequest resourceType as DNR's name for it. */
export function resourceTypeOf(electronType: string): ResourceType {
  return ELECTRON_TYPES[electronType] ?? 'other';
}

export type ActionType = 'block' | 'allow' | 'allowAllRequests' | 'redirect' | 'upgradeScheme' | 'modifyHeaders';
const ACTIONS: readonly ActionType[] = ['block', 'allow', 'allowAllRequests', 'redirect', 'upgradeScheme', 'modifyHeaders'];

export interface HeaderOp {
  header: string;
  operation: 'append' | 'set' | 'remove';
  value?: string;
}
export interface QueryTransform {
  removeParams?: string[];
  addOrReplaceParams?: { key: string; value: string; replaceOnly?: boolean }[];
}
export interface UrlTransform {
  scheme?: string; host?: string; port?: string; path?: string; query?: string; queryTransform?: QueryTransform;
  fragment?: string; username?: string; password?: string;
}
export interface RedirectAction {
  url?: string;
  extensionPath?: string;
  regexSubstitution?: string;
  transform?: UrlTransform;
}
export interface DnrAction {
  type: ActionType;
  redirect?: RedirectAction;
  requestHeaders?: HeaderOp[];
  responseHeaders?: HeaderOp[];
}
export interface DnrCondition {
  urlFilter?: string;
  regexFilter?: string;
  isUrlFilterCaseSensitive?: boolean;
  initiatorDomains?: string[];
  excludedInitiatorDomains?: string[];
  requestDomains?: string[];
  excludedRequestDomains?: string[];
  resourceTypes?: ResourceType[];
  excludedResourceTypes?: ResourceType[];
  requestMethods?: string[];
  excludedRequestMethods?: string[];
  domainType?: 'firstParty' | 'thirdParty';
  tabIds?: number[];
  excludedTabIds?: number[];
}
export interface DnrRule {
  id: number;
  priority: number;
  action: DnrAction;
  condition: DnrCondition;
}

// ---- Reading rules ----

/** Can this regular expression be used as a regexFilter? Chrome uses RE2: no lookaround, no back-references. */
export function isRegexSupported(regex: string, caseSensitive = true): { isSupported: true } | { isSupported: false; reason: 'syntaxError' | 'memoryLimitExceeded' } {
  if (regex.length > 2048) return { isSupported: false, reason: 'memoryLimitExceeded' };
  for (let i = 0; i < regex.length; i++) {
    const c = regex[i];
    if (c === '\\') {
      if (/[1-9]/.test(regex[i + 1] ?? '')) return { isSupported: false, reason: 'syntaxError' };
      i++;
    } else if (c === '(' && regex[i + 1] === '?' && /^(=|!|<=|<!)/.test(regex.slice(i + 2, i + 4))) {
      return { isSupported: false, reason: 'syntaxError' };
    }
  }
  try {
    new RegExp(regex, caseSensitive ? '' : 'i');
  } catch {
    return { isSupported: false, reason: 'syntaxError' };
  }
  return { isSupported: true };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strList = (v: unknown): string[] | null => (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string') ? (v as string[]) : null);

function headerOps(v: unknown): HeaderOp[] | string {
  if (!Array.isArray(v) || v.length === 0) return 'empty header list';
  const out: HeaderOp[] = [];
  for (const o of v) {
    if (!isObj(o) || typeof o.header !== 'string' || !o.header) return 'bad header';
    if (o.operation !== 'append' && o.operation !== 'set' && o.operation !== 'remove') return 'bad header operation';
    if (o.operation === 'remove' ? o.value !== undefined : typeof o.value !== 'string') return 'bad header value';
    out.push(o.value === undefined ? { header: o.header, operation: o.operation } : { header: o.header, operation: o.operation, value: o.value as string });
  }
  return out;
}

/** One rule as Chrome would accept it, or the reason it would not. Never throws. */
export function parseRule(raw: unknown): { rule: DnrRule } | { error: string } {
  if (!isObj(raw)) return { error: 'not an object' };
  const { id, priority = 1, action, condition } = raw;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) return { error: 'bad id' };
  if (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 1) return { error: 'bad priority' };
  if (!isObj(action) || !ACTIONS.includes(action.type as ActionType)) return { error: 'bad action' };
  if (!isObj(condition)) return { error: 'bad condition' };
  const type = action.type as ActionType;
  const act: DnrAction = { type };
  if (type === 'redirect') {
    const r = action.redirect;
    if (!isObj(r)) return { error: 'redirect without a target' };
    const given = ['url', 'extensionPath', 'regexSubstitution', 'transform'].filter((k) => r[k] !== undefined);
    if (given.length !== 1) return { error: 'redirect needs exactly one target' };
    if (r.url !== undefined && (typeof r.url !== 'string' || !/^[a-z][a-z0-9+.-]*:/i.test(r.url))) return { error: 'bad redirect url' };
    if (r.extensionPath !== undefined && (typeof r.extensionPath !== 'string' || !r.extensionPath.startsWith('/'))) return { error: 'bad extensionPath' };
    if (r.regexSubstitution !== undefined && (typeof r.regexSubstitution !== 'string' || !isObj(condition) || typeof condition.regexFilter !== 'string')) return { error: 'regexSubstitution needs regexFilter' };
    if (r.transform !== undefined && !isObj(r.transform)) return { error: 'bad transform' };
    act.redirect = r as RedirectAction;
  } else if (type === 'modifyHeaders') {
    if (action.requestHeaders === undefined && action.responseHeaders === undefined) return { error: 'modifyHeaders without headers' };
    for (const k of ['requestHeaders', 'responseHeaders'] as const) {
      if (action[k] === undefined) continue;
      const ops = headerOps(action[k]);
      if (typeof ops === 'string') return { error: ops };
      act[k] = ops;
    }
  }
  if (condition.responseHeaders !== undefined || condition.excludedResponseHeaders !== undefined) return { error: 'unsupported: responseHeaders condition' };
  const c: DnrCondition = {};
  if (condition.urlFilter !== undefined) {
    if (typeof condition.urlFilter !== 'string' || !condition.urlFilter || condition.urlFilter.startsWith('||*')) return { error: 'bad urlFilter' };
    c.urlFilter = condition.urlFilter;
  }
  if (condition.regexFilter !== undefined) {
    if (c.urlFilter !== undefined) return { error: 'urlFilter and regexFilter together' };
    if (typeof condition.regexFilter !== 'string' || !condition.regexFilter) return { error: 'bad regexFilter' };
    if (!isRegexSupported(condition.regexFilter, true).isSupported) return { error: 'unsupported regexFilter' };
    c.regexFilter = condition.regexFilter;
  }
  if (condition.isUrlFilterCaseSensitive !== undefined) c.isUrlFilterCaseSensitive = condition.isUrlFilterCaseSensitive === true;
  for (const k of ['initiatorDomains', 'excludedInitiatorDomains', 'requestDomains', 'excludedRequestDomains'] as const) {
    if (condition[k] === undefined) continue;
    const l = strList(condition[k]);
    if (!l) return { error: `bad ${k}` };
    c[k] = l.map((d) => d.toLowerCase());
  }
  for (const k of ['resourceTypes', 'excludedResourceTypes'] as const) {
    if (condition[k] === undefined) continue;
    const l = strList(condition[k]);
    if (!l || !l.every((t) => TYPE_BIT.has(t as ResourceType))) return { error: `bad ${k}` };
    c[k] = l as ResourceType[];
  }
  for (const k of ['requestMethods', 'excludedRequestMethods'] as const) {
    if (condition[k] === undefined) continue;
    const l = strList(condition[k]);
    if (!l) return { error: `bad ${k}` };
    c[k] = l.map((m) => m.toLowerCase());
  }
  if (condition.domainType !== undefined) {
    if (condition.domainType !== 'firstParty' && condition.domainType !== 'thirdParty') return { error: 'bad domainType' };
    c.domainType = condition.domainType;
  }
  for (const k of ['tabIds', 'excludedTabIds'] as const) {
    if (condition[k] === undefined) continue;
    const l = condition[k];
    if (!Array.isArray(l) || l.length === 0 || !l.every((n) => typeof n === 'number' && Number.isInteger(n))) return { error: `bad ${k}` };
    c[k] = l as number[];
  }
  if (type === 'allowAllRequests' && !(c.resourceTypes && c.resourceTypes.every((t) => t === 'main_frame' || t === 'sub_frame'))) return { error: 'allowAllRequests needs main_frame or sub_frame resourceTypes' };
  return { rule: { id, priority, action: act, condition: c } };
}

export interface ParsedRules {
  rules: DnrRule[];
  /** Rules Chrome would not accept (or that Kite cannot run), including repeated ids. */
  dropped: number;
  /** Why, as a count per reason. */
  reasons: Record<string, number>;
}

/** Read a rules file's content. Bad rules are dropped and counted, never thrown. */
export function parseRules(json: unknown): ParsedRules {
  const out: ParsedRules = { rules: [], dropped: 0, reasons: {} };
  if (!Array.isArray(json)) return out;
  const seen = new Set<number>();
  for (const raw of json) {
    const r = parseRule(raw);
    const reason = 'error' in r ? r.error : seen.has(r.rule.id) ? 'duplicate id' : '';
    if (reason) {
      out.dropped++;
      out.reasons[reason] = (out.reasons[reason] ?? 0) + 1;
      continue;
    }
    if ('rule' in r) {
      seen.add(r.rule.id);
      out.rules.push(r.rule);
    }
  }
  return out;
}

// ---- Compiling ----

interface Compiled {
  rule: DnrRule;
  typeMask: number;
  methods?: Set<string>;
  exMethods?: Set<string>;
  initiators?: Set<string>;
  exInitiators?: Set<string>;
  reqDomains?: Set<string>;
  exReqDomains?: Set<string>;
  tabs?: Set<number>;
  exTabs?: Set<number>;
  /** Built on first use: most of 100k rules are never asked about. */
  re: RegExp | null | undefined;
  source: string;
  flags: string;
  /** Match against the lowercase URL (case-insensitive urlFilter). */
  onLower: boolean;
  hasPattern: boolean;
  /** Text every matching URL contains (lowercase), checked before the pattern is built. */
  lit: string;
}

export interface Ruleset {
  id: string;
  count: number;
  byHost: Map<string, Compiled[]>;
  byToken: Map<string, Compiled[]>;
  rest: Compiled[];
  /** Static rules switched off through updateStaticRules. */
  disabled: Set<number>;
}

const SEP = '(?:[^a-zA-Z0-9_.%-]|$)';
const esc = (s: string) => s.replace(/[.+?${}()|[\]\\/]/g, '\\$&');

/** Chrome's urlFilter syntax as a regular expression source (for a lowercase URL when case-insensitive). */
export function urlFilterToRegex(filter: string): string {
  let f = filter;
  let src = '';
  if (f.startsWith('||')) {
    src = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^\\/?#]*\\.)?';
    f = f.slice(2);
  } else if (f.startsWith('|')) {
    src = '^';
    f = f.slice(1);
  }
  let end = '';
  if (f.endsWith('|')) {
    end = '$';
    f = f.slice(0, -1);
  }
  for (const ch of f) src += ch === '*' ? '.*' : ch === '^' ? SEP : esc(ch);
  return src + end;
}


/** A part of a urlFilter every matching URL must contain, used to find candidate rules fast. */
function indexKey(filter: string): { host: string } | { token: string } | null {
  let f = filter.toLowerCase();
  const domainAnchor = f.startsWith('||');
  const startAnchor = f.startsWith('|') && !domainAnchor;
  f = f.slice(domainAnchor ? 2 : startAnchor ? 1 : 0);
  const endAnchor = f.endsWith('|');
  if (endAnchor) f = f.slice(0, -1);
  if (domainAnchor) {
    const m = /^[a-z0-9.-]+/.exec(f);
    const after = m ? f.slice(m[0].length) : '';
    if (m && (after === '' ? endAnchor : /^[/^:?]/.test(after)) && !m[0].startsWith('.') && !m[0].endsWith('.')) return { host: m[0] };
  }
  let best = '';
  const runs = f.matchAll(/[a-z0-9]+/g);
  for (const m of runs) {
    const start = m.index!;
    const end = start + m[0].length;
    const leftOk = start > 0 ? f[start - 1] !== '*' : domainAnchor || startAnchor;
    const rightOk = end < f.length ? f[end] !== '*' : endAnchor;
    if (leftOk && rightOk && m[0].length > best.length && m[0].length >= 2) best = m[0];
  }
  return best ? { token: best } : null;
}

const toSet = <T>(l: T[] | undefined) => (l ? new Set(l) : undefined);

function compileRule(rule: DnrRule): Compiled {
  const c = rule.condition;
  let mask = c.resourceTypes ? c.resourceTypes.reduce((m, t) => m | TYPE_BIT.get(t)!, 0) : ALL_BUT_MAIN;
  if (c.excludedResourceTypes) for (const t of c.excludedResourceTypes) mask &= ~TYPE_BIT.get(t)!;
  const cs = c.isUrlFilterCaseSensitive === true;
  const onLower = c.urlFilter !== undefined && !cs;
  const source = c.urlFilter !== undefined ? urlFilterToRegex(onLower ? c.urlFilter.toLowerCase() : c.urlFilter) : (c.regexFilter ?? '');
  return {
    rule, typeMask: mask, methods: toSet(c.requestMethods), exMethods: toSet(c.excludedRequestMethods),
    initiators: toSet(c.initiatorDomains), exInitiators: toSet(c.excludedInitiatorDomains),
    reqDomains: toSet(c.requestDomains), exReqDomains: toSet(c.excludedRequestDomains),
    tabs: toSet(c.tabIds), exTabs: toSet(c.excludedTabIds),
    re: undefined, source, flags: c.regexFilter !== undefined && !cs ? 'i' : '', onLower,
    hasPattern: c.urlFilter !== undefined || c.regexFilter !== undefined,
    lit: c.urlFilter === undefined || !onLower ? '' : (c.urlFilter.toLowerCase().split(/[*^|]/).sort((a, b) => b.length - a.length)[0] ?? ''),
  };
}

const push = <K>(m: Map<K, Compiled[]>, k: K, c: Compiled) => {
  const l = m.get(k);
  if (l) l.push(c);
  else m.set(k, [c]);
};

/** Index rules so a request only looks at the few rules that could match it. */
export function compileRuleset(rules: DnrRule[], id = ''): Ruleset {
  const rs: Ruleset = { id, count: rules.length, byHost: new Map(), byToken: new Map(), rest: [], disabled: new Set() };
  for (const rule of rules) {
    const c = compileRule(rule);
    const key = rule.condition.urlFilter !== undefined ? indexKey(rule.condition.urlFilter) : null;
    if (key && 'host' in key) push(rs.byHost, key.host, c);
    else if (key) push(rs.byToken, key.token, c);
    else if (rule.condition.requestDomains && !rule.condition.regexFilter) for (const d of c.reqDomains!) push(rs.byHost, d, c);
    else rs.rest.push(c);
  }
  return rs;
}

// ---- Matching ----

export interface MatchRequest {
  url: string;
  type: ResourceType;
  method?: string;
  /** The page or frame that made the request (an address or an origin); none for typed-in navigations. */
  initiator?: string;
  tabId?: number;
  /** Not the same site as the initiator. When omitted a plain last-two-labels check is used. */
  thirdParty?: boolean;
  /** Per extension: a higher-or-equal priority allowAllRequests already covers this request's frame. */
  allowAllPriority?: (extensionId: string) => number | undefined;
}

export interface ExtensionRules {
  extensionId: string;
  /** Static rulesets that are on, then dynamic, then session. */
  rulesets: Ruleset[];
}

export interface DnrDecision {
  type: 'block' | 'allow' | 'allowAllRequests' | 'upgradeScheme' | 'redirect';
  extensionId: string;
  rulesetId: string;
  ruleId: number;
  priority: number;
  /** For upgradeScheme and redirect: where to go. */
  url?: string;
}

interface Ctx {
  req: MatchRequest;
  url: string;
  lower: string;
  host: string;
  hostChain: string[];
  tokens: string[];
  initHost: string;
  initChain: string[];
  bit: number;
  method: string;
  thirdParty: boolean;
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return '';
  }
};
const chainOf = (host: string): string[] => {
  const out: string[] = [];
  let h = host;
  while (h) {
    out.push(h);
    const i = h.indexOf('.');
    if (i < 0) break;
    h = h.slice(i + 1);
  }
  return out;
};
const site = (host: string) => host.split('.').slice(-2).join('.');

function prepare(req: MatchRequest): Ctx {
  const url = req.url.split('#')[0];
  const lower = url.toLowerCase();
  const host = hostOf(url);
  const initHost = req.initiator ? hostOf(req.initiator.includes('://') ? req.initiator : `https://${req.initiator}`) : '';
  return {
    req, url, lower, host, hostChain: chainOf(host), tokens: [...new Set(lower.match(/[a-z0-9]+/g) ?? [])],
    initHost, initChain: chainOf(initHost), bit: TYPE_BIT.get(req.type) ?? TYPE_BIT.get('other')!,
    method: (req.method ?? 'get').toLowerCase(),
    thirdParty: req.thirdParty ?? (initHost !== '' && site(initHost) !== site(host)),
  };
}

const inSet = (s: Set<string>, chain: string[]) => chain.some((h) => s.has(h));

function matches(c: Compiled, x: Ctx): boolean {
  if (!(c.typeMask & x.bit)) return false;
  const k = c.rule.condition;
  if (c.methods && !c.methods.has(x.method)) return false;
  if (c.exMethods?.has(x.method)) return false;
  if (k.domainType && (k.domainType === 'thirdParty') !== x.thirdParty) return false;
  if (c.initiators && !inSet(c.initiators, x.initChain)) return false;
  if (c.exInitiators && inSet(c.exInitiators, x.initChain)) return false;
  if (c.reqDomains && !inSet(c.reqDomains, x.hostChain)) return false;
  if (c.exReqDomains && inSet(c.exReqDomains, x.hostChain)) return false;
  if (c.tabs && !(x.req.tabId !== undefined && c.tabs.has(x.req.tabId))) return false;
  if (c.exTabs && x.req.tabId !== undefined && c.exTabs.has(x.req.tabId)) return false;
  if (!c.hasPattern) return true;
  if (c.lit.length > 2 && !x.lower.includes(c.lit)) return false;
  if (c.re === undefined) {
    try {
      c.re = new RegExp(c.source, c.flags);
    } catch {
      c.re = null;
    }
  }
  return c.re !== null && c.re.test(c.onLower ? x.lower : x.url);
}

/** Every rule of a set that could match this request, before its conditions are checked. */
function* candidates(rs: Ruleset, x: Ctx): Generator<Compiled> {
  for (const h of x.hostChain) yield* rs.byHost.get(h) ?? [];
  for (const t of x.tokens) yield* rs.byToken.get(t) ?? [];
  yield* rs.rest;
}

const RANK: Record<ActionType, number> = { allow: 0, allowAllRequests: 0, block: 1, upgradeScheme: 2, redirect: 3, modifyHeaders: 4 };

function upgraded(url: string): string | null {
  const m = /^(http|ws)(:\/\/)/i.exec(url);
  if (!m) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  u.protocol = m[1].toLowerCase() === 'http' ? 'https:' : 'wss:';
  if (u.port === '80') u.port = '';
  return u.href;
}

function transformed(url: string, t: UrlTransform): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  try {
    if (t.scheme !== undefined) u.protocol = t.scheme;
    if (t.username !== undefined) u.username = t.username;
    if (t.password !== undefined) u.password = t.password;
    if (t.host !== undefined) u.hostname = t.host;
    if (t.port !== undefined) u.port = t.port;
    if (t.path !== undefined) u.pathname = t.path;
    if (t.query !== undefined) u.search = t.query;
    if (t.fragment !== undefined) u.hash = t.fragment;
    const q = t.queryTransform;
    if (q) {
      for (const k of q.removeParams ?? []) u.searchParams.delete(k);
      for (const p of q.addOrReplaceParams ?? []) {
        if (u.searchParams.has(p.key)) u.searchParams.set(p.key, p.value);
        else if (!p.replaceOnly) u.searchParams.append(p.key, p.value);
      }
    }
  } catch {
    return null;
  }
  return u.href;
}

/** Where a redirect rule sends this request, or null when it can't (or would only send it where it already is). */
function redirectTarget(c: Compiled, x: Ctx, extensionId: string): string | null {
  const r = c.rule.action.redirect!;
  let to: string | null = null;
  if (r.url !== undefined) to = r.url;
  else if (r.extensionPath !== undefined) to = `chrome-extension://${extensionId}${r.extensionPath}`;
  else if (r.transform) to = transformed(x.url, r.transform);
  else if (r.regexSubstitution !== undefined && c.re) {
    const m = c.re.exec(x.url);
    if (m) to = r.regexSubstitution.replace(/\\(\d)/g, (_, d: string) => m[Number(d)] ?? '');
  }
  return to && to !== x.url ? to : null;
}

/** What each extension that has an opinion does to this request (oldest extension first). */
export function winners(exts: ExtensionRules[], req: MatchRequest): DnrDecision[] {
  const x = prepare(req);
  const out: DnrDecision[] = [];
  for (const ext of exts) {
    const floor = req.allowAllPriority?.(ext.extensionId) ?? 0;
    let best: { c: Compiled; rulesetId: string; to?: string } | null = null;
    for (const rs of ext.rulesets) {
      for (const c of candidates(rs, x)) {
        const r = c.rule;
        if (r.action.type === 'modifyHeaders' || r.priority <= floor || rs.disabled.has(r.id)) continue;
        if (best && (r.priority < best.c.rule.priority || (r.priority === best.c.rule.priority && RANK[r.action.type] >= RANK[best.c.rule.action.type]))) continue;
        if (!matches(c, x)) continue;
        let to: string | undefined;
        if (r.action.type === 'redirect') to = redirectTarget(c, x, ext.extensionId) ?? undefined;
        else if (r.action.type === 'upgradeScheme') to = upgraded(x.url) ?? undefined;
        if ((r.action.type === 'redirect' || r.action.type === 'upgradeScheme') && !to) continue;
        best = { c, rulesetId: rs.id, to };
      }
    }
    if (best) out.push({ type: best.c.rule.action.type as DnrDecision['type'], extensionId: ext.extensionId, rulesetId: best.rulesetId, ruleId: best.c.rule.id, priority: best.c.rule.priority, ...(best.to ? { url: best.to } : {}) });
  }
  return out;
}

const ACROSS: Record<DnrDecision['type'], number> = { block: 0, upgradeScheme: 1, redirect: 1, allow: 2, allowAllRequests: 2 };

/** Pick the one thing to do from each extension's decision (given oldest extension first). */
export function decide(ws: DnrDecision[]): DnrDecision | null {
  let best: DnrDecision | null = null;
  // Oldest first, so a later (more recently installed) extension wins a tie.
  for (const d of ws) if (!best || ACROSS[d.type] <= ACROSS[best.type]) best = d;
  return best;
}

/** The one thing to do to a request, or null to leave it alone. */
export function match(exts: ExtensionRules[], req: MatchRequest): DnrDecision | null {
  return decide(winners(exts, req));
}

// ---- Headers ----

export interface HeaderChange {
  extensionId: string;
  rulesetId: string;
  ruleId: number;
  priority: number;
  ops: HeaderOp[];
}

/**
 * modifyHeaders rules that apply to a request: newest extension first, then highest priority first.
 * A rule is skipped when an allow or allowAllRequests of the same extension with a priority at least
 * as high matched.
 */
export function matchHeaders(exts: ExtensionRules[], req: MatchRequest, phase: 'request' | 'response'): HeaderChange[] {
  const x = prepare(req);
  const out: HeaderChange[] = [];
  for (const ext of [...exts].reverse()) {
    const found: HeaderChange[] = [];
    let allowAt = req.allowAllPriority?.(ext.extensionId) ?? 0;
    for (const rs of ext.rulesets) {
      for (const c of candidates(rs, x)) {
        const r = c.rule;
        if (rs.disabled.has(r.id)) continue;
        const isAllow = r.action.type === 'allow' || r.action.type === 'allowAllRequests';
        const ops = phase === 'request' ? r.action.requestHeaders : r.action.responseHeaders;
        if (!isAllow && !(r.action.type === 'modifyHeaders' && ops)) continue;
        if (isAllow && r.priority <= allowAt) continue;
        if (!matches(c, x)) continue;
        if (isAllow) allowAt = r.priority;
        else found.push({ extensionId: ext.extensionId, rulesetId: rs.id, ruleId: r.id, priority: r.priority, ops: ops! });
      }
    }
    found.sort((a, b) => b.priority - a.priority);
    out.push(...found.filter((f) => f.priority > allowAt));
  }
  return out;
}

/**
 * Apply header changes in order (headers is edited in place; names compared without case). `multi`:
 * values are lists (response headers). Once a header was removed nothing else touches it; once set,
 * only append can.
 */
export function applyHeaderOps(headers: Record<string, string | string[]>, changes: HeaderChange[], multi: boolean): boolean {
  const state = new Map<string, 'set' | 'removed' | 'appended'>();
  const keyOf = (name: string) => Object.keys(headers).find((k) => k.toLowerCase() === name);
  let changed = false;
  for (const ch of changes) {
    for (const op of ch.ops) {
      const name = op.header.toLowerCase();
      const st = state.get(name);
      if (st === 'removed' || (st && op.operation !== 'append')) continue;
      const key = keyOf(name);
      if (op.operation === 'remove') {
        if (key !== undefined) delete headers[key];
        state.set(name, 'removed');
        changed = true;
      } else if (op.operation === 'set') {
        if (key !== undefined) delete headers[key];
        headers[op.header] = multi ? [op.value!] : op.value!;
        state.set(name, 'set');
        changed = true;
      } else {
        const cur = key === undefined ? undefined : headers[key];
        if (cur === undefined) headers[op.header] = multi ? [op.value!] : op.value!;
        else if (Array.isArray(cur)) cur.push(op.value!);
        else headers[key!] = `${cur}, ${op.value}`;
        state.set(name, st ?? 'appended');
        changed = true;
      }
    }
  }
  return changed;
}
