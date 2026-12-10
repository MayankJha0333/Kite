import { test, expect, openApp, newTab, todayRows, MOD } from './fixtures';

test.describe('little window', () => {
  test('⌘⌥N and ⌥⌘-click ask for a little window', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'a.com');
    await page.keyboard.press(`${MOD}+Alt+n`);
    await page.frameLocator('.surface-slot[data-visible] iframe').locator('#external').click({ modifiers: ['Alt', 'Meta'] });
    const opened = await page.evaluate(() => window.__kiteTest!.littleOpened);
    expect(opened).toEqual(['kite://new', 'https://elsewhere.test/article']);
    await expect(todayRows(page)).toHaveCount(1); // the page itself didn't navigate
    await expect(page.getByTestId('url-pill')).toHaveText('a.com');
  });

  test('a blank little window starts with a search box', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little');
    await expect(page.getByTestId('little-input')).toBeFocused();
    await page.getByTestId('little-input').fill('quick.example');
    await page.getByTestId('little-input').press('Enter');
    await expect(page.getByTestId('little-url')).toContainText('quick.example');
    await expect(page.frameLocator('iframe').locator('#title')).toHaveText('quick.example');
  });

  test('shows the page and moves it to the main window (any Space)', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/story'));
    await expect(page.getByTestId('little-url')).toContainText('read.example/story');
    await page.getByTestId('little-open-main').click();
    let moved = await page.evaluate(() => window.__kiteTest!.littleMoved);
    expect(moved).toEqual([{ url: 'https://read.example/story', spaceId: null }]);
    await page.getByTestId('little-open-menu').click();
    await page.locator('[data-testid^="little-space-"]').first().click();
    moved = await page.evaluate(() => window.__kiteTest!.littleMoved);
    expect(moved[1].spaceId).not.toBeNull();
  });

  test('its bar says what the page is, offers Open in Kite, and keeps the rest in a menu', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/story'));
    const little = page.getByTestId('little');
    await expect(little).toHaveAttribute('data-mac', 'true');
    // The site in full ink, the rest of the address quieter.
    const [site, rest] = await page.getByTestId('little-url').evaluate((el) => [getComputedStyle(el.querySelector('b')!).color, getComputedStyle(el).color]);
    expect(site).not.toBe(rest);
    await expect(page.getByTestId('little-url').locator('b')).toHaveText('read.example');
    await expect(page.getByTestId('little-open-main')).toHaveText('Open in Kite');
    // The window is drawn from the same tokens as the main one.
    expect(await little.evaluate((el) => getComputedStyle(el).getPropertyValue('--thread-w').trim())).toBe('2px');
    await page.getByTestId('little-open-menu').click();
    await expect(page.getByRole('menuitem')).toHaveText([/^Open in .+/, 'Reload', 'Copy Link', /^Close Window/]);
    await page.keyboard.press('Escape'); // Esc backs out of the menu first
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(little).toBeVisible();
  });

  test('with nothing open it is a search box over a list of places to go (Arc\'s Little window)', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little');
    await expect(page.getByTestId('little-input')).toHaveAttribute('placeholder', 'Search or enter address');
    await expect(page.getByTestId('little-results')).toBeVisible();
    await expect(page.locator('.empty')).toHaveCount(0); // the shared empty state is a different thing
  });

  test('the highlighted row is what Return opens, including a completion', async ({ page }) => {
    await openApp(page);
    await newTab(page, 'github.com');
    await page.goto('/?platform=darwin&mode=little');
    await page.getByTestId('little-input').pressSequentially('gi');
    await expect(page.getByTestId('little-input')).toHaveValue('github.com');
    const on = page.locator('[data-testid="little-result"][data-on]');
    await expect(on).toContainText('github.com');
    await page.getByTestId('little-input').press('Enter');
    await expect(page.getByTestId('little-url')).toContainText('github.com');
  });

  test('links inside the little window navigate it; click the address to edit', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/'));
    await page.frameLocator('iframe').locator('#same').click();
    await expect(page.getByTestId('little-url')).toContainText('read.example/page-2');
    await page.getByTestId('little-url').click();
    await page.getByTestId('little-input').fill('other.example');
    await page.getByTestId('little-input').press('Enter');
    await expect(page.getByTestId('little-url')).toContainText('other.example');
  });

  test('the main window opens a page handed over from a little window', async ({ page }) => {
    await openApp(page);
    // Simulate the hand-over event the main process delivers after "Open in Kite".
    await page.evaluate(() => window.__kiteTest!.handOver('https://handed.example/', null));
    await expect(todayRows(page)).toHaveCount(1);
    await expect(page.getByTestId('url-pill')).toHaveText('handed.example');
  });

  test('a little window that archived itself shows up in the Archive', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.__kiteTest!.littleArchived('https://brief.example/', 'Brief look'));
    await page.keyboard.press(`${MOD}+y`);
    await expect(page.getByTestId('archive-row')).toHaveAttribute('data-title', 'Brief look');
  });

  test('the page actions work in a little window: find, zoom, print, copy link, save', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/story'));
    await expect(page.getByTestId('little-url')).toContainText('read.example');
    await page.evaluate(() => window.__kiteTest!.shortcut('findInPage'));
    await expect(page.getByTestId('find-bar')).toBeVisible();
    await expect(page.getByTestId('find-input')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('find-bar')).toHaveCount(0);
    await expect(page.getByTestId('little')).toBeVisible(); // Esc closed the bar, not the window
    await page.evaluate(() => {
      window.__kiteTest!.shortcut('zoomIn');
      window.__kiteTest!.shortcut('print');
      window.__kiteTest!.shortcut('copyUrl');
    });
    await expect(page.getByText('Copied link')).toBeVisible();
    expect(await page.evaluate(() => window.__kiteTest!.calls)).toContain('print');
  });

  test('a site that asks for a name and password gets the sign-in sheet in a little window', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/story'));
    await expect(page.getByTestId('little-url')).toContainText('read.example');
    await page.evaluate(() => window.__kiteTest!.authRequest({ id: 'auth-1', host: 'router.local', realm: 'Admin', isProxy: false, secure: true, retry: false }));
    await expect(page.getByTestId('auth-prompt')).toContainText('Sign in to router.local');
    await page.getByTestId('auth-user').fill('kite');
    await page.getByTestId('auth-pass').fill('pw');
    await page.getByTestId('auth-submit').click();
    await expect(page.getByTestId('auth-prompt')).toHaveCount(0);
    expect(await page.evaluate(() => window.__kiteTest!.authAnswers)).toEqual([{ id: 'auth-1', answer: { user: 'kite', pass: 'pw' } }]);
  });

  test('the menu takes the arrow keys', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/story'));
    await page.getByTestId('little-open-menu').click();
    const items = page.getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('little-open-menu')).toBeFocused();
  });

  test('the menu has one highlight, which the pointer moves, and its catcher goes with the menu', async ({ page }) => {
    await page.goto('/?platform=darwin&mode=little&url=' + encodeURIComponent('https://read.example/story'));
    await page.getByTestId('little-open-menu').click();
    const items = page.getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    await items.nth(1).hover();
    await expect(items.nth(1)).toBeFocused();
    await expect(items.first()).not.toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.little-menu-catcher')).toHaveCount(0);
  });

  test('a saved page can open in a little window, but a page can never ask for one', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.__kiteTest!.openRequest({ url: 'file:///tmp/a.html', disposition: 'new-tab', sourceTabId: null }));
    await page.evaluate(() => window.__kiteTest!.openRequest({ url: 'file:///tmp/b.html', disposition: 'little', sourceTabId: null }));
    expect(await page.evaluate(() => window.__kiteTest!.littleOpened)).toEqual(['file:///tmp/b.html']);
    await expect(todayRows(page)).toHaveCount(0);
  });
});
