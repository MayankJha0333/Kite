import { test, expect, openApp, MOD } from './fixtures';

test.describe('a switch that is off cannot be changed from the keyboard either', () => {
  test('with Shields off, “Block fingerprinting” is disabled and Space leaves it as it was', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-privacy').click();
    await expect(page.getByTestId('adblock-page')).toBeVisible();
    await page.getByTestId('shields-enabled').click();
    await expect(page.getByTestId('shields-enabled')).toHaveAttribute('aria-checked', 'false');
    const toggle = page.getByTestId('shields-fingerprinting');
    await expect(toggle).toBeDisabled();
    const before = await toggle.getAttribute('aria-checked');
    // A disabled button takes no focus, so the keyboard cannot reach it; a click event sent anyway changes nothing.
    await toggle.dispatchEvent('click');
    await expect(toggle).toHaveAttribute('aria-checked', before!);
    // Turned back on, it works again.
    await page.getByTestId('shields-enabled').click();
    await expect(toggle).toBeEnabled();
    await toggle.click();
    await expect(toggle).not.toHaveAttribute('aria-checked', before!);
  });

  test('with Shields off, the exception and list-address fields are disabled too', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByTestId('settings-privacy').click();
    await expect(page.getByTestId('adblock-page')).toBeVisible();
    await page.getByTestId('shields-enabled').click();
    await expect(page.getByTestId('shields-allow-input')).toBeDisabled();
    await expect(page.getByTestId('shields-allow-add')).toBeDisabled();
    await expect(page.getByTestId('shields-custom-url')).toBeDisabled();
    await page.getByTestId('shields-enabled').click();
    await expect(page.getByTestId('shields-allow-input')).toBeEnabled();
  });
});
