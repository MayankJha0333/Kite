import { test, expect, openApp, openCustomize, closeCustomize, newTab } from './fixtures';

// The home page's three layouts and the options of each part (shared/home.ts, home-layouts.css).

const start = (page: import('@playwright/test').Page) => page.getByTestId('start-page').or(page.getByTestId('empty-state'));

test.describe('home page layouts', () => {
  test('Classic is the start; picking a layout redraws the page at once and is kept', async ({ page }) => {
    await openApp(page);
    await expect(start(page)).toHaveAttribute('data-layout', 'classic');
    await openCustomize(page);
    await expect(page.getByTestId('cz-layout-classic')).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId('cz-layout-focus').click();
    await expect(start(page)).toHaveAttribute('data-layout', 'focus');
    await expect(page.getByTestId('start-clock')).toBeVisible();
    // Focus starts without Frequently visited or widgets, and its Favorites are a dock with no heading.
    await expect(page.getByTestId('home-widgets')).toHaveCount(0);
    await expect(start(page).locator('.start-favs .section-label')).toHaveCount(0);
    await expect(page.getByTestId('cz-frequent')).toHaveAttribute('aria-checked', 'false');

    await page.reload();
    await expect(start(page)).toHaveAttribute('data-layout', 'focus');
  });

  test('each layout keeps its own options, and can be put back on its own', async ({ page }) => {
    await openApp(page);
    await openCustomize(page);
    await page.getByTestId('cz-layout-gallery').click();
    await expect(start(page)).toHaveAttribute('data-tile', 'large');
    await expect(page.getByTestId('cz-layout-reset')).toBeDisabled();

    await page.getByTestId('cz-favStyle').getByRole('radio', { name: 'List' }).click();
    await page.getByTestId('cz-clock').getByRole('radio', { name: '24-hour' }).click();
    await expect(start(page)).toHaveAttribute('data-fav-style', 'list');
    await expect(page.getByTestId('start-clock')).toHaveText(/^\d{1,2}:\d{2}$/);

    // Classic was not touched by that.
    await page.getByTestId('cz-layout-classic').click();
    await expect(page.getByTestId('start-clock')).toHaveCount(0);
    await page.getByTestId('cz-layout-gallery').click();
    await expect(page.getByTestId('start-clock')).toBeVisible();

    await page.getByTestId('cz-layout-reset').click();
    await expect(start(page)).toHaveAttribute('data-fav-style', 'tiles');
    await expect(page.getByTestId('start-clock')).toHaveCount(0);
  });

  test('every part of the page can be switched off, and the greeting can use a name', async ({ page }) => {
    await openApp(page);
    await openCustomize(page);
    await page.getByTestId('cz-name').fill('Sam');
    await expect(start(page).locator('.start-greet')).toHaveText(/, Sam$/);

    for (const [id, part] of [['cz-search', '.start-search'], ['cz-favorites', '.start-favs'], ['cz-show-widgets', '.home-widgets'], ['cz-date', '.start-date']] as const) {
      await expect(start(page).locator(part)).toHaveCount(1);
      await page.getByTestId(id).click();
      await expect(start(page).locator(part)).toHaveCount(0);
    }
    // Asking to add a Favorite brings the section back, with its popover.
    await page.getByTestId('cz-add-favorite').click();
    await expect(start(page).locator('.start-favs')).toHaveCount(1);
    await expect(page.locator('.shortcut-pop')).toBeVisible();
  });

  test('a site taken out of Frequently visited is replaced at once by the next most visited, and stays out', async ({ page }) => {
    await openApp(page);
    // Five sites visited, room for four: the fifth waits its turn.
    for (const host of ['alpha.test', 'bravo.test', 'charlie.test', 'delta.test', 'echo.test']) await newTab(page, `https://${host}`);
    await page.getByTestId('btn-new-tab').click();
    await openCustomize(page);
    await page.getByTestId('cz-frequentCount').getByRole('radio', { name: '4' }).click();
    await closeCustomize(page);
    const sites = page.getByTestId('start-site');
    await expect(sites).toHaveCount(4);
    const hosts = () => sites.locator('.start-card-meta').allTextContents().then((all) => all.map((t) => t.split(' ')[0]));
    const before = await hosts();
    const waiting = ['alpha.test', 'bravo.test', 'charlie.test', 'delta.test', 'echo.test'].find((h) => !before.includes(h))!;

    // The small button on the card: the row stays full, the next site in the freed place's stead.
    await sites.first().hover();
    await page.getByTestId('start-site-remove').first().click();
    await expect(sites).toHaveCount(4);
    expect(await hosts()).toEqual([...before.slice(1), waiting]);
    // Undo puts it back where it was.
    await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(hosts).toEqual(before);

    // The card's menu does the same, and it is still gone after a restart. Customize offers no way back.
    await sites.first().click({ button: 'right' });
    await page.getByTestId('start-site-remove-item').click();
    await expect.poll(hosts).toEqual([...before.slice(1), waiting]);
    await page.reload();
    await page.getByTestId('btn-new-tab').click();
    await expect.poll(hosts).toEqual([...before.slice(1), waiting]);
    await openCustomize(page);
    await expect(page.getByTestId('customize').getByText('Show again')).toHaveCount(0);
  });

  test('the tabs at the top of Customize jump to each section, and no layout runs off the page', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await openApp(page);
    await openCustomize(page);
    await expect(page.getByTestId('cz-nav-cz-look')).toHaveAttribute('aria-current', 'true');
    await page.getByTestId('cz-nav-cz-window').click();
    await expect(page.getByTestId('cz-nav-cz-window')).toHaveAttribute('aria-current', 'true');
    await expect(page.getByTestId('cz-reduce')).toBeInViewport();
    await page.getByTestId('cz-nav-cz-home').click();
    await expect(page.getByTestId('cz-layouts')).toBeInViewport();
    for (const id of ['classic', 'focus', 'gallery']) {
      await page.getByTestId(`cz-layout-${id}`).click();
      expect(await start(page).locator('.start-scroll').evaluate((el) => el.scrollWidth - el.clientWidth), id).toBeLessThanOrEqual(0);
    }
  });
});
