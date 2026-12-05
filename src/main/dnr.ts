// chrome.declarativeNetRequest for extensions loaded into Kite's sessions. Electron has no DNR, so
// Kite keeps each extension's rules itself and network.ts asks this module about every request
// (Electron allows one webRequest listener per session, so DNR plugs into Kite's own).
//
//   dnr.load(ses, { id, path, version, dataDir })   an extension was loaded (or enabled) in a session
//   dnr.unload(ses, id)                             it was removed, disabled, or the session is going
//   dnr.handle(id, method, args)                    the extension called chrome.declarativeNetRequest.<method>
//
// Static rulesets come from the manifest (read once per extension version), dynamic rules are saved
// in the extension's data folder, session rules live in memory.

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Session } from 'electron';
import {
  applyHeaderOps, compileRuleset, decide, isRegexSupported, matchHeaders, parseRule, parseRules, resourceTypeOf, winners,
  type DnrDecision, type DnrRule, type ExtensionRules, type MatchRequest, type Ruleset,
} from '../shared/dnr';

export const MAX_DYNAMIC_RULES = 30_000;
export const MAX_SESSION_RULES = 5_000;
export const MAX_REGEX_RULES = 1_000;
export const MAX_ENABLED_STATIC_RULESETS = 50;
/** Rules every extension may enable across its static rulesets (Chrome's global pool). */
export const STATIC_RULE_POOL = 330_000;
const MATCH_KEEP_MS = 5 * 60_000;
const MATCH_KEEP_MAX = 2000;

export interface DnrExtension {
  id: string;
  /** The unpacked extension folder. */
  path: string;
  version: string;
  /** Where dynamic rules are kept (the extension's data folder). */
  dataDir: string;
}

/** What a request is, as network.ts sees it (Electron's names). */
export interface DnrRequest {
  url: string;
  /** Electron's webRequest resourceType. */
  type: string;
  method: string;
  /** The tab (webContents id): also what chrome's tabId is here. */
  tabId: number;
  /** The frame that made the request; none for a navigation typed or clicked from Kite's own UI. */
  initiator?: string;
  thirdParty: boolean;
}

export interface MatchedRule {
  rule: { ruleId: number; rulesetId: string };
  tabId: number;
  timeStamp: number;
}

interface StaticSet {
  id: string;
  path: string;
  enabledByDefault: boolean;
  ruleset: Ruleset | null;
  count: number;
}

interface State {
  ext: DnrExtension;
  statics: StaticSet[];
  enabled: Set<string>;
  /** Static rules switched off one by one (updateStaticRules). */
  disabledRules: Record<string, number[]>;
  dynamic: DnrRule[];
  session: DnrRule[];
  dynamicSet: Ruleset;
  sessionSet: Ruleset;
  view: ExtensionRules;
  matches: MatchedRule[];
  badge: boolean;
  /** Per tab: how many requests this extension acted on since the last navigation. */
  actions: Map<number, number>;
  ready: Promise<void>;
  /** Make a stale load stop touching the state. */
  gen: number;
}

interface Saved {
  dynamic?: unknown;
  enabledRulesets?: string[];
  disabledRules?: Record<string, number[]>;
}

export interface DnrDeps {
  log(msg: string): void;
}

type Covered = { priority: number; origin?: string };

export function createDnr(deps: DnrDeps) {
  const states = new Map<string, State>();
  /** Extensions in a session, oldest first (installation order). */
  const inSession = new WeakMap<Session, string[]>();
  /** Static rulesets, once per extension version. */
  const staticCache = new Map<string, Promise<{ ruleset: Ruleset; count: number; dropped: number } | null>>();
  /** allowAllRequests: per tab, per extension, the frames it covers. */
  const covered = new Map<number, Map<string, Covered>>();
  const listeners = new Set<(extensionId: string, info: { request: { url: string; tabId: number; type: string; method: string }; rule: { ruleId: number; rulesetId: string } }) => void>();

  const empty = (id: string): Ruleset => compileRuleset([], id);

  function rebuild(st: State) {
    const rulesets: Ruleset[] = [];
    for (const s of st.statics) {
      if (!s.ruleset || !st.enabled.has(s.id)) continue;
      s.ruleset.disabled = new Set(st.disabledRules[s.id] ?? []);
      rulesets.push(s.ruleset);
    }
    rulesets.push(st.dynamicSet, st.sessionSet);
    st.view = { extensionId: st.ext.id, rulesets };
  }

  const setOf = (rules: DnrRule[], id: string) => compileRuleset(rules, id);

  async function readJson(file: string): Promise<unknown> {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch {
      return null;
    }
  }

  async function loadStatic(ext: DnrExtension, s: StaticSet): Promise<StaticSet['ruleset']> {
    const key = `${ext.id}@${ext.version}:${s.id}:${ext.path}`;
    let p = staticCache.get(key);
    if (!p) {
      p = (async () => {
        const json = await readJson(join(ext.path, s.path));
        if (json === null) return null;
        const parsed = parseRules(json);
        if (parsed.dropped) deps.log(`dnr: ${ext.id} ${s.id}: ${parsed.dropped} of ${parsed.dropped + parsed.rules.length} rules dropped ${JSON.stringify(parsed.reasons)}`);
        return { ruleset: compileRuleset(parsed.rules, s.id), count: parsed.rules.length, dropped: parsed.dropped };
      })();
      staticCache.set(key, p);
    }
    const r = await p;
    if (!r) return null;
    s.count = r.count;
    // A copy: which rules are switched off differs per extension state.
    return { ...r.ruleset, disabled: new Set() };
  }

  const savePath = (ext: DnrExtension) => join(ext.dataDir, 'dnr.json');
  let writing: Promise<void> = Promise.resolve();
  function persist(st: State) {
    const data: Saved = { dynamic: st.dynamic, enabledRulesets: [...st.enabled], disabledRules: st.disabledRules };
    writing = writing
      .then(async () => {
        await mkdir(st.ext.dataDir, { recursive: true });
        await writeFile(savePath(st.ext), JSON.stringify(data));
      })
      .catch((err) => deps.log(`dnr: couldn’t save rules for ${st.ext.id}: ${(err as Error).message}`));
  }

  /** An extension is in this session now (also when it was updated or turned back on). */
  function load(ses: Session, ext: DnrExtension): Promise<void> {
    const old = states.get(ext.id);
    const gen = (old?.gen ?? 0) + 1;
    const st: State = {
      ext, statics: [], enabled: new Set(), disabledRules: {}, dynamic: [], session: old?.ext.version === ext.version ? old.session : [],
      dynamicSet: empty('_dynamic'), sessionSet: empty('_session'), view: { extensionId: ext.id, rulesets: [] },
      matches: [], badge: false, actions: new Map(), ready: Promise.resolve(), gen,
    };
    states.set(ext.id, st);
    const list = (inSession.get(ses) ?? []).filter((x) => x !== ext.id);
    list.push(ext.id);
    inSession.set(ses, list);
    st.ready = (async () => {
      const manifest = (await readJson(join(ext.path, 'manifest.json'))) as { declarative_net_request?: { rule_resources?: { id?: string; enabled?: boolean; path?: string }[] } } | null;
      const saved = ((await readJson(savePath(ext))) ?? {}) as Saved;
      if (st.gen !== gen) return;
      for (const r of manifest?.declarative_net_request?.rule_resources ?? []) {
        if (typeof r.id === 'string' && typeof r.path === 'string') st.statics.push({ id: r.id, path: r.path, enabledByDefault: r.enabled === true, ruleset: null, count: 0 });
      }
      st.enabled = new Set(Array.isArray(saved.enabledRulesets) ? saved.enabledRulesets.filter((id) => st.statics.some((s) => s.id === id)) : st.statics.filter((s) => s.enabledByDefault).map((s) => s.id));
      st.disabledRules = saved.disabledRules && typeof saved.disabledRules === 'object' ? saved.disabledRules : {};
      const dyn = parseRules(saved.dynamic);
      st.dynamic = dyn.rules;
      st.dynamicSet = setOf(st.dynamic, '_dynamic');
      st.sessionSet = setOf(st.session, '_session');
      for (const s of st.statics) {
        if (!st.enabled.has(s.id)) continue;
        s.ruleset = await loadStatic(ext, s);
        if (st.gen !== gen) return;
        rebuild(st); // each ruleset starts working as soon as it is ready
        await new Promise((r) => setImmediate(r)); // keep the app responsive between big rulesets
      }
      rebuild(st);
    })().catch((err) => deps.log(`dnr: couldn’t load rules for ${ext.id}: ${(err as Error).message}`));
    return st.ready;
  }

  function unload(ses: Session, id: string) {
    inSession.set(ses, (inSession.get(ses) ?? []).filter((x) => x !== id));
    // The state goes when no session has the extension any more (rules stay on disk).
    if (!states.has(id)) return;
    const st = states.get(id)!;
    if (!(inSession.get(ses) ?? []).includes(id)) {
      st.gen++;
      states.delete(id);
      for (const m of covered.values()) m.delete(id);
    }
  }

  /** Is any extension's DNR listening in this session? (A cheap check before a request is looked at.) */
  const active = (ses: Session) => (inSession.get(ses)?.length ?? 0) > 0;

  function views(ses: Session): ExtensionRules[] {
    const out: ExtensionRules[] = [];
    for (const id of inSession.get(ses) ?? []) {
      const st = states.get(id);
      if (st && st.view.rulesets.length > 0) out.push(st.view);
    }
    return out;
  }

  // ---- Matching a request ----

  const originOf = (u: string | undefined) => {
    try {
      return u ? new URL(u).origin : '';
    } catch {
      return '';
    }
  };

  function toMatch(r: DnrRequest): MatchRequest {
    const origin = originOf(r.initiator);
    return {
      url: r.url, type: resourceTypeOf(r.type), method: r.method, initiator: r.initiator, tabId: r.tabId, thirdParty: r.thirdParty,
      allowAllPriority: (ext) => {
        const c = covered.get(r.tabId)?.get(ext);
        return c && (c.origin === undefined || c.origin === origin) ? c.priority : undefined;
      },
    };
  }

  function record(d: DnrDecision, r: DnrRequest) {
    const st = states.get(d.extensionId);
    if (!st) return;
    const now = Date.now();
    st.matches.push({ rule: { ruleId: d.ruleId, rulesetId: d.rulesetId }, tabId: r.tabId, timeStamp: now });
    if (st.matches.length > MATCH_KEEP_MAX) st.matches.splice(0, st.matches.length - MATCH_KEEP_MAX / 2);
    if (d.type === 'block' || d.type === 'redirect' || d.type === 'upgradeScheme') st.actions.set(r.tabId, (st.actions.get(r.tabId) ?? 0) + 1);
    for (const l of listeners) l(d.extensionId, { request: { url: r.url, tabId: r.tabId, type: resourceTypeOf(r.type), method: r.method }, rule: { ruleId: d.ruleId, rulesetId: d.rulesetId } });
  }

  /** What to do with a request before it goes out: cancel it, send it elsewhere, or leave it. */
  function beforeRequest(ses: Session, r: DnrRequest): { cancel: true } | { redirectURL: string } | null {
    const exts = views(ses);
    if (exts.length === 0) return null;
    const type = resourceTypeOf(r.type);
    if (type === 'main_frame') {
      covered.delete(r.tabId);
      for (const id of inSession.get(ses) ?? []) states.get(id)?.actions.delete(r.tabId);
    }
    const ws = winners(exts, toMatch(r));
    if (type === 'main_frame' || type === 'sub_frame') {
      for (const w of ws) {
        if (w.type !== 'allowAllRequests') continue;
        let m = covered.get(r.tabId);
        if (!m) covered.set(r.tabId, (m = new Map()));
        m.set(w.extensionId, { priority: w.priority, origin: type === 'sub_frame' ? originOf(r.url) : undefined });
      }
    }
    const d = decide(ws);
    if (!d) return null;
    record(d, r);
    if (d.type === 'block') return { cancel: true };
    if ((d.type === 'redirect' || d.type === 'upgradeScheme') && d.url) return { redirectURL: d.url };
    return null;
  }

  /** modifyHeaders on a request's headers (edited in place). True when something changed. */
  function requestHeaders(ses: Session, r: DnrRequest, headers: Record<string, string>): boolean {
    const exts = views(ses);
    if (exts.length === 0) return false;
    const changes = matchHeaders(exts, toMatch(r), 'request');
    if (changes.length === 0) return false;
    for (const c of changes) record({ type: 'allow', extensionId: c.extensionId, rulesetId: c.rulesetId, ruleId: c.ruleId, priority: c.priority }, r);
    return applyHeaderOps(headers, changes, false);
  }

  /** modifyHeaders on a response's headers (a copy the caller owns; edited in place). */
  function responseHeaders(ses: Session, r: DnrRequest, headers: Record<string, string[]>): boolean {
    const exts = views(ses);
    if (exts.length === 0) return false;
    const changes = matchHeaders(exts, toMatch(r), 'response');
    if (changes.length === 0) return false;
    for (const c of changes) record({ type: 'allow', extensionId: c.extensionId, rulesetId: c.rulesetId, ruleId: c.ruleId, priority: c.priority }, r);
    return applyHeaderOps(headers, changes, true);
  }

  // ---- chrome.declarativeNetRequest.* called by an extension ----

  const fail = (msg: string): never => {
    throw new Error(msg);
  };
  const regexCount = (rules: DnrRule[]) => rules.filter((r) => r.condition.regexFilter !== undefined).length;
  const staticInUse = (st: State) => st.statics.filter((s) => st.enabled.has(s.id)).reduce((n, s) => n + s.count, 0);

  /** Chrome's updateDynamicRules / updateSessionRules: all changes or none. */
  function updateRules(st: State, kind: 'dynamic' | 'session', args: { addRules?: unknown[]; removeRuleIds?: number[] }): void {
    const current = kind === 'dynamic' ? st.dynamic : st.session;
    const remove = new Set(args.removeRuleIds ?? []);
    const kept = current.filter((r) => !remove.has(r.id));
    const ids = new Set(kept.map((r) => r.id));
    const added: DnrRule[] = [];
    for (const raw of args.addRules ?? []) {
      const p = parseRule(raw);
      if ('error' in p) fail(`Rule with id ${(raw as { id?: unknown })?.id}: ${p.error}`);
      else {
        if (ids.has(p.rule.id)) fail(`Rule with id ${p.rule.id} does not have a unique ID.`);
        ids.add(p.rule.id);
        added.push(p.rule);
      }
    }
    const next = kept.concat(added);
    if (next.length > (kind === 'dynamic' ? MAX_DYNAMIC_RULES : MAX_SESSION_RULES)) fail(`Rule count exceeded.`);
    if (regexCount(next) > MAX_REGEX_RULES) fail(`Rule count for regex rules exceeded.`);
    if (kind === 'dynamic') {
      st.dynamic = next;
      st.dynamicSet = setOf(next, '_dynamic');
      persist(st);
    } else {
      st.session = next;
      st.sessionSet = setOf(next, '_session');
    }
    rebuild(st);
  }

  const pick = (rules: DnrRule[], ids?: number[]) => (ids ? rules.filter((r) => ids.includes(r.id)) : rules);

  /** Run one chrome.declarativeNetRequest method for an extension; rejects with Chrome's kind of message. */
  async function handle(extensionId: string, method: string, args: unknown[] = []): Promise<unknown> {
    const st = states.get(extensionId);
    if (!st) return fail('This extension is not loaded.');
    await st.ready;
    const a = (args[0] ?? {}) as Record<string, any>;
    switch (method) {
      case 'updateDynamicRules':
        return void updateRules(st, 'dynamic', a);
      case 'updateSessionRules':
        return void updateRules(st, 'session', a);
      case 'getDynamicRules':
        return pick(st.dynamic, a.ruleIds);
      case 'getSessionRules':
        return pick(st.session, a.ruleIds);
      case 'getEnabledRulesets':
        return st.statics.filter((s) => st.enabled.has(s.id)).map((s) => s.id);
      case 'updateEnabledRulesets': {
        const on: string[] = a.enableRulesetIds ?? [];
        const off: string[] = a.disableRulesetIds ?? [];
        for (const id of [...on, ...off]) if (!st.statics.some((s) => s.id === id)) fail(`Invalid ruleset id: ${id}.`);
        const next = new Set(st.enabled);
        for (const id of off) next.delete(id);
        for (const id of on) next.add(id);
        if (next.size > MAX_ENABLED_STATIC_RULESETS) fail('The number of enabled static rulesets exceeds the limit.');
        for (const s of st.statics) {
          if (next.has(s.id) && !s.ruleset) s.ruleset = await loadStatic(st.ext, s);
        }
        const total = st.statics.filter((s) => next.has(s.id)).reduce((n, s) => n + s.count, 0);
        if (total > STATIC_RULE_POOL) fail('Rule count exceeded.');
        st.enabled = next;
        rebuild(st);
        persist(st);
        return;
      }
      case 'getAvailableStaticRuleCount':
        return Math.max(0, STATIC_RULE_POOL - staticInUse(st));
      case 'getDisabledRuleIds':
        return st.disabledRules[a.rulesetId] ?? [];
      case 'updateStaticRules': {
        const s = st.statics.find((x) => x.id === a.rulesetId);
        if (!s) return fail(`Invalid ruleset id: ${a.rulesetId}.`);
        const off = new Set(st.disabledRules[a.rulesetId] ?? []);
        for (const id of a.disableRuleIds ?? []) off.add(id);
        for (const id of a.enableRuleIds ?? []) off.delete(id);
        st.disabledRules = { ...st.disabledRules, [a.rulesetId]: [...off] };
        rebuild(st);
        persist(st);
        return;
      }
      case 'isRegexSupported':
        return isRegexSupported(String(a.regex ?? ''), a.isCaseSensitive !== false);
      case 'getMatchedRules': {
        const now = Date.now();
        st.matches = st.matches.filter((m) => m.timeStamp > now - MATCH_KEEP_MS);
        const rulesMatchedInfo = st.matches.filter((m) => (a.tabId === undefined || m.tabId === a.tabId) && (a.minTimeStamp === undefined || m.timeStamp >= a.minTimeStamp));
        return { rulesMatchedInfo };
      }
      case 'setExtensionActionOptions':
        st.badge = a.displayActionCountAsBadgeText === true;
        return;
      case 'testMatchOutcome': {
        const ws = winners(views2(extensionId), { url: String(a.url), type: resourceTypeOf(String(a.type ?? 'other')), initiator: a.initiator, method: a.method, tabId: a.tabId });
        const d = ws[0];
        return { matchedRules: d ? [{ ruleId: d.ruleId, rulesetId: d.rulesetId }] : [] };
      }
      default:
        return fail(`chrome.declarativeNetRequest.${method} is not supported in Kite.`);
    }
  }
  const views2 = (id: string): ExtensionRules[] => {
    const st = states.get(id);
    return st ? [st.view] : [];
  };

  return {
    load,
    unload,
    active,
    handle,
    beforeRequest,
    requestHeaders,
    responseHeaders,
    /** Every chrome.declarativeNetRequest method handle() answers. */
    methods: ['updateDynamicRules', 'updateSessionRules', 'getDynamicRules', 'getSessionRules', 'getEnabledRulesets', 'updateEnabledRulesets', 'getAvailableStaticRuleCount', 'getDisabledRuleIds', 'updateStaticRules', 'isRegexSupported', 'getMatchedRules', 'setExtensionActionOptions', 'testMatchOutcome'] as const,
    /** chrome.declarativeNetRequest.onRuleMatchedDebug: call back for each rule that acted on a request. */
    onRuleMatched: (cb: (extensionId: string, info: { request: { url: string; tabId: number; type: string; method: string }; rule: { ruleId: number; rulesetId: string } }) => void) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    /** Badge text for an extension's toolbar button when it asked to show the blocked count (null otherwise). */
    badgeText: (extensionId: string, tabId: number): string | null => {
      const st = states.get(extensionId);
      if (!st?.badge) return null;
      const n = st.actions.get(tabId) ?? 0;
      return n > 0 ? String(n) : '';
    },
    /** Wait for an extension's rules to be read and compiled (tests). */
    ready: (id: string) => states.get(id)?.ready ?? Promise.resolve(),
    ruleCounts: (id: string) => {
      const st = states.get(id);
      return st ? { static: staticInUse(st), dynamic: st.dynamic.length, session: st.session.length } : null;
    },
    /** Is this extension's data folder known to hold saved rules? */
    hasSaved: (ext: DnrExtension) => existsSync(savePath(ext)),
  };
}

export type Dnr = ReturnType<typeof createDnr>;
