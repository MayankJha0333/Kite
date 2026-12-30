import { test, expect, type ElectronApplication } from '@playwright/test';
import { launch, startSite, MOD } from './harness';

let site: Awaited<ReturnType<typeof startSite>>;
test.beforeAll(async () => {
  site = await startSite();
});
test.afterAll(() => site.server.close());

async function open(win: import('@playwright/test').Page, url: string) {
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(url);
  await win.getByTestId('cb-input').press('Enter');
}

test('switching to another tab and back keeps the page and its Back history', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/'));
  await expect(win.locator('[data-testid^="row-"][data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  // Follow a link inside the tab: it now has a page to go back to.
  const pageA = () =>
    app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && /\/(two)?$/.test(w.getURL()) && !w.getURL().includes('?b'));
      return wc ? { id: wc.id, url: wc.getURL(), back: wc.navigationHistory.canGoBack() } : null;
    });
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview')!;
    void wc.executeJavaScript(`location.href = '/two'`, true); // as if you clicked a link
  });
  await expect(win.locator('[data-testid^="row-"][data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  const before = await pageA();
  expect(before?.back).toBe(true);

  // Another tab, then back to the first.
  await open(win, site.url('/?b'));
  await expect(win.locator('[data-testid^="row-"][data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  await win.locator('[data-testid^="row-"][data-title="Page Two"]').click();
  await win.waitForTimeout(1500);

  const after = await pageA();
  expect(after?.id).toBe(before?.id); // the same live page, not a fresh load
  expect(after?.back).toBe(true);
  await app.close();
});

test('Back steps through a tab a link opened, then returns to the tab the link came from', async () => {
  const { app, win } = await launch();
  const click = (urlPart: string, sel: string) =>
    app.evaluate(({ webContents }, [u, s]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(u))!;
      void wc.executeJavaScript(`document.querySelector('${s}').click()`, true); // as if you clicked
    }, [urlPart, sel] as const);
  const go = (urlPart: string, to: string) =>
    app.evaluate(({ webContents }, [u, t]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(u))!;
      void wc.executeJavaScript(`location.href = '${t}'`, true);
    }, [urlPart, to] as const);
  const shown = () => win.locator('[data-testid^="row-"][data-active="true"]').getAttribute('data-title');

  // Where it all started: a results page.
  await open(win, site.url('/'));
  await expect(win.locator('[data-testid^="row-"][data-title="Kite Test Home"]')).toHaveCount(1, { timeout: 15000 });
  // A result opens in a new tab, and you read on from there.
  await click('127.0.0.1', '#blank');
  await expect(win.locator('[data-testid^="row-"][data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  await go('/two', '/article');
  await expect(win.locator('[data-testid^="row-"][data-title^="Article on"]')).toHaveCount(1, { timeout: 15000 });
  // A look at another tab, then back to reading.
  await open(win, site.url('/two?elsewhere'));
  await expect(win.locator('[data-testid^="row-"][data-title="Page Two"]')).toHaveCount(1, { timeout: 15000 });
  await win.locator('[data-testid^="row-"][data-title^="Article on"]').click();
  await win.waitForTimeout(800);

  await win.keyboard.press(`${MOD}+[`);
  await expect(win.locator('[data-testid^="row-"][data-title="Page Two"]')).toHaveCount(2, { timeout: 10000 }); // the reading tab is back on its first page
  await win.waitForTimeout(800);
  await win.keyboard.press(`${MOD}+[`);
  await expect.poll(shown, { timeout: 10000 }).toBe('Kite Test Home'); // back where it all started
  await app.close();
});

/**
 * Press ⌘← in the page the way macOS delivers it: the page gets the key first, and one it leaves unused
 * then goes to the menu bar. sendInputEvent has no macOS event behind it and stops after the first step,
 * so the second is done here. Neither needs the window to have the focus.
 */
function pressCmdLeft(app: ElectronApplication) {
  return app.evaluate(async ({ webContents }) => {
    const page = webContents.getAllWebContents().find((w) => w.getType() === 'webview')!;
    for (const type of ['keyDown', 'keyUp'] as const) page.sendInputEvent({ type, keyCode: 'Left', modifiers: ['meta'] });

    const koffi = process.getBuiltinModule('module').createRequire(`${process.cwd()}/package.json`)('koffi');
    const lib = koffi.load('/usr/lib/libobjc.A.dylib');
    const P = 'uintptr_t';
    const cls = lib.func('objc_getClass', P, ['str']);
    const sel = lib.func('sel_registerName', P, ['str']);
    const send = lib.func('objc_msgSend', P, [P, P]);
    const sendText = lib.func('objc_msgSend', P, [P, P, 'str']);
    const later = lib.func('objc_msgSend', 'void', [P, P, P, P, 'double']);
    const point = koffi.struct({ x: 'double', y: 'double' });
    const keyEvent = lib.func('objc_msgSend', P, [P, P, 'uint64', point, 'uint64', 'double', 'int64', P, P, P, 'bool', 'uint16']);
    const left = sendText(cls('NSString'), sel('stringWithUTF8String:'), '\uF702');
    const KEY_DOWN = 10;
    const CMD_ARROW = (1 << 20) | (1 << 21) | (1 << 23); // command, and the two flags every arrow key carries
    const event = keyEvent(cls('NSEvent'), sel('keyEventWithType:location:modifierFlags:timestamp:windowNumber:context:characters:charactersIgnoringModifiers:isARepeat:keyCode:'), KEY_DOWN, { x: 0, y: 0 }, CMD_ARROW, performance.now() / 1000, 0, 0, left, left, false, 123);
    const menu = send(send(cls('NSApplication'), sel('sharedApplication')), sel('mainMenu'));
    // From the event loop: the item's click is JavaScript, and may not run inside this native call.
    later(menu, sel('performSelector:withObject:afterDelay:'), sel('performKeyEquivalent:'), event, 0);
  });
}

test('⌘← recorded as Go Back goes back one page for one press', async () => {
  test.skip(process.platform !== 'darwin', 'the menu bar takes keys only on macOS');
  const { app, win } = await launch();
  await win.keyboard.press(`${MOD}+Comma`);
  await win.getByTestId('settings-shortcuts').click();
  await win.getByTestId('key-btn-back').click();
  await win.keyboard.press(`${MOD}+ArrowLeft`);
  await expect(win.getByTestId('key-caps-back')).toContainText('←');
  await win.keyboard.press('Escape');
  await expect(win.getByTestId('settings')).toHaveCount(0);

  await open(win, site.url('/two?p=1'));
  const at = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')?.getURL().split('?')[1]);
  await expect.poll(at, { timeout: 15000 }).toBe('p=1');
  for (const p of ['p=2', 'p=3', 'p=4']) {
    await app.evaluate(({ webContents }, q) => {
      void webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.executeJavaScript(`location.href = '/two?${q}'`, true); // as if you clicked a link
    }, p);
    await expect.poll(at, { timeout: 15000 }).toBe(p);
    await win.waitForTimeout(500);
  }
  for (const p of ['p=3', 'p=2']) {
    await pressCmdLeft(app);
    await win.waitForTimeout(1500); // long enough for a second step back to show
    expect(await at()).toBe(p);
  }
  // Picking it in the menu still works.
  await app.evaluate(({ Menu }) => {
    const back = Menu.getApplicationMenu()!.items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === 'Go Back')!;
    back.click();
  });
  await expect.poll(at, { timeout: 10000 }).toBe('p=1');
  await app.close();
});

test('a search keeps its words when tracking parameters are taken off its address', async () => {
  const { app, win } = await launch();
  await open(win, site.url('/two?q=red+kite+c%2B%2B&utm_source=x&oq=red+kite'));
  const at = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')?.getURL().split('?')[1]);
  await expect.poll(at, { timeout: 15000 }).toBe('q=red+kite+c%2B%2B&oq=red+kite');
  await app.close();
});
