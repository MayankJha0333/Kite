import type { Page } from '@playwright/test';

/** Drag colour dot `index` to a point of the colour field (fractions from its top left), like a hand would. */
export async function dragDot(page: Page, index: number, fx: number, fy: number) {
  const field = (await page.getByTestId('colour-field').boundingBox())!;
  const dot = (await page.getByTestId(`colour-dot-${index}`).boundingBox())!;
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(field.x + field.width * fx, field.y + field.height * fy, { steps: 6 });
  await page.mouse.up();
}

/** The window's colour variable, as the stylesheet sees it. */
export const cssVar = (page: Page, name: string) => page.getByTestId('app').evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name);
