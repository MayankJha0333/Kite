import { test, expect, type Page } from '@playwright/test';
import { openApp, settledRows } from './fixtures';
import { sidebarState } from './sidebarState';

/** A saved state whose folder holds `kids` tabs (more than the three rows a glide may start away). */
const seeded = async (page: Page, kids: number, opts: Parameters<typeof sidebarState>[0] = {}) => {
  const { ids, ...state } = sidebarState(opts);
  const items = state.items as Record<string, { children?: string[] }>;
  for (let i = 0; i < kids; i++) {
    const id = `tab_extra${String(i).padStart(5, '0')}`;
    items[id] = { id, kind: 'tab', url: `https://x${i}.example.com`, title: `Extra ${i}`, createdAt: Date.now(), lastActiveAt: Date.now() } as never;
    items[ids.folder].children!.push(id);
  }
  await page.addInitScript(() => {
    localStorage.setItem('kite-taught', JSON.stringify({ pinned: true, today: true }));
    localStorage.setItem('kite.favoritesHintClosed', '1');
  });
  await openApp(page, { state });
  await settledRows(page);
  return ids;
};

/** The distance each gliding element starts from its place, read on the first frame a glide exists. */
const firstGlide = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, number>>((resolve) => {
        const look = () => {
          const out: Record<string, number> = {};
          document.querySelectorAll<HTMLElement>('.sb-scroll [data-flip]').forEach((el) => {
            const a = el.getAnimations().find((x) => x.id === 'flip');
            const t = a && (a.effect as KeyframeEffect).getKeyframes()[0].transform;
            if (t && t !== 'none') out[el.dataset.flip!] = Math.abs(new DOMMatrixReadOnly(String(t)).m42);
          });
          Object.keys(out).length ? resolve(out) : requestAnimationFrame(look);
        };
        look();
      }),
  );

test.describe('sidebar motion, round 2', () => {
  test('everything that makes room starts the same distance away, whatever its height', async ({ page }) => {
    const ids = await seeded(page, 8);
    const closing = firstGlide(page);
    await page.getByTestId(`row-${ids.folder}`).click();
    const start = await closing;
    expect(Object.keys(start)).toContain('sb-head');
    expect(new Set(Object.values(start).map((d) => Math.round(d))).size).toBe(1);
  });
});
