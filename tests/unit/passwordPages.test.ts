// The main process rules for sign-in forms, with stand-ins for Electron's windows and frames.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainEvent } from 'electron';
import { Storage } from '../../src/main/storage';
import { Vault, type Cipher } from '../../src/main/passwords/vault';
import { setupPagePasswords } from '../../src/main/passwords/pages';

const cipher: Cipher = {
  available: async () => true,
  encrypt: async (p) => Buffer.from(p, 'utf8'),
  decrypt: async (b) => b.toString('utf8'),
};

type Handler = (e: IpcMainEvent, ...a: unknown[]) => void;
/** Waits for every vault write queued so far (writes run one at a time). */
const flush = (s: { vault: Vault }) => s.vault.markUsed('flush').then(() => undefined);

interface Setup {
  vault: Vault;
  page: (ch: string, o: { frameOrigin?: string; topOrigin?: string; persistent?: boolean; frameId?: number }, payload?: unknown) => void;
  ui: (ch: string, ...a: unknown[]) => void;
  host: { send: ReturnType<typeof vi.fn>; isDestroyed(): boolean };
  frame: { send: ReturnType<typeof vi.fn>; origin: string };
  sentTo: (channel: string) => unknown[][];
}

let dir: string;
let current: Vault | null = null;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kite-pages-'));
});
// Handlers write without waiting; let those writes finish before the folder goes.
afterEach(async () => {
  if (current) await flush({ vault: current });
  current = null;
  rmSync(dir, { recursive: true, force: true });
});

async function setup(opts: { unavailable?: boolean } = {}): Promise<Setup> {
  const vault = new Vault({ storage: new Storage(dir, 'passwords.json'), cipher: { ...cipher, available: async () => !opts.unavailable } });
  await vault.open();
  current = vault;
  const host = { send: vi.fn(), isDestroyed: () => false };
  const frame = { send: vi.fn(), origin: 'https://a.com', frameTreeNodeId: 7 };
  const top = { origin: 'https://a.com', framesInSubtree: [frame] };
  const session = { isPersistent: () => true };
  const wc = { id: 1, mainFrame: top, session, isDestroyed: () => false, getZoomFactor: () => 1, on: vi.fn(), once: vi.fn() };
  const handlers = new Map<string, Handler>();
  setupPagePasswords({
    vault,
    tabs: new Map([[1, { tabId: 'tab1', host: host as never }]]),
    wc: (id) => (id === 1 ? (wc as never) : undefined),
    fromPage: (ch, fn) => handlers.set(ch, (e, p) => fn(e, p)),
    fromUi: (ch, fn) => handlers.set(`ui:${ch}`, fn),
    log: () => undefined,
  });
  return {
    vault,
    host,
    frame,
    page(ch, o, payload) {
      frame.origin = o.frameOrigin ?? 'https://a.com';
      top.origin = o.topOrigin ?? 'https://a.com';
      session.isPersistent = () => o.persistent ?? true;
      frame.frameTreeNodeId = o.frameId ?? 7;
      handlers.get(ch)!({ sender: wc, senderFrame: frame } as never, payload);
    },
    ui: (ch, ...a) => handlers.get(`ui:${ch}`)!({ sender: host } as never, ...a),
    sentTo: (channel) => host.send.mock.calls.filter((c) => c[0] === channel).map((c) => c.slice(1)),
  };
}

const rect = { x: 10, y: 20, w: 100, h: 30 };
const submit = { username: 'ann', password: 'pw', kind: 'current' };

describe('the picker next to a focused field', () => {
  it('shows the saved accounts for the page and tells the frame it is open', async () => {
    const s = await setup();
    await s.vault.save('https://a.com', 'ann', 'pw');
    s.page('passwords:focus', {}, { rect, kind: 'current' });
    const [prompt] = s.sentTo('fill-prompt')[0] as [{ accounts: { username: string }[]; canGenerate: boolean; frameId: number }];
    expect(prompt.accounts.map((a) => a.username)).toEqual(['ann']);
    expect(prompt.canGenerate).toBe(false);
    expect(JSON.stringify(prompt)).not.toContain('"pw"');
    expect(s.frame.send).toHaveBeenCalledWith('passwords:picker-open');
  });

  it('stays quiet with nothing saved, unless a password can be generated', async () => {
    const s = await setup();
    s.page('passwords:focus', {}, { rect, kind: 'current' });
    expect(s.sentTo('fill-prompt')).toHaveLength(0);
    s.page('passwords:focus', {}, { rect, kind: 'new' });
    expect(s.sentTo('fill-prompt')).toHaveLength(1);
  });

  it('stays quiet when the vault is unavailable', async () => {
    const s = await setup({ unavailable: true });
    s.page('passwords:focus', {}, { rect, kind: 'new' });
    expect(s.sentTo('fill-prompt')).toHaveLength(0);
  });

  it('stays quiet in a frame from another origin, and on sites passwords may not be used on', async () => {
    const s = await setup();
    await s.vault.save('https://a.com', 'ann', 'pw');
    s.page('passwords:focus', { frameOrigin: 'https://evil.com' }, { rect, kind: 'current' });
    s.page('passwords:focus', { frameOrigin: 'null' }, { rect, kind: 'current' });
    s.page('passwords:focus', { frameOrigin: 'http://a.com', topOrigin: 'http://a.com' }, { rect, kind: 'current' });
    expect(s.sentTo('fill-prompt')).toHaveLength(0);
  });

  it('ignores a bad box', async () => {
    const s = await setup();
    for (const bad of [{ ...rect, x: NaN }, { ...rect, w: -1 }, { ...rect, y: 1e12 }, 'x', null]) s.page('passwords:focus', {}, { rect: bad, kind: 'new' });
    expect(s.sentTo('fill-prompt')).toHaveLength(0);
  });

  it('offers no generated password in a private (not persistent) session', async () => {
    const s = await setup();
    s.page('passwords:focus', { persistent: false }, { rect, kind: 'new' });
    expect(s.sentTo('fill-prompt')).toHaveLength(0);
  });

  it('closes on blur, and passes only the four keys on to the UI', async () => {
    const s = await setup();
    s.page('passwords:focus', {}, { rect, kind: 'new' });
    s.page('passwords:key', {}, 'ArrowDown');
    s.page('passwords:key', {}, 'a');
    s.page('passwords:key', { frameId: 9 }, 'Enter');
    expect(s.sentTo('fill-prompt-key')).toEqual([[{ tabId: 'tab1', key: 'ArrowDown' }]]);
    s.page('passwords:blur', {});
    expect(s.sentTo('fill-prompt-closed')).toEqual([['tab1']]);
  });
});

describe('filling an account the user picked', () => {
  async function prompted() {
    const s = await setup();
    await s.vault.save('https://a.com', 'ann', 'hunter2');
    await s.vault.save('https://b.com', 'bob', 'other');
    s.page('passwords:focus', {}, { rect, kind: 'current' });
    const accountId = s.vault.accountsFor('https://a.com')[0]!.id;
    const otherId = s.vault.accountsFor('https://b.com')[0]!.id;
    return { s, accountId, otherId };
  }

  it('sends the password only to the frame, and only after the UI picks', async () => {
    const { s, accountId } = await prompted();
    expect(s.frame.send).not.toHaveBeenCalledWith('passwords:fill', expect.anything());
    s.ui('passwords:fill', 'tab1', 7, accountId);
    const call = s.frame.send.mock.calls.find((c) => c[0] === 'passwords:fill')!;
    expect(call[1]).toMatchObject({ origin: 'https://a.com', username: 'ann', password: 'hunter2' });
    expect(JSON.stringify(s.host.send.mock.calls)).not.toContain('hunter2');
    await flush(s);
  });

  it('refuses an account of another site, another frame, or a frame that is no longer the top origin', async () => {
    const { s, accountId, otherId } = await prompted();
    s.ui('passwords:fill', 'tab1', 7, otherId);
    s.ui('passwords:fill', 'tab1', 8, accountId);
    s.ui('passwords:fill', 'nope', 7, accountId);
    s.frame.origin = 'https://evil.com';
    s.ui('passwords:fill', 'tab1', 7, accountId);
    expect(s.frame.send.mock.calls.filter((c) => c[0] === 'passwords:fill')).toHaveLength(0);
  });

  it('does not fill a form nobody focused', async () => {
    const s = await setup();
    await s.vault.save('https://a.com', 'ann', 'hunter2');
    s.ui('passwords:fill', 'tab1', 7, s.vault.accountsFor('https://a.com')[0]!.id);
    expect(s.frame.send.mock.calls.filter((c) => c[0] === 'passwords:fill')).toHaveLength(0);
  });

  it('saves a generated password as soon as it is in the form, and later only fixes the username', async () => {
    const s = await setup();
    s.page('passwords:focus', {}, { rect, kind: 'new' });
    s.ui('passwords:fill-generated', 'tab1', 7);
    const fill = s.frame.send.mock.calls.find((c) => c[0] === 'passwords:fill')![1] as { password: string; nonce: string };
    expect(fill.password).toHaveLength(20);
    s.page('passwords:filled', {}, { nonce: fill.nonce, username: 'newbie' });
    await flush(s);
    expect(s.vault.all().map((e) => [e.username, e.password])).toEqual([['newbie', fill.password]]);
    s.page('passwords:submitted', {}, { username: 'newbie2', password: fill.password, kind: 'new' });
    await flush(s);
    expect(s.sentTo('password-offer')).toHaveLength(0);
    expect(s.vault.all().map((e) => e.username)).toEqual(['newbie2']);
  });

  it('asks before replacing a saved password with a generated one (change-password forms)', async () => {
    const s = await setup();
    await s.vault.save('https://a.com', 'ann', 'old');
    s.page('passwords:focus', {}, { rect, kind: 'new' });
    s.ui('passwords:fill-generated', 'tab1', 7);
    const fill = s.frame.send.mock.calls.find((c) => c[0] === 'passwords:fill')![1] as { password: string; nonce: string };
    s.page('passwords:filled', {}, { nonce: fill.nonce, username: 'ann' });
    await flush(s);
    expect(s.vault.all().map((e) => e.password)).toEqual(['old']);
    const [offer] = s.sentTo('password-offer')[0] as [{ offerId: string; kind: string }];
    expect(offer.kind).toBe('update');
    s.ui('passwords:offer-answer', offer.offerId, 'save');
    await flush(s);
    expect(s.vault.all().map((e) => e.password)).toEqual([fill.password]);
  });

  it('keeps the newest generated password when "Use a strong password" is pressed twice', async () => {
    const s = await setup();
    const generate = async () => {
      s.page('passwords:focus', {}, { rect, kind: 'new' });
      s.ui('passwords:fill-generated', 'tab1', 7);
      const fill = s.frame.send.mock.calls.filter((c) => c[0] === 'passwords:fill').at(-1)![1] as { password: string; nonce: string };
      s.page('passwords:filled', {}, { nonce: fill.nonce, username: 'newbie' });
      await flush(s);
      return fill.password;
    };
    await generate();
    const second = await generate();
    expect(s.vault.all().map((e) => [e.username, e.password])).toEqual([['newbie', second]]);
    expect(s.sentTo('password-offer')).toHaveLength(0);
  });

  it('keeps a regenerated password even when the typed name belongs to another saved login', async () => {
    const s = await setup();
    await s.vault.save('https://a.com', 'taken', 'theirs');
    const generate = async (username: string) => {
      s.page('passwords:focus', {}, { rect, kind: 'new' });
      s.ui('passwords:fill-generated', 'tab1', 7);
      const fill = s.frame.send.mock.calls.filter((c) => c[0] === 'passwords:fill').at(-1)![1] as { password: string; nonce: string };
      s.page('passwords:filled', {}, { nonce: fill.nonce, username });
      await flush(s);
      await flush(s);
      return fill.password;
    };
    await generate('newbie');
    const second = await generate('taken');
    const byName = Object.fromEntries(s.vault.all().map((e) => [e.username, e.password]));
    expect(byName).toEqual({ taken: 'theirs', newbie: second });
  });

  it('refuses a generated password on a sign-in field', async () => {
    const { s } = await prompted();
    s.ui('passwords:fill-generated', 'tab1', 7);
    expect(s.frame.send.mock.calls.filter((c) => c[0] === 'passwords:fill')).toHaveLength(0);
  });
});

describe('the offer to save a sign-in', () => {
  it('saves a two-page sign-in under the account name typed on the first page', async () => {
    const s = await setup();
    s.page('passwords:username', {}, 'ann@a.com');
    s.page('passwords:submitted', {}, { username: '', password: 'pw', kind: 'current' });
    const [offer] = s.sentTo('password-offer')[0] as [{ username: string }];
    expect(offer.username).toBe('ann@a.com');
  });

  it('ignores an account name from another site', async () => {
    const s = await setup();
    s.page('passwords:username', { frameOrigin: 'https://evil.com', topOrigin: 'https://evil.com' }, 'ann@a.com');
    s.page('passwords:submitted', {}, { username: '', password: 'pw', kind: 'current' });
    const [offer] = s.sentTo('password-offer')[0] as [{ username: string }];
    expect(offer.username).toBe('');
  });

  it('puts the first page\'s account first on the password page', async () => {
    const s = await setup();
    await s.vault.save('https://a.com', 'ann', 'pw1');
    await s.vault.save('https://a.com', 'bob', 'pw2');
    s.page('passwords:username', {}, 'bob');
    s.page('passwords:focus', {}, { rect, kind: 'current', hasUsername: false });
    const [prompt] = s.sentTo('fill-prompt').at(-1) as [{ accounts: { username: string }[] }];
    expect(prompt.accounts[0]!.username).toBe('bob');
  });

  it('reaches the UI without the password, and saving writes it', async () => {
    const s = await setup();
    s.page('passwords:submitted', {}, submit);
    const [offer] = s.sentTo('password-offer')[0] as [{ offerId: string; kind: string }];
    expect(offer).toMatchObject({ tabId: 'tab1', origin: 'https://a.com', username: 'ann', kind: 'save' });
    expect(JSON.stringify(offer)).not.toContain('pw');
    expect(s.vault.all()).toHaveLength(0);
    s.ui('passwords:offer-answer', offer.offerId, 'save');
    await flush(s);
    expect(s.vault.all().map((e) => [e.username, e.password])).toEqual([['ann', 'pw']]);
  });

  it('offers an update for a changed password, and nothing for a known one', async () => {
    const s = await setup();
    await s.vault.save('https://a.com', 'ann', 'pw');
    s.page('passwords:submitted', {}, submit);
    expect(s.sentTo('password-offer')).toHaveLength(0);
    s.page('passwords:submitted', {}, { ...submit, password: 'changed' });
    expect((s.sentTo('password-offer')[0]![0] as { kind: string }).kind).toBe('update');
  });

  it('replaces an older offer of the tab, and ignores an answer for an unknown or replaced id', async () => {
    const s = await setup();
    s.page('passwords:submitted', {}, submit);
    s.page('passwords:submitted', {}, { ...submit, username: 'bob' });
    const ids = s.sentTo('password-offer').map((c) => (c[0] as { offerId: string }).offerId);
    expect(s.sentTo('password-offer-closed')).toEqual([[ids[0]]]);
    s.ui('passwords:offer-answer', 'unknown', 'save');
    s.ui('passwords:offer-answer', ids[0]!, 'save');
    await flush(s);
    expect(s.vault.all()).toHaveLength(0);
    s.ui('passwords:offer-answer', ids[1]!, 'never');
    await flush(s);
    expect(s.vault.isNeverSave('https://a.com')).toBe(true);
    s.page('passwords:submitted', {}, submit);
    expect(s.sentTo('password-offer')).toHaveLength(2);
  });

  it('never offers when the vault is unavailable, the session is private, or the frame is not the top origin', async () => {
    const off = await setup({ unavailable: true });
    off.page('passwords:submitted', {}, submit);
    expect(off.sentTo('password-offer')).toHaveLength(0);
    const s = await setup();
    s.page('passwords:submitted', { persistent: false }, submit);
    s.page('passwords:submitted', { frameOrigin: 'https://evil.com' }, submit);
    s.page('passwords:submitted', { frameOrigin: 'http://a.com', topOrigin: 'http://a.com' }, submit);
    expect(s.sentTo('password-offer')).toHaveLength(0);
  });

  it('refuses a malformed submission', async () => {
    const s = await setup();
    for (const bad of [null, {}, { ...submit, password: '' }, { ...submit, password: 'x'.repeat(10001) }, { ...submit, username: 'u'.repeat(1001) }, { ...submit, kind: 'other' }, { ...submit, password: 5 }]) s.page('passwords:submitted', {}, bad);
    expect(s.sentTo('password-offer')).toHaveLength(0);
  });
});
