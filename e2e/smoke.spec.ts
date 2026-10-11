import { test, expect } from '@playwright/test';

test.describe('ASCPT 2.0 E2E Smoke Tests', () => {
  test('loads application shell on root url', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/ASCPT 2.0/i);
    await expect(page.getByText('ASCPT 2.0')).toBeVisible();
  });

  test('navigates to login page', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('button', { name: /دخول/i })).toBeVisible();
  });
});
