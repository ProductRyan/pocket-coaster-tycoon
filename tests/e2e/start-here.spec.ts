import { expect, test } from '@playwright/test';

test.describe('Start here modal', () => {
  test('shows on load with no coaster and points at the Coasters button', async ({ page }) => {
    await page.goto('/');
    const modal = page.getByTestId('start-here-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('Start here');
    await page.getByTestId('start-here-open-btn').click();
    await expect(modal).toBeHidden();
    await expect(page.getByRole('heading', { name: /coaster/i }).first()).toBeVisible();
  });

  test('can be dismissed with Not now', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('start-here-dismiss-btn').click();
    await expect(page.getByTestId('start-here-modal')).toBeHidden();
  });
});
