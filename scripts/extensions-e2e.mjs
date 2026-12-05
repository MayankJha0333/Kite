// Real end-to-end run of the extensions, against the real Chrome Web Store. Not part of CI.
//
//   npm run build && node scripts/extensions-e2e.mjs [outDir] [v2ShotsDir]
//
// It drives the built app with Playwright's _electron on a throwaway profile. The window never
// takes focus (KITE_TEST_QUIET shows it inactive) and nothing here calls focus() or moveTop.
// For each extension: verdict in the review, install, card, its pop-up (a bubble) or options page
// (a tab) rendering, off/on, pin in the toolbar, one check of what that extension needs from the
// engine (Dark Reader's right-click item, Translate's button click, Bitwarden's side panel), remove.
// Writes results.json and screenshots to outDir, and light/dark screenshots of the redesigned
// surfaces to v2ShotsDir.

import { _electron as electron } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OUT = process.argv[2] ?? '/Users/apple/Personal/MArc-ui-shots/extensions-e2e';
const V2 = process.argv[3] ?? '/Users/apple/Personal/MArc-ui-shots/extensions-v2';
mkdirSync(OUT, { recursive: true });
mkdirSync(V2, { recursive: true });
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const ALL = [
  { key: 'darkreader', name: 'Dark Reader', id: 'eimadpbcbfnmbkopoojfekhnkhdbieeh' },
  { key: 'ubol', name: 'uBlock Origin Lite', id: 'ddkjiahejlhfcafbddmgiahcphecmpfh' },
  { key: 'translate', name: 'Google Translate', id: 'aapbdbdomjkkjkaonfhkkikfgjllcleb' },
  { key: 'reactdt', name: 'React Developer Tools', id: 'fmkadmapgofadopljbjfkapdkoienihi' },
  { key: 'bitwarden', name: 'Bitwarden Password Manager', id: 'nngceckbapebfimnlniiiahkandclblb' },
];

const EXTENSIONS = process.env.ONLY ? ALL.filter((e) => process.env.ONLY.split(',').includes(e.key)) : ALL;
const userData = mkdtempSync(join(tmpdir(), 'kite-ext-e2e-'));
const app = await electron.launch({
  // Sandboxed, as the released app runs: the extension engine's worker preload needs it.
  args: ['.'],
  env: { ...process.env, KITE_USER_DATA: userData, KITE_TEST: '1', KITE_TEST_QUIET: '1' },
});
const win = await app.firstWindow();
await win.waitForSelector('[data-testid=sidebar]');
win.setDefaultTimeout(20_000);
/** Text of an element that may not exist (a plain innerText() would wait for it). */
const maybe = async (loc, attr) => ((await loc.count()) ? (attr ? loc.first().getAttribute(attr) : loc.first().innerText()) : '');
await app.evaluate(({ app: a }) => { a.on('render-process-gone', (_e, wc, d) => console.error('render-process-gone', wc.getURL(), JSON.stringify(d))); a.on('child-process-gone', (_e, d) => console.error('child-process-gone', JSON.stringify(d))); });
const results = { startedAt: new Date().toISOString(), extensions: {} };
const save = () => writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
/** Let entrance animations finish before a picture is taken. */
const settle = () => win.evaluate(() => Promise.race([Promise.all(document.getAnimations().map((a) => a.finished.catch(() => 0))), new Promise((r) => setTimeout(r, 1200))])).then(() => win.waitForTimeout(250));
const shot = async (dir, name) => (await settle().catch(() => undefined), win.screenshot({ path: join(dir, `${name}.png`) }).catch(() => undefined));
const step = async (rec, name, fn) => {
  try {
    rec[name] = (await fn()) ?? 'ok';
  } catch (e) {
    rec[name] = `FAIL: ${String(e.message).split('\n')[0]}`;
    await win.screenshot({ path: join(OUT, `fail-${rec.key ?? rec.name ?? 'run'}-${name.replace(/\W+/g, '_')}.png`) }).catch(() => undefined);
  }
  console.error(`[${new Date().toISOString().slice(11, 19)}] ${rec.name ?? ''} ${name}: ${String(rec[name]).slice(0, 140)}`);
};

/** The extension page's own web contents (a pop-up bubble or an options tab): its address, text and a picture of it. */
const pageProbe = (localId, ms = 2500) =>
  app.evaluate(async ({ webContents }, [id, wait]) => {
    const owner = globalThis.__kiteTest.extensions().engineIdOf(id);
    const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().startsWith(`chrome-extension://${owner}/`) && !/_generated_background_page|kite-background/.test(w.getURL()));
    if (!wc) return null;
    await new Promise((r) => setTimeout(r, wait));
    const text = await wc.executeJavaScript('document.body ? document.body.innerText : ""').catch(() => '');
    const html = await wc.executeJavaScript('document.body ? document.body.innerHTML.length : 0').catch(() => 0);
    // A page that is not on screen (yet) never answers capturePage: give up on the picture after 3 seconds.
    const img = await Promise.race([wc.capturePage().then((i) => i.toPNG().toString('base64')), new Promise((r) => setTimeout(() => r(''), 3000))]).catch(() => '');
    return { url: wc.getURL(), textLength: text.trim().length, textSample: text.trim().slice(0, 160), htmlLength: html, img };
  }, [localId, ms]);

/** Closes any pop-up bubble (a child window showing an extension page) without touching focus. */
const closeBubbles = () =>
  app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && w.getParentWindow() && w.webContents.getURL().startsWith('chrome-extension://')) w.destroy();
  });

/** The web page on screen, as a main-process object: its address. */
const sitePage = () =>
  app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview' && /^https?:/.test(w.getURL())).map((w) => w.getURL()));

/** Every menu item every extension registered with chrome.contextMenus, whatever its contexts (the engine's own list). */
const rawMenus = () =>
  app.evaluate(({ session }) => {
    const inst = globalThis.__kiteTest.engine().instanceOf(session.fromPartition('persist:kite'));
    return [...inst.api.contextMenus.menus.values()].flatMap((m) => [...m.values()]).map((p) => ({ id: p.id, title: p.title, contexts: p.contexts, parentId: p.parentId }));
  });

/** What the extension adds to the page's right-click menu, as the engine builds it (the menu itself is not opened). */
const rightClickItems = (localId) =>
  app.evaluate(({ webContents }, id) => {
    const t = globalThis.__kiteTest;
    const wc = webContents.getAllWebContents().filter((w) => w.getType() === 'webview' && /^https?:/.test(w.getURL())).pop();
    if (!wc) return null;
    const params = { pageURL: wc.getURL(), frameURL: '', linkURL: '', srcURL: '', mediaType: 'none', isEditable: false, selectionText: '' };
    const flat = (i) => (i.submenu ? [i.label, ...i.submenu.items.flatMap(flat)] : [i.label]);
    return { url: wc.getURL(), labels: t.engine().contextItems(wc, params).flatMap(flat), id };
  }, localId);

async function openStoreTab(id) {
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill(`https://chromewebstore.google.com/detail/${id}`);
  await win.getByTestId('cb-input').press('Enter');
}
/** Clicks the store page's own "Add to Chrome" button, which Kite answers; false while it isn't there. */
const clickStoreButton = (id) =>
  app.evaluate(async ({ webContents }, sid) => {
    const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getType() === 'webview' && w.getURL().startsWith('https://chromewebstore.google.com/detail/') && w.getURL().includes(sid));
    if (!wc) return false;
    return wc.executeJavaScript(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /add to chrome/i.test(x.innerText) && !x.disabled); if (!b) return false; b.click(); return true; })()`);
  }, id).catch(() => false);
/**
 * Starts adding the open store page's extension: with the store's own button when it works (Kite's
 * bar then steps aside), else with Kite's "Add to Kite" bar. Returns which one it used.
 */
async function beginAdd(id) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await clickStoreButton(id)) return 'store button';
    const bar = win.getByTestId('store-bar-add');
    if ((await bar.count()) && (await bar.isEnabled())) {
      await bar.click({ timeout: 2000 }).catch(() => undefined);
      if (await win.getByTestId('ext-review').count()) return 'Kite bar';
    }
    await win.waitForTimeout(500);
  }
  throw new Error("neither the store's own button nor Kite's bar offered to add it");
}
async function openExtensionsPanel() {
  if (await win.getByTestId('extensions').count()) return;
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill('Extensions');
  await win.getByTestId('cb-result-action').first().click();
  await win.getByTestId('extensions').waitFor();
}

for (const ext of EXTENSIONS) {
  const rec = (results.extensions[ext.key] = { name: ext.name, id: ext.id });
  let localId = '';
  await step(rec, 'review', async () => {
    await openStoreTab(ext.id);
    rec.addedWith = await beginAdd(ext.id);
    await win.getByTestId('ext-review').waitFor({ timeout: 90_000 });
    rec.verdictInReview = (await maybe(win.getByTestId('ext-verdict-callout'))) || '(none)';
    rec.installButton = await win.getByTestId('ext-install').innerText();
    rec.limitsInReview = await maybe(win.getByTestId('ext-limits'));
    await shot(OUT, `${ext.key}-1-review`);
  });
  await step(rec, 'install', async () => {
    await win.getByTestId('ext-install').click();
    // Added: in Kite's list (the store's own button then reads "Remove from Chrome", and Kite's bar, if shown, "Added to Kite").
    const added = () => app.evaluate((_e, sid) => globalThis.__kiteTest.extensions().list().some((x) => x.storeId === sid || x.id === sid), ext.id);
    const until = Date.now() + 60_000;
    while (!(await added())) {
      if (Date.now() > until) throw new Error('not in the list 60 s after Add');
      await win.waitForTimeout(500);
    }
    rec.verdictInStoreBar = (await maybe(win.getByTestId('store-bar').getByTestId('ext-verdict'))) || '(bar stepped aside for the store button)';
    await shot(OUT, `${ext.key}-2-storebar`);
  });
  await step(rec, 'card', async () => {
    await openExtensionsPanel();
    const card = win.locator('article.ext-card', { hasText: ext.name }).first();
    await card.waitFor({ timeout: 15_000 });
    localId = ((await card.getAttribute('data-testid')) ?? '').replace(/^ext-/, '');
    rec.localId = localId;
    rec.cardVerdict = (await maybe(card.getByTestId('ext-verdict'))) || '(none)';
    rec.cardVerdictReason = await maybe(card.getByTestId('ext-verdict'), 'title');
    rec.cardProblem = await maybe(card.getByTestId('ext-problem'));
    rec.buttons = await card.locator('button').allInnerTexts();
    await shot(OUT, `${ext.key}-3-card`);
  });
  // A real page to run them on (the engine tells extensions about tabs, so there must be one).
  await step(rec, 'onAPage', async () => {
    if (await win.getByTestId('sheet-close').count()) await win.getByTestId('sheet-close').click();
    await win.keyboard.press(`${MOD}+t`);
    await win.getByTestId('cb-input').fill('https://example.com/');
    await win.getByTestId('cb-input').press('Enter');
    await win.waitForFunction(() => document.querySelector('.row[data-active]')?.getAttribute('data-title')?.includes('Example'), undefined, { timeout: 30_000 });
    rec.pageOk = (await sitePage()).some((u) => u.startsWith('https://example.com'));
  });
  // Its pop-up opens as a bubble under its button; a second look at it as a picture.
  await step(rec, 'popup', async () => {
    await win.waitForTimeout(600);
    await openExtensionsPanel();
    const card = win.locator(`[data-testid="ext-${localId}"]`);
    if (!(await card.getByTestId('ext-open').count())) return 'no pop-up';
    await card.getByTestId('ext-open').click();
    await win.waitForTimeout(500);
    const probe = await pageProbe(localId);
    if (!probe) throw new Error('no chrome-extension:// page was loaded');
    const { img, ...rest } = probe;
    rec.popupPage = rest;
    if (img) writeFileSync(join(OUT, `${ext.key}-4-popup.png`), Buffer.from(img, 'base64'));
    await closeBubbles();
  });
  // Its options page opens as a tab of Kite's own.
  await step(rec, 'optionsPage', async () => {
    await openExtensionsPanel();
    const card = win.locator(`[data-testid="ext-${localId}"]`);
    if (!(await card.getByTestId('ext-options').count())) return 'no options page';
    await card.getByTestId('ext-options').click();
    await win.getByTestId('extensions').waitFor({ state: 'detached', timeout: 5000 });
    rec.tabTitle = await win.locator('.row[data-active]').getAttribute('data-title');
    const probe = await pageProbe(localId);
    if (!probe) throw new Error('no chrome-extension:// page was loaded');
    const { img, ...rest } = probe;
    rec.optionsPage = rest;
    if (img) writeFileSync(join(OUT, `${ext.key}-4-options.png`), Buffer.from(img, 'base64'));
    await shot(OUT, `${ext.key}-4-options-in-kite`);
  });
  await step(rec, 'toggleAndPin', async () => {
    await openExtensionsPanel();
    const card = win.locator(`[data-testid="ext-${localId}"]`);
    await card.getByTestId('ext-toggle').click();
    await win.waitForFunction((id) => !document.querySelector(`[data-testid="ext-${id}"]`)?.hasAttribute('data-enabled'), localId, { timeout: 15_000 });
    rec.offOk = true;
    await card.getByTestId('ext-toggle').click();
    await win.waitForFunction((id) => document.querySelector(`[data-testid="ext-${id}"]`)?.hasAttribute('data-enabled'), localId, { timeout: 30_000 });
    rec.onOk = true;
    // The puzzle button is in the sidebar's top toolbar; its menu opens downward from it.
    await win.getByTestId('sheet-close').click();
    await win.locator('.sb-top-btns').getByTestId('btn-extensions').click();
    await win.getByTestId(`ext-menu-${localId}`).getByTestId('ext-menu-pin').click();
    rec.menuSidePanelButton = (await win.getByTestId(`ext-menu-${localId}`).getByTestId('ext-menu-side-panel').count()) === 1;
    await win.keyboard.press('Escape');
    rec.pinned = (await win.getByTestId(`ext-pinned-${localId}`).count()) === 1;
  });
  // What each extension needs from the engine.
  if (ext.key === 'darkreader')
    await step(rec, 'check:rightClickItem', async () => {
      // Dark Reader's menu is off until you turn on "Enable context menus" in its options (which asks for an optional
      // permission). Do what that switch does, from its options page, then look at the page's right-click menu.
      const turnedOn = await app.evaluate(async ({ BrowserWindow, session }, id) => {
        const t = globalThis.__kiteTest;
        const url = t.extensions().pageUrl(id, 'options');
        if (!url) return 'no options page';
        // Its options page, in a window that is never shown.
        const w = new BrowserWindow({ show: false, webPreferences: { session: session.fromPartition('persist:kite'), sandbox: true, contextIsolation: true } });
        await w.loadURL(url);
        const granted = await w.webContents.executeJavaScript(`new Promise((r) => chrome.permissions.request({ permissions: ['contextMenus'] }, r))`);
        await w.webContents.executeJavaScript(`chrome.runtime.sendMessage({ type: 'ui-bg-change-settings', data: { enableContextMenus: true } })`);
        await new Promise((r) => setTimeout(r, 800));
        w.destroy();
        return `permission ${granted}`;
      }, localId);
      rec.contextMenuSwitch = turnedOn;
      await win.waitForTimeout(1500);
      const items = await rightClickItems(localId);
      rec.rightClickLabels = items?.labels;
      rec.registeredMenus = await rawMenus();
      if (!items?.labels?.includes('Dark Reader')) throw new Error(`Dark Reader's right-click item is missing (${turnedOn})`);
      return items.labels.join(' | ');
    });
  if (ext.key === 'translate')
    await step(rec, 'check:actionClick', async () => {
      const info = await win.evaluate(() => window.kite.extensionActions());
      rec.actionState = info.map((a) => ({ hasAction: a.hasAction, popup: a.popup, title: a.title, badge: a.badgeText, sidePanel: a.sidePanel }));
      const button = win.getByTestId(`ext-pinned-${localId}`);
      await button.click();
      await win.waitForTimeout(800);
      const probe = await pageProbe(localId, 500);
      rec.clickShowed = probe ? (probe.url.includes('popup') ? 'popup bubble' : probe.url) : 'no window (onClicked fired, or nothing to do)';
      await closeBubbles();
      const labels = (await rightClickItems(localId))?.labels;
      rec.rightClickLabels = labels;
    });
  if (ext.key === 'bitwarden')
    await step(rec, 'check:sidePanel', async () => {
      await win.getByTestId('btn-extensions').click();
      const open = win.getByTestId(`ext-menu-${localId}`).getByTestId('ext-menu-side-panel');
      if (!(await open.count())) {
        await win.keyboard.press('Escape');
        return 'declares no side panel';
      }
      await open.click();
      await win.getByTestId('ext-side-panel').waitFor({ timeout: 10_000 });
      await win.waitForTimeout(2500);
      rec.sidePanelUrl = await win.locator('[data-testid="ext-side-panel"] webview').getAttribute('src');
      rec.sidePanelText = await app.evaluate(async ({ webContents }) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('side-panel') || w.getURL().includes('sidepanel'));
        return wc ? (await wc.executeJavaScript('document.body ? document.body.innerText : ""').catch(() => '')).trim().slice(0, 160) : 'page not found';
      });
      await shot(OUT, `${ext.key}-6-side-panel`);
      await win.getByTestId('ext-side-panel-close').click();
    });
  if (ext.key === 'reactdt')
    await step(rec, 'check:devtools', async () => 'loaded in the session; its panel only appears inside Developer Tools, which opens a window, so it is not opened by this run');
  await step(rec, 'closePageTab', async () => {
    await win.keyboard.press(`${MOD}+w`);
  });
}

// ---- redesigned surfaces, light and dark (the extensions are installed by now) ----
await step(results, 'screenshotsV2', async () => {
  // Over a plain page, not an extension that is still loading.
  await win.keyboard.press(`${MOD}+t`);
  await win.getByTestId('cb-input').fill('https://example.com/');
  await win.getByTestId('cb-input').press('Enter');
  await win.waitForTimeout(1500);
  for (const scheme of ['light', 'dark']) {
    await win.emulateMedia({ colorScheme: scheme });
    await win.waitForTimeout(400);
    await openExtensionsPanel();
    await shot(V2, `extensions-page-${scheme}`);
    await win.locator('article.ext-card').first().getByTestId('ext-details').click();
    await shot(V2, `extension-details-${scheme}`);
    await win.getByTestId('ext-details-back').click();
    await win.getByTestId('sheet-close').click();
    await win.getByTestId('btn-extensions').click();
    await win.getByTestId('ext-menu').waitFor();
    await shot(V2, `puzzle-menu-${scheme}`);
    await win.keyboard.press('Escape');
  }
  await win.emulateMedia({ colorScheme: 'light' });
  // The review, before Add (uBlock Origin Lite): remove it and offer it again.
  await openExtensionsPanel();
  const ubol = win.locator('article.ext-card', { hasText: 'uBlock Origin Lite' });
  await ubol.getByTestId('ext-remove').click();
  await ubol.getByTestId('ext-remove-confirm').click();
  await win.getByTestId('sheet-close').click();
  for (const scheme of ['light', 'dark']) {
    await win.emulateMedia({ colorScheme: scheme });
    await openStoreTab(EXTENSIONS[1].id);
    await beginAdd(EXTENSIONS[1].id);
    await win.getByTestId('ext-review').waitFor({ timeout: 90_000 });
    await shot(V2, `review-${scheme}`);
    await win.getByTestId('ext-cancel').click();
  }
});

// ---- remove each, with its confirm ----
await openExtensionsPanel().catch(() => undefined);
for (const ext of EXTENSIONS) {
  const rec = results.extensions[ext.key];
  await step(rec, 'remove', async () => {
    const card = win.locator('article.ext-card', { hasText: ext.name });
    if (!(await card.count())) return 'already gone';
    await card.getByTestId('ext-remove').click();
    await shot(OUT, `${ext.key}-5-remove-confirm`);
    await card.getByTestId('ext-remove-confirm').click();
    await card.waitFor({ state: 'detached', timeout: 15_000 });
  });
}
results.finishedAt = new Date().toISOString();
save();
await app.close();
rmSync(userData, { recursive: true, force: true });
console.log(JSON.stringify(results, null, 2));
