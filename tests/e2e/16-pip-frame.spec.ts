import type { Page } from '@playwright/test';
import { test, expect, openApp, newTab } from './fixtures';

// Kite's floating video controls (laid out like Arc's) — in their own see-through window.
const state = (page: Page, s: Partial<{ mode: 'full' | 'mini'; t: number; d: number; paused: boolean; muted: boolean; rate: number; volume: number; ended: boolean; waiting: boolean; title: string; host: string; thumb: string; rounded: boolean }>) =>
  page.evaluate((v) => window.__kiteTest!.pipFrameState({ mode: 'full', t: 252, d: 660, paused: false, title: 'A video', host: 'youtube.com', ...v }), s);
const hooks = (page: Page) => page.evaluate(() => ({ actions: window.__kiteTest!.pipFrameActions, media: window.__kiteTest!.pipFrameMedia, drags: window.__kiteTest!.pipFrameDrags }));

test.describe('floating video controls (Arc layout)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 470, height: 260 }); // the size of a floating video
    await page.goto('/?platform=darwin&mode=pip');
    await expect(page.getByTestId('pip-frame')).toBeAttached();
    await state(page, {});
  });

  test('controls appear when you move the mouse over the video, and fade away', async ({ page }) => {
    const top = page.locator('.pipd-top'); // the top bar fades as one
    await expect(page.getByTestId('pip-frame')).not.toHaveAttribute('data-shown', /.*/, { timeout: 5000 });
    await expect(top).toHaveCSS('opacity', '0');
    await page.mouse.move(200, 120);
    await page.mouse.move(210, 125);
    await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-shown');
    await expect(top).toHaveCSS('opacity', '1');
    for (const id of ['pip-frame-minimize', 'pip-frame-back', 'pip-play', 'pip-skip-back', 'pip-skip-fwd', 'pip-seek']) await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId('pip-frame')).not.toHaveAttribute('data-shown', /.*/, { timeout: 5000 });
  });

  test('the keyboard sees what it focuses, and Space plays and pauses', async ({ page }) => {
    await expect(page.getByTestId('pip-frame')).not.toHaveAttribute('data-shown', /.*/, { timeout: 5000 });
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-shown'); // focus brings the controls up
    await expect(page.locator('.pipd-top')).toHaveCSS('opacity', '1');
    await page.getByTestId('pip-frame').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    expect((await hooks(page)).media).toEqual([{ cmd: 'toggle' }, { cmd: 'skip', by: 5 }, { cmd: 'skip', by: -5 }]);
    // On a button, Space is that button's own press, not a second toggle.
    await page.getByTestId('pip-mute').focus();
    await page.keyboard.press('Space');
    expect((await hooks(page)).media.at(-1)).toEqual({ cmd: 'mute' });
  });

  test('keys: J and L skip 15, Up and Down change the volume, M mutes, < and > change speed, Esc closes', async ({ page }) => {
    await page.getByTestId('pip-frame').focus();
    for (const k of ['j', 'l', 'ArrowUp', 'ArrowDown', 'm', 'Shift+>', 'Shift+<', 'Escape']) await page.keyboard.press(k);
    const h = await hooks(page);
    expect(h.media).toEqual([
      { cmd: 'skip', by: -15 },
      { cmd: 'skip', by: 15 },
      { cmd: 'volume', by: 0.1 },
      { cmd: 'volume', by: -0.1 },
      { cmd: 'mute' },
      { cmd: 'rate', rate: 1.25 },
      { cmd: 'rate', rate: 1 },
    ]);
    expect(h.actions).toEqual(['close']);
    await expect(page.getByTestId('pip-hud')).toHaveText('1x');
  });

  test('a live stream ignores the skip keys', async ({ page }) => {
    await state(page, { d: 0 });
    await page.getByTestId('pip-frame').focus();
    await page.keyboard.press('ArrowRight');
    expect((await hooks(page)).media).toEqual([]);
  });

  test('the speed button steps through 0.5x to 2x and wraps', async ({ page }) => {
    await state(page, { rate: 1 });
    await page.mouse.move(200, 120);
    await page.mouse.move(210, 125);
    const rate = page.getByTestId('pip-rate');
    await expect(rate).toHaveText('1x');
    await rate.click();
    expect((await hooks(page)).media.at(-1)).toEqual({ cmd: 'rate', rate: 1.25 });
    await expect(rate).toHaveText('1.25x');
    await state(page, { rate: 2 });
    await rate.click();
    expect((await hooks(page)).media.at(-1)).toEqual({ cmd: 'rate', rate: 0.5 });
  });

  test('an ended video offers Replay instead of a black frame, and Space replays', async ({ page }) => {
    await state(page, { ended: true, paused: true, t: 660 });
    await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-shown');
    await expect(page.getByTestId('pip-play')).toHaveAttribute('aria-label', 'Replay');
    await page.getByTestId('pip-play').click();
    expect((await hooks(page)).media.at(-1)).toEqual({ cmd: 'replay' });
    await state(page, { ended: true, paused: true, t: 660 });
    await page.getByTestId('pip-frame').focus();
    await page.keyboard.press('Space');
    expect((await hooks(page)).media.at(-1)).toEqual({ cmd: 'replay' });
  });

  test('a spinner shows while the video waits for data', async ({ page }) => {
    await expect(page.getByTestId('pip-buffering')).toHaveCount(0);
    await state(page, { waiting: true });
    await expect(page.getByTestId('pip-buffering')).toBeVisible();
    await state(page, { waiting: false });
    await expect(page.getByTestId('pip-buffering')).toHaveCount(0);
  });

  test('is set in the system face, and its focus ring is white, not the browser blue', async ({ page }) => {
    await expect(page.getByTestId('pip-frame')).toHaveCSS('font-family', /^-apple-system/);
    await page.keyboard.press('Tab');
    const back = page.getByTestId('pip-frame-back');
    await back.focus();
    await expect(back).toHaveCSS('outline-color', 'rgb(255, 255, 255)');
    await expect(back).toHaveCSS('outline-width', '2px');
  });

  test('stay visible while the video is paused', async ({ page }) => {
    await state(page, { paused: true });
    await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-shown');
    await expect(page.getByTestId('pip-play')).toHaveAttribute('aria-label', 'Play');
  });

  test('top bar: Back to Tab left, the site centred, Minimize then Close right, one row of faint chips', async ({ page }) => {
    await page.mouse.move(100, 100);
    await expect(page.locator('.pipd-top')).toHaveCSS('transform', 'none'); // measured once the bar has settled in
    const back = (await page.getByTestId('pip-frame-back').boundingBox())!;
    const host = (await page.getByTestId('pip-host').boundingBox())!;
    const min = (await page.getByTestId('pip-frame-minimize').boundingBox())!;
    const close = (await page.getByTestId('pip-frame-close').boundingBox())!;
    expect(back.x).toBeLessThan(20);
    expect(back.y).toBeLessThan(20);
    expect(back.x + back.width).toBeLessThan(host.x);
    expect(host.x + host.width).toBeLessThan(min.x);
    expect(Math.abs(host.x + host.width / 2 - 470 / 2)).toBeLessThan(4);
    expect(min.x + min.width).toBeLessThan(close.x);
    expect(close.x + close.width).toBeGreaterThan(450);
    for (const b of [host, min, close]) expect(Math.abs(b.y + b.height / 2 - (back.y + back.height / 2))).toBeLessThan(2); // one top bar
    await expect(page.getByTestId('pip-host')).toHaveText('youtube.com');
    await expect(page.getByTestId('pip-frame-back')).toHaveText('Back to Tab');
    await expect(page.getByTestId('pip-frame-minimize')).toHaveText('Minimize');
    await expect(page.getByTestId('pip-frame-close')).toHaveText('Close');
    for (const id of ['pip-frame-back', 'pip-frame-minimize', 'pip-frame-close']) await expect(page.getByTestId(id)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.32)');
  });

  test('a long site name gives way and never runs under the buttons', async ({ page }) => {
    await state(page, { host: 'a-very-long-subdomain.of-some-video-site.example.com' });
    await page.mouse.move(100, 100);
    const back = (await page.getByTestId('pip-frame-back').boundingBox())!;
    const host = (await page.getByTestId('pip-host').boundingBox())!;
    const min = (await page.getByTestId('pip-frame-minimize').boundingBox())!;
    expect(host.x).toBeGreaterThanOrEqual(back.x + back.width);
    expect(host.x + host.width).toBeLessThanOrEqual(min.x);
  });

  test('play/pause, 15-second skips, and the buttons', async ({ page }) => {
    await page.mouse.move(100, 100);
    await page.getByTestId('pip-play').click();
    await expect(page.getByTestId('pip-play')).toHaveAttribute('aria-label', 'Play');
    await page.getByTestId('pip-skip-back').click();
    await expect(page.getByTestId('pip-time')).toHaveText('3:57');
    await page.getByTestId('pip-skip-fwd').click();
    await page.getByTestId('pip-frame-back').click();
    await page.getByTestId('pip-frame-minimize').click();
    await page.getByTestId('pip-frame-close').click();
    const h = await hooks(page);
    expect(h.media).toEqual([{ cmd: 'toggle' }, { cmd: 'skip', by: -15 }, { cmd: 'skip', by: 15 }]);
    expect(h.actions).toEqual(['back', 'minimize', 'close']);
  });

  test('play/pause and the skips are bare glyphs, with no chip behind them', async ({ page }) => {
    await page.mouse.move(100, 100);
    for (const id of ['pip-play', 'pip-skip-back', 'pip-skip-fwd']) await expect(page.getByTestId(id)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.getByTestId('pip-skip-fwd')).toHaveAccessibleName('Forward 15 seconds');
    await expect(page.getByTestId('pip-skip-back')).toContainText('15');
  });

  test('drag the slider back to an earlier moment', async ({ page }) => {
    await page.mouse.move(100, 100);
    const seek = page.getByTestId('pip-seek');
    await expect(seek).toHaveAttribute('max', '660');
    await expect(seek).toHaveValue('252');
    const box = (await seek.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 6 });
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    const seeks = (await hooks(page)).media.filter((m: any) => m.cmd === 'seek') as { t: number }[];
    expect(seeks.length).toBeGreaterThan(0);
    const final = seeks.at(-1)!.t;
    expect(final).toBeGreaterThan(30);
    expect(final).toBeLessThan(110); // about a tenth of the way in
    await expect(page.getByTestId('pip-time')).toHaveText(new RegExp(`^${Math.floor(final / 60)}:`));
  });

  test('the speaker button mutes and unmutes the video', async ({ page }) => {
    await page.mouse.move(100, 100);
    const mute = page.getByTestId('pip-mute');
    await expect(mute).toHaveAttribute('aria-label', 'Mute');
    await mute.click();
    await expect(mute).toHaveAttribute('aria-label', 'Unmute');
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    expect((await hooks(page)).media).toEqual([{ cmd: 'mute' }]);
    // The real state wins when it arrives.
    await state(page, { muted: false });
    await expect(mute).toHaveAttribute('aria-label', 'Mute');
  });

  test('the time and total ride above the knob while you hover or drag the slider', async ({ page }) => {
    await page.mouse.move(100, 100);
    const label = page.locator('.pipd-scrub-label');
    await expect(label).toBeHidden(); // controls are shown, the label waits for the slider
    const box = (await page.getByTestId('pip-seek').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
    await expect(label).toBeVisible();
    await expect(label).toHaveText('4:12 / 11:00');
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2, { steps: 5 });
    await expect(label).toBeVisible();
    await expect(label).toHaveText(/^\d+:\d\d \/ 11:00$/);
    const l = (await label.boundingBox())!;
    expect(l.y + l.height).toBeLessThanOrEqual(box.y + 1); // above the slider
    expect(Math.abs(l.x + l.width / 2 - (box.x + box.width * 0.25))).toBeLessThan(24); // over the knob
    await page.mouse.move(2, box.y + box.height / 2, { steps: 5 });
    const far = (await label.boundingBox())!;
    expect(far.x).toBeGreaterThanOrEqual(0); // slides along the track instead of hanging off the edge
    await page.mouse.up();
  });

  test('skip arrows turn when pressed', async ({ page }) => {
    await page.mouse.move(100, 100);
    await page.getByTestId('pip-skip-fwd').click();
    await expect(page.locator('[data-testid="pip-skip-fwd"] .pipd-skip-arrow')).toHaveAttribute('data-spin', 'fwd');
    await page.getByTestId('pip-skip-back').click();
    await expect(page.locator('[data-testid="pip-skip-back"] .pipd-skip-arrow')).toHaveAttribute('data-spin', 'back');
  });

  for (const [w, h] of [[300, 170], [220, 124]]) {
    test(`a ${w}x${h} video keeps just the essentials`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.mouse.move(100, 80);
      await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-size', 'compact');
      await expect(page.getByTestId('pip-skip-back')).toBeHidden();
      await expect(page.getByTestId('pip-skip-fwd')).toBeHidden();
      for (const id of ['pip-play', 'pip-seek', 'pip-mute', 'pip-frame-back', 'pip-frame-minimize', 'pip-frame-close']) await expect(page.getByTestId(id)).toBeVisible();
      const back = (await page.getByTestId('pip-frame-back').boundingBox())!;
      const min = (await page.getByTestId('pip-frame-minimize').boundingBox())!;
      const close = (await page.getByTestId('pip-frame-close').boundingBox())!;
      for (const b of [back, min, close]) {
        expect(Math.round(b.width)).toBe(26); // icon only
        expect(Math.round(b.height)).toBe(26);
      }
      await expect(page.getByTestId('pip-frame-back')).toHaveAccessibleName('Back to Tab');
      await expect(page.getByTestId('pip-frame-close')).toHaveAccessibleName('Close');
      // Nothing overlaps: top bar, play and the scrubber row each keep their own space.
      const host = (await page.getByTestId('pip-host').boundingBox())!;
      expect(back.x + back.width).toBeLessThanOrEqual(host.x);
      expect(host.x + host.width).toBeLessThanOrEqual(min.x);
      expect(min.x + min.width).toBeLessThan(close.x);
      const play = (await page.getByTestId('pip-play').boundingBox())!;
      const bar = (await page.locator('.pipd-bottom').boundingBox())!;
      expect(back.y + back.height).toBeLessThan(play.y);
      expect(play.y + play.height).toBeLessThan(bar.y);
      await page.setViewportSize({ width: 470, height: 260 });
      await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-size', 'regular');
    });
  }

  test('a live stream has no slider or skips, just "Live"', async ({ page }) => {
    await state(page, { d: 0 });
    await page.mouse.move(100, 100);
    await expect(page.getByTestId('pip-seek')).toHaveCount(0);
    await expect(page.getByTestId('pip-skip-back')).toHaveCount(0);
    await expect(page.getByText('Live')).toBeVisible();
  });

  test('dragging the video (not a button) moves the floating window', async ({ page }) => {
    await page.mouse.move(230, 200);
    await page.mouse.down();
    await page.mouse.move(260, 210);
    await page.mouse.up();
    await page.mouse.move(20, 15);
    await page.getByTestId('pip-frame-close').click();
    expect((await hooks(page)).drags).toEqual(['start', 'end']); // the button click didn't start a drag
  });

  test('mini player: title, site and time; play/pause, Show video, Close and its own slider', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 90 });
    await state(page, { mode: 'mini', title: 'Lo-fi beats to study to' });
    await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-mode', 'mini');
    await expect(page.getByText('Lo-fi beats to study to')).toBeVisible();
    await expect(page.getByText('· youtube.com')).toBeVisible();
    await expect(page.getByTestId('pip-time')).toHaveText('4:12');
    await page.getByTestId('pip-play').click();
    await page.getByTestId('pip-frame-show').click();
    await page.getByTestId('pip-frame-close').click();
    await page.getByTestId('pip-seek').fill('30');
    const h = await hooks(page);
    expect(h.actions).toEqual(['show', 'close']);
    expect(h.media).toContainEqual({ cmd: 'toggle' });
    expect(h.media).toContainEqual({ cmd: 'seek', t: 30 });
  });

  test('drag an edge or corner to resize the video', async ({ page }) => {
    const box = (await page.getByTestId('pip-edge-se').boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + 4);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + 30);
    await page.mouse.up();
    const e = (await page.getByTestId('pip-edge-e').boundingBox())!;
    await page.mouse.move(e.x + 2, e.y + 20);
    await page.mouse.down();
    await page.mouse.up();
    expect((await hooks(page)).drags).toEqual(['start:se', 'end', 'start:e', 'end']);
  });

  test('mini player shows a snapshot of the video when there is one', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 90 });
    await state(page, { mode: 'mini' });
    await expect(page.locator('.pipm-thumb img')).toHaveCount(0);
    const thumb = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=';
    await state(page, { mode: 'mini', thumb });
    await expect(page.locator('.pipm-thumb img')).toHaveAttribute('src', thumb);
  });

  test('the scrubber spans the video with no bar behind it', async ({ page }) => {
    await page.mouse.move(100, 100);
    await expect(page.locator('.pipd-shade')).toHaveCount(0);
    await expect(page.locator('.pipd-bottom')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const seek = (await page.getByTestId('pip-seek').boundingBox())!;
    const row = (await page.locator('.pipd-bottom').boundingBox())!;
    expect(seek.x).toBeLessThan(16);
    expect(470 - (row.x + row.width)).toBeLessThan(16);
  });

  test('no shade on hover, rounded or not, just the controls', async ({ page }) => {
    await state(page, { rounded: true });
    await page.mouse.move(100, 100);
    await expect(page.getByTestId('pip-frame')).toHaveAttribute('data-shown');
    await expect(page.locator('.pipd-shade')).toHaveCount(0);
    await expect(page.locator('.pipd-bottom')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  });

  test('no line is drawn around the video', async ({ page }) => {
    await state(page, { rounded: true });
    await expect(page.getByTestId('pip-frame')).toHaveCSS('border-radius', '10px');
    const lines = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-testid=pip-frame], [data-testid=pip-frame] *')].filter((el) => {
        const cs = getComputedStyle(el);
        return el.clientWidth >= innerWidth - 2 && (cs.boxShadow !== 'none' || cs.borderTopWidth !== '0px' || cs.outlineStyle !== 'none');
      }).length);
    expect(lines).toBe(0);
  });

  test('the page is see-through', async ({ page }) => {
    for (const sel of ['html', 'body', '#root']) await expect(page.locator(sel)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  });
});

test('“Back to tab” shows that tab in the main window', async ({ page }) => {
  await openApp(page);
  await newTab(page, 'video.example');
  const row = page.locator('[data-title="video.example"]');
  await expect(row).toHaveCount(1);
  const id = (await row.getAttribute('data-testid'))!.replace('row-', '');
  await newTab(page, 'other.example');
  await expect(row).not.toHaveAttribute('data-active');
  await page.evaluate((tabId) => window.__kiteTest!.focusTab(tabId), id);
  await expect(row).toHaveAttribute('data-active');
});
