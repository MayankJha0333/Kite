// Sign-in forms in the real app: the offer to save, the picker, filling, and the places Kite must
// stay quiet. The vault uses an in-process key under KITE_TEST, so the real Keychain is never touched.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { launch, startSite, MOD } from './harness';

let site: Awaited<ReturnType<typeof startSite>>;
test.beforeAll(async () => {
  site = await startSite();
});
test.afterAll(() => site.server.close());

async function open(win: Page, url: string) {
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(url);
  await win.getByTestId('cb-input').press('Enter');
}

/** Records what the UI hears about sign-ins. */
async function listen(win: Page) {
  await win.evaluate(() => {
    const ev: { type: string; v: unknown }[] = [];
    (window as unknown as { __pw: typeof ev }).__pw = ev;
    const k = (window as unknown as { kite: Record<string, (cb: (v: unknown) => void) => void> }).kite;
    k.onPasswordOffer((v) => ev.push({ type: 'offer', v }));
    k.onPasswordOfferClosed((v) => ev.push({ type: 'offer-closed', v }));
    k.onFillPrompt((v) => ev.push({ type: 'prompt', v }));
    k.onFillPromptClosed((v) => ev.push({ type: 'prompt-closed', v }));
  });
}
const events = (win: Page, type: string) => win.evaluate((t) => (window as unknown as { __pw: { type: string; v: unknown }[] }).__pw.filter((e) => e.type === t).map((e) => e.v), type);

const guest = (app: ElectronApplication, ready: string) =>
  app.evaluate(async ({ webContents }, title) => {
    const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getTitle() === title);
    return wc ? wc.id : 0;
  }, ready);

/** Runs script in the guest page (or in its first iframe). */
const run = (app: ElectronApplication, id: number, code: string, frame = false) =>
  app.evaluate(({ webContents }, [wcId, src, inFrame]) => {
    const wc = webContents.fromId(wcId as number)!;
    const f = inFrame ? wc.mainFrame.frames[0]! : wc.mainFrame;
    return f.executeJavaScript(src as string);
  }, [id, code, frame] as const);

/** Real key presses (trusted), typed into whatever the page has focused. */
const type = (app: ElectronApplication, id: number, text: string) =>
  app.evaluate(({ webContents }, [wcId, t]) => {
    const wc = webContents.fromId(wcId as number)!;
    for (const ch of t as string) {
      wc.sendInputEvent({ type: 'keyDown', keyCode: ch });
      wc.sendInputEvent({ type: 'char', keyCode: ch });
      wc.sendInputEvent({ type: 'keyUp', keyCode: ch });
    }
  }, [id, text] as const);
const press = (app: ElectronApplication, id: number, key: string) =>
  app.evaluate(({ webContents }, [wcId, k]) => {
    const wc = webContents.fromId(wcId as number)!;
    wc.sendInputEvent({ type: 'keyDown', keyCode: k as string });
    if (k === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: k as string });
  }, [id, key] as const);

async function openPage(app: ElectronApplication, win: Page, path: string, title: string) {
  await open(win, site.url(path));
  await expect.poll(() => guest(app, title), { timeout: 15000 }).toBeGreaterThan(0);
  const id = await guest(app, title);
  await app.evaluate(({ webContents }, wcId) => webContents.fromId(wcId)!.focus(), id);
  return id;
}
const focusField = (app: ElectronApplication, id: number, field: string, frame = false) => run(app, id, `document.getElementById('${field}').focus()`, frame);
/** Waits until the page's iframe has loaded its sign-in form. */
const frameReady = (app: ElectronApplication, id: number) =>
  expect.poll(() => run(app, id, `!!document.getElementById('p')`, true).catch(() => false), { timeout: 15000 }).toBe(true);
const vaultAll = (app: ElectronApplication) => app.evaluate(() => ((globalThis as unknown as { __kiteTest: { vault(): { all(): { origin: string; username: string; password: string }[] } } }).__kiteTest.vault().all()));

test('a sign-in is offered for saving, saved, and offered again as a choice that fills the form', async () => {
  const { app, win } = await launch();
  await listen(win);
  let id = await openPage(app, win, '/login', 'Login');
  await focusField(app, id, 'u');
  await type(app, id, 'ann');
  await focusField(app, id, 'p');
  await type(app, id, 'hunter2');
  await press(app, id, 'Enter');

  await expect.poll(async () => (await events(win, 'offer')).length, { timeout: 15000 }).toBe(1);
  const offer = (await events(win, 'offer'))[0] as { offerId: string; origin: string; username: string; kind: string };
  expect(offer).toMatchObject({ origin: site.url('/').replace(/\/$/, ''), username: 'ann', kind: 'save' });
  expect(JSON.stringify(offer)).not.toContain('hunter2');
  expect(await vaultAll(app)).toHaveLength(0);

  await win.evaluate((o) => (window as unknown as { kite: { answerPasswordOffer(i: string, a: string): void } }).kite.answerPasswordOffer(o, 'save'), offer.offerId);
  await expect.poll(async () => (await vaultAll(app)).map((e) => [e.username, e.password])).toEqual([['ann', 'hunter2']]);

  // A new visit: focusing the field shows the account, and nothing is filled until it is picked.
  id = await openPage(app, win, '/login?again', 'Login');
  await focusField(app, id, 'p');
  await expect.poll(async () => (await events(win, 'prompt')).length, { timeout: 15000 }).toBeGreaterThan(0);
  const prompt = ((await events(win, 'prompt')) as { tabId: string; frameId: number; accounts: { id: string; username: string }[]; canGenerate: boolean }[]).pop()!;
  expect(prompt.accounts.map((a) => a.username)).toEqual(['ann']);
  expect(prompt.canGenerate).toBe(false);
  expect(JSON.stringify(prompt)).not.toContain('hunter2');
  expect(await run(app, id, `document.getElementById('p').value + document.getElementById('u').value`)).toBe('');

  await win.evaluate(([t, f, a]) => (window as unknown as { kite: { fillPassword(t: string, f: number, a: string): void } }).kite.fillPassword(t as string, f as number, a as string), [prompt.tabId, prompt.frameId, prompt.accounts[0]!.id] as const);
  await expect.poll(() => run(app, id, `document.getElementById('u').value + '|' + document.getElementById('p').value`)).toBe('ann|hunter2');
  await app.close();
});

test('a two-page sign-in is saved under the account name from the first page, and the name page fills next time', async () => {
  const { app, win } = await launch();
  await listen(win);
  let id = await openPage(app, win, '/step-name', 'Step Name');
  await focusField(app, id, 'e');
  await type(app, id, 'ann@a.com');
  await press(app, id, 'Enter');
  await expect.poll(() => guest(app, 'Step Password'), { timeout: 15000 }).toBeGreaterThan(0);
  id = await guest(app, 'Step Password');
  await app.evaluate(({ webContents }, wcId) => webContents.fromId(wcId)!.focus(), id);
  await focusField(app, id, 'p');
  await type(app, id, 'hunter2');
  await press(app, id, 'Enter');
  await expect.poll(async () => (await events(win, 'offer')).length, { timeout: 15000 }).toBe(1);
  const offer = (await events(win, 'offer'))[0] as { offerId: string; username: string };
  expect(offer.username).toBe('ann@a.com');
  await win.evaluate((o) => (window as unknown as { kite: { answerPasswordOffer(i: string, a: string): void } }).kite.answerPasswordOffer(o, 'save'), offer.offerId);
  await expect.poll(async () => (await vaultAll(app)).map((e) => [e.username, e.password])).toEqual([['ann@a.com', 'hunter2']]);

  // Next time: the name page offers the account and fills just the name.
  id = await openPage(app, win, '/step-name?again', 'Step Name');
  await focusField(app, id, 'e');
  await expect.poll(async () => (await events(win, 'prompt')).length, { timeout: 15000 }).toBeGreaterThan(0);
  const prompt = ((await events(win, 'prompt')) as { tabId: string; frameId: number; accounts: { id: string }[] }[]).pop()!;
  await win.evaluate(([t, f, a]) => (window as unknown as { kite: { fillPassword(t: string, f: number, a: string): void } }).kite.fillPassword(t as string, f as number, a as string), [prompt.tabId, prompt.frameId, prompt.accounts[0]!.id] as const);
  await expect.poll(() => run(app, id, `document.getElementById('e').value`)).toBe('ann@a.com');
  await app.close();
});

test('a sign-up offers a generated password, saved at once and not offered again on submit', async () => {
  const { app, win } = await launch();
  await listen(win);
  const id = await openPage(app, win, '/signup', 'Signup');
  await focusField(app, id, 'u');
  await type(app, id, 'newbie');
  await focusField(app, id, 'p');
  await expect.poll(async () => (await events(win, 'prompt')).length, { timeout: 15000 }).toBeGreaterThan(0);
  const prompt = ((await events(win, 'prompt')) as { tabId: string; frameId: number; canGenerate: boolean }[]).pop()!;
  expect(prompt.canGenerate).toBe(true);

  await win.evaluate(([t, f]) => (window as unknown as { kite: { fillGeneratedPassword(t: string, f: number): void } }).kite.fillGeneratedPassword(t as string, f as number), [prompt.tabId, prompt.frameId] as const);
  await expect.poll(() => run(app, id, `document.getElementById('p').value.length`)).toBe(20);
  await expect.poll(async () => (await vaultAll(app)).length).toBe(1);
  const saved = (await vaultAll(app))[0]!;
  expect(saved.username).toBe('newbie');
  expect(saved.password).toBe(await run(app, id, `document.getElementById('p').value`));

  // The confirmation box gets the same password by the user; submitting must not ask to save again.
  await focusField(app, id, 'c');
  await type(app, id, saved.password);
  await press(app, id, 'Enter');
  await expect.poll(() => guest(app, 'Page Two'), { timeout: 15000 }).toBeGreaterThan(0);
  expect(await events(win, 'offer')).toHaveLength(0);
  await app.close();
});

test('nothing is offered for a hidden password field', async () => {
  const { app, win } = await launch();
  await listen(win);
  const id = await openPage(app, win, '/hidden', 'Hidden');
  await focusField(app, id, 'p');
  await focusField(app, id, 'u');
  await new Promise((r) => setTimeout(r, 800));
  expect(await events(win, 'prompt')).toHaveLength(0);
  await app.close();
});

// Kite's page script does not load in iframes (the webview has no nodeIntegrationInSubFrames), so this
// checks that nothing leaks; the origin rules themselves are covered in tests/unit/passwordPages.test.ts.
test('nothing is offered inside a frame from another site, nor saved from it', async () => {
  const { app, win } = await launch();
  await listen(win);
  const id = await openPage(app, win, '/framed', 'Framed');
  await frameReady(app, id);
  await focusField(app, id, 'p', true);
  await type(app, id, 'x');
  await new Promise((r) => setTimeout(r, 800));
  expect(await events(win, 'prompt')).toHaveLength(0);
  await focusField(app, id, 'u', true);
  await type(app, id, 'ann');
  await focusField(app, id, 'p', true);
  await type(app, id, 'secret');
  await press(app, id, 'Enter');
  await new Promise((r) => setTimeout(r, 800));
  expect(await events(win, 'offer')).toHaveLength(0);
  await app.close();
});
