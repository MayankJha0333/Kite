// Sign-in forms, main process side: the offer to save a password after a sign-in, the account
// picker next to a focused field, and filling the account the user picks.
//
// Web pages only say what happened (see ../pageForms.ts). Everything that matters is decided here
// from what Electron knows about the sender, never from what the message claims:
//  - the vault must be usable, the frame must share the top page's origin, and that origin must be
//    one passwords may be used on;
//  - nothing is filled until the user picks an account in Kite's UI, and a password only ever goes
//    from here to that one frame, never to Kite's UI and never into a log;
//  - nothing is offered or saved from a tab whose session isn't persistent.

import { randomInt, randomUUID } from 'node:crypto';
import type { IpcMainEvent, WebContents, WebFrameMain } from 'electron';
import { passwordOrigin, type FillPrompt, type FillPromptKey, type PasswordOffer } from '../../shared/passwords';
import type { Vault } from './vault';

const MAX_USERNAME = 1000;
const MAX_PASSWORD = 10000;
const MAX_ID = 200;
const MAX_COORD = 1e6;
const OFFER_TTL_MS = 5 * 60 * 1000;
const NAME_STEP_MS = 10 * 60 * 1000;
const KEYS: readonly string[] = ['ArrowUp', 'ArrowDown', 'Enter', 'Escape'];

export interface TabInfo {
  tabId: string;
  host: WebContents;
}

export interface PagePasswordsDeps {
  vault: Vault;
  /** Web page webContents id → its tab (main.ts's `pages`). */
  tabs: ReadonlyMap<number, TabInfo>;
  wc(id: number): WebContents | undefined;
  /** A message from a web page. Only web pages get through, and only with a live frame. */
  fromPage(channel: string, fn: (e: IpcMainEvent, payload: unknown) => void): void;
  /** A message from Kite's own UI. */
  fromUi(channel: string, fn: (e: IpcMainEvent, ...args: unknown[]) => void): void;
  /** For unexpected problems. Never pass it anything from a password. */
  log(msg: string): void;
}

interface Account {
  username: string;
  password: string;
}

/** What to do with a sign-in the user just made, given what is already saved for the site. */
export function offerKind(saved: readonly Account[], username: string, password: string): 'none' | 'save' | 'update' {
  const same = saved.find((a) => a.username === username);
  if (!same) return 'save';
  return same.password === password ? 'none' : 'update';
}

const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const SYMBOLS = '-_.!@#';
const pick = (set: string) => set[randomInt(set.length)]!;

/** 20 characters: letters, digits and a few symbols, with at least one of each kind. */
export function generatePassword(): string {
  const all = LOWER + UPPER + DIGITS + SYMBOLS;
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < 20) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}

interface OpenPrompt {
  tabId: string;
  host: WebContents;
  frameId: number;
  origin: string;
  kind: 'current' | 'new' | 'username';
}

interface PendingOffer {
  wcId: number;
  tabId: string;
  host: WebContents;
  origin: string;
  username: string;
  password: string;
  kind: 'save' | 'update';
  timer: ReturnType<typeof setTimeout>;
}

interface PendingFill {
  wcId: number;
  frameId: number;
  origin: string;
  password: string;
}

const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const coord = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= MAX_COORD;

function readRect(v: unknown): FillPrompt['anchor'] | null {
  if (!isRecord(v) || !coord(v.x, -MAX_COORD) || !coord(v.y, -MAX_COORD) || !coord(v.w, 0) || !coord(v.h, 0)) return null;
  return { x: v.x, y: v.y, w: v.w, h: v.h };
}

export function setupPagePasswords(d: PagePasswordsDeps): void {
  const { vault } = d;
  const prompts = new Map<number, OpenPrompt>();
  const offers = new Map<string, PendingOffer>();
  const fills = new Map<string, PendingFill>();
  /** A generated password that is already saved, per tab: a later sign-up with it only fixes the username. */
  const generated = new Map<number, { origin: string; entryId: string; password: string }>();
  const watched = new Set<number>();
  /** The account name from the first page of a two-page sign-in, per tab, for the password page. */
  const named = new Map<number, { origin: string; username: string; at: number }>();
  const nameFor = (wcId: number, origin: string): string => {
    const n = named.get(wcId);
    return n && n.origin === origin && Date.now() - n.at < NAME_STEP_MS ? n.username : '';
  };

  const frameOf = (wc: WebContents, frameId: number): WebFrameMain | null => wc.mainFrame.framesInSubtree.find((f) => f.frameTreeNodeId === frameId) ?? null;

  /**
   * The frame's password origin when it may be used: the vault works, and the frame has the same
   * origin as the top page, and that origin is one passwords may be used on.
   */
  const usableOrigin = (wc: WebContents, frame: WebFrameMain): string | null => {
    if (vault.state() === 'unavailable') return null;
    const top = wc.mainFrame.origin;
    if (frame.origin !== top) return null;
    const origin = passwordOrigin(frame.origin);
    return origin && passwordOrigin(top) === origin ? origin : null;
  };

  const sendSafe = (frame: WebFrameMain, channel: string, ...args: unknown[]) => {
    try {
      frame.send(channel, ...args);
    } catch {
      d.log(`passwords: could not reach a page frame (${channel})`);
    }
  };

  const closePrompt = (wcId: number, tellFrame: boolean) => {
    const p = prompts.get(wcId);
    if (!p) return;
    prompts.delete(wcId);
    if (!p.host.isDestroyed()) p.host.send('fill-prompt-closed', p.tabId);
    const wc = d.wc(wcId);
    const frame = tellFrame && wc && !wc.isDestroyed() ? frameOf(wc, p.frameId) : null;
    if (frame) sendSafe(frame, 'passwords:picker-closed');
  };

  const closeOffer = (offerId: string) => {
    const o = offers.get(offerId);
    if (!o) return;
    clearTimeout(o.timer);
    offers.delete(offerId);
    if (!o.host.isDestroyed()) o.host.send('password-offer-closed', offerId);
  };

  const closeOffersOf = (wcId: number) => {
    for (const [id, o] of offers) if (o.wcId === wcId) closeOffer(id);
  };

  /** Starts watching a page the first time it speaks, so its prompt and offers end with it. */
  const watch = (wc: WebContents) => {
    if (watched.has(wc.id)) return;
    watched.add(wc.id);
    const id = wc.id;
    wc.on('did-start-navigation', (e) => {
      const nav = e as unknown as { isMainFrame?: boolean; isSameDocument?: boolean };
      // A sign-in usually navigates, so the offer outlives it; only the picker goes.
      if (nav.isMainFrame && !nav.isSameDocument) closePrompt(id, false);
    });
    wc.once('destroyed', () => {
      watched.delete(id);
      closePrompt(id, false);
      closeOffersOf(id);
      generated.delete(id);
      named.delete(id);
      for (const [nonce, f] of fills) if (f.wcId === id) fills.delete(nonce);
    });
  };

  const tabOf = (e: IpcMainEvent) => d.tabs.get(e.sender.id);

  /** Shows "Save?" / "Update?" for a tab, replacing its older offer. The password stays here. */
  const offer = (wcId: number, tab: { tabId: string; host: WebContents }, origin: string, username: string, password: string, kind: 'save' | 'update') => {
    closeOffersOf(wcId);
    const offerId = randomUUID();
    const timer = setTimeout(() => closeOffer(offerId), OFFER_TTL_MS);
    timer.unref?.();
    offers.set(offerId, { wcId, tabId: tab.tabId, host: tab.host, origin, username, password, kind, timer });
    const shown: PasswordOffer = { offerId, tabId: tab.tabId, origin, username, kind };
    if (!tab.host.isDestroyed()) tab.host.send('password-offer', shown);
  };

  // ---- From web pages ----

  d.fromPage('passwords:focus', (e, p) => {
    const tab = tabOf(e);
    const frame = e.senderFrame;
    const wc = e.sender;
    if (!tab || !frame || !isRecord(p)) return;
    const rect = readRect(p.rect);
    const kind = p.kind;
    if (!rect || (kind !== 'current' && kind !== 'new' && kind !== 'username')) return;
    const origin = usableOrigin(wc, frame);
    if (!origin) return closePrompt(wc.id, true);
    const name = p.hasUsername === false ? nameFor(wc.id, origin) : '';
    // A password page after the account-name page: that account first.
    const accounts = vault.accountsFor(origin).sort((a, b) => Number(b.username === name) - Number(a.username === name));
    const canGenerate = kind === 'new' && wc.session.isPersistent();
    if (!accounts.length && !canGenerate) return closePrompt(wc.id, true);
    watch(wc);
    const open = prompts.get(wc.id);
    const same = open && open.frameId === frame.frameTreeNodeId && open.origin === origin && open.kind === kind;
    if (open && !same) closePrompt(wc.id, true);
    prompts.set(wc.id, { tabId: tab.tabId, host: tab.host, frameId: frame.frameTreeNodeId, origin, kind });
    const prompt: FillPrompt = { tabId: tab.tabId, frameId: frame.frameTreeNodeId, origin, anchor: rect, zoom: wc.getZoomFactor(), accounts, canGenerate };
    if (!tab.host.isDestroyed()) tab.host.send('fill-prompt', prompt);
    if (!same) sendSafe(frame, 'passwords:picker-open');
  });

  d.fromPage('passwords:blur', (e) => {
    const open = prompts.get(e.sender.id);
    if (open && e.senderFrame?.frameTreeNodeId === open.frameId) closePrompt(e.sender.id, false);
  });

  d.fromPage('passwords:username', (e, username) => {
    const frame = e.senderFrame;
    if (!tabOf(e) || !frame || !isStr(username, MAX_USERNAME) || !username.trim()) return;
    const origin = usableOrigin(e.sender, frame);
    if (!origin) return;
    watch(e.sender);
    named.set(e.sender.id, { origin, username: username.trim(), at: Date.now() });
  });

  d.fromPage('passwords:key', (e, key) => {
    const open = prompts.get(e.sender.id);
    if (!open || e.senderFrame?.frameTreeNodeId !== open.frameId || typeof key !== 'string' || !KEYS.includes(key)) return;
    if (!open.host.isDestroyed()) open.host.send('fill-prompt-key', { tabId: open.tabId, key: key as FillPromptKey });
    if (key === 'Escape') closePrompt(e.sender.id, false);
  });

  d.fromPage('passwords:filled', (e, p) => {
    if (!isRecord(p) || !isStr(p.nonce, MAX_ID) || !isStr(p.username, MAX_USERNAME)) return;
    const fill = fills.get(p.nonce);
    if (!fill || fill.wcId !== e.sender.id || fill.frameId !== e.senderFrame?.frameTreeNodeId) return;
    fills.delete(p.nonce);
    const { origin, password } = fill;
    const username = p.username || nameFor(e.sender.id, origin);
    // "Use a strong password" again on the same form: the newest one is what the site will get.
    const gen = generated.get(fill.wcId);
    if (gen && gen.origin === origin && vault.entry(gen.entryId)) {
      generated.set(fill.wcId, { ...gen, password });
      // A name that belongs to another saved login can't be taken over; keep the password under this entry's name.
      void vault.update(gen.entryId, username ? { username, password } : { password }).then((r) => {
        if (!r.ok && username) void vault.update(gen.entryId, { password });
      });
      return;
    }
    // A login already saved under this name (a change-password form): don't overwrite it before the
    // site has the new password; ask instead.
    if (vault.accountsFor(origin).some((a) => a.username === username)) {
      const tab = tabOf(e);
      if (tab) offer(e.sender.id, tab, origin, username, password, 'update');
      return;
    }
    // A new login: the generated password is saved the moment it is in the form, so it is never
    // lost if the sign-up fails or the tab closes.
    void vault.save(origin, username, password).then((res) => {
      if (!res.ok) return;
      const entry = vault.accountsFor(origin).find((a) => a.username === username);
      if (entry) generated.set(fill.wcId, { origin, entryId: entry.id, password });
    });
  });

  d.fromPage('passwords:submitted', (e, p) => {
    const tab = tabOf(e);
    const frame = e.senderFrame;
    const wc = e.sender;
    if (!tab || !frame || !isRecord(p) || !isStr(p.username, MAX_USERNAME) || !isStr(p.password, MAX_PASSWORD) || !p.password) return;
    if (p.kind !== 'current' && p.kind !== 'new') return;
    const origin = usableOrigin(wc, frame);
    if (!origin || !wc.session.isPersistent() || vault.isNeverSave(origin)) return;
    const password = p.password;
    const username = p.username || nameFor(wc.id, origin);
    watch(wc);
    const gen = generated.get(wc.id);
    if (gen && gen.origin === origin && gen.password === password) {
      generated.delete(wc.id);
      const entry = vault.entry(gen.entryId);
      if (entry && entry.username !== username) void vault.update(gen.entryId, { username });
      return;
    }
    const saved = vault.accountsFor(origin).flatMap((a) => vault.entry(a.id) ?? []);
    const kind = offerKind(saved, username, password);
    if (kind === 'none') {
      const same = saved.find((a) => a.username === username);
      if (same) void vault.markUsed(same.id);
      return;
    }
    offer(wc.id, tab, origin, username, password, kind);
  });

  // ---- From Kite's UI ----

  /** The open prompt for a tab the sender owns, and the frame it is for, looked up again now. */
  const promptTarget = (e: IpcMainEvent, tabId: unknown, frameId: unknown) => {
    if (!isStr(tabId, MAX_ID) || typeof frameId !== 'number' || !Number.isInteger(frameId)) return null;
    for (const [wcId, tab] of d.tabs) {
      if (tab.tabId !== tabId || tab.host !== e.sender) continue;
      const open = prompts.get(wcId);
      const wc = d.wc(wcId);
      if (!open || open.frameId !== frameId || !wc || wc.isDestroyed()) return null;
      const frame = frameOf(wc, frameId);
      const origin = frame && usableOrigin(wc, frame);
      if (!frame || !origin || origin !== open.origin) return null;
      return { wc, frame, origin, open };
    }
    return null;
  };

  d.fromUi('passwords:fill', (e, tabId, frameId, accountId) => {
    const t = promptTarget(e, tabId, frameId);
    if (!t || !isStr(accountId, MAX_ID)) return;
    const entry = vault.entry(accountId);
    if (!entry || entry.origin !== t.origin) return;
    sendSafe(t.frame, 'passwords:fill', { origin: t.origin, username: entry.username, password: entry.password, nonce: randomUUID() });
    if (entry.username) named.set(t.wc.id, { origin: t.origin, username: entry.username, at: Date.now() });
    void vault.markUsed(entry.id);
    closePrompt(t.wc.id, true);
  });

  d.fromUi('passwords:fill-generated', (e, tabId, frameId) => {
    const t = promptTarget(e, tabId, frameId);
    if (!t || t.open.kind !== 'new' || !t.wc.session.isPersistent()) return;
    const password = generatePassword();
    const nonce = randomUUID();
    fills.set(nonce, { wcId: t.wc.id, frameId: t.open.frameId, origin: t.origin, password });
    // Nobody answers for ever: forget a fill the page never confirmed.
    setTimeout(() => fills.delete(nonce), 30 * 1000).unref?.();
    sendSafe(t.frame, 'passwords:fill', { origin: t.origin, username: '', password, nonce });
    closePrompt(t.wc.id, true);
  });

  d.fromUi('passwords:offer-answer', (e, offerId, answer) => {
    if (!isStr(offerId, MAX_ID)) return;
    const o = offers.get(offerId);
    if (!o || o.host !== e.sender) return;
    clearTimeout(o.timer);
    offers.delete(offerId);
    if (answer === 'save') void vault.save(o.origin, o.username, o.password);
    else if (answer === 'never') void vault.neverSaveFor(o.origin);
  });

}
