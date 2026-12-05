/**
 * SolarOps AU — Round 4: optimistic auth + cached cold nav + optimistic
 * customer edits + desktop name click.
 *
 * Run against a dev server with a real signed-in account:
 *   BASE_URL=http://localhost:3000 TEST_EMAIL=you@company.com.au TEST_PASSWORD=<password> npx playwright test tests/e2e/round4.spec.ts
 *
 * They are skipped without credentials (npm test excludes tests/e2e/**
 * by design). The cold-load assertions run against the live flow a user
 * sees: sign in once, then reload — the optimistic auth snapshot means
 * the full-page "Loading SolarOps AU..." splash must not reappear.
 */

import { expect, test } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3000';
const TEST_EMAIL = process.env.TEST_EMAIL || '';
const TEST_PASSWORD = process.env.TEST_PASSWORD || '';

async function signIn(page: import('@playwright/test').Page) {
  await page.goto(`${BASE_URL}/login`);
  await page.getByLabel('Work Email').fill(TEST_EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard|\/onboarding/);
}

test.describe('Round 4 — optimistic auth on reload (bug 1)', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!TEST_EMAIL || !TEST_PASSWORD, 'needs TEST_EMAIL / TEST_PASSWORD');
    await signIn(page);
  });

  test('reloading a signed-in tab does not show the full-page splash', async ({ page }) => {
    await page.goto(`${BASE_URL}/dashboard`);
    await expect(page.getByText('Operations Dashboard')).toBeVisible({ timeout: 15000 });
    // Warm the snapshot + the list cache, then reload cold.
    await page.reload();
    // The splash must never appear: the optimistic snapshot renders the
    // shell immediately. Check right after reload and again a second in.
    await expect(page.getByText('Loading SolarOps AU...')).toHaveCount(0);
    await page.waitForTimeout(1000);
    await expect(page.getByText('Loading SolarOps AU...')).toHaveCount(0);
    await expect(page.getByText('Operations Dashboard')).toBeVisible({ timeout: 15000 });
  });

  test('revisiting a warmed page shows cached rows without a skeleton', async ({ page }) => {
    await page.goto(`${BASE_URL}/customers`);
    await expect(page.getByText('Customers')).toBeVisible({ timeout: 15000 });
    await page.goto(`${BASE_URL}/dashboard`);
    await expect(page.getByText('Operations Dashboard')).toBeVisible({ timeout: 15000 });
    // Customers is now warmed in the persisted list cache.
    const t0 = Date.now();
    await page.goto(`${BASE_URL}/customers`);
    await expect(page.getByText('Customers')).toBeVisible({ timeout: 15000 });
    // Rows come from the cache, not the network: the table is present
    // (not the skeleton) within 2 s of navigation.
    const rowsVisible = await page
      .locator('table tbody tr')
      .first()
      .waitFor({ state: 'visible', timeout: 2000 })
      .then(() => true)
      .catch(() => false);
    const elapsed = Date.now() - t0;
    expect(rowsVisible, `cached rows not visible within 2s (took ${elapsed}ms)`).toBe(true);
  });
});

test.describe('Round 4 — customer name click + instant edit refresh (bugs 2, 3)', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!TEST_EMAIL || !TEST_PASSWORD, 'needs TEST_EMAIL / TEST_PASSWORD');
    await signIn(page);
  });

  test('customer name is a button at desktop width and opens the edit modal', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${BASE_URL}/customers`);
    await expect(page.getByText('Customers')).toBeVisible({ timeout: 15000 });
    // The first customer row's name is a button (not a plain cell).
    const nameButton = page.locator('table tbody tr button[title="View / edit customer"]').first();
    await expect(nameButton).toBeVisible({ timeout: 10000 });
    await nameButton.click();
    await expect(page.getByText('Edit Customer')).toBeVisible({ timeout: 5000 });
  });

  test('editing a customer updates the list immediately, no reload', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${BASE_URL}/customers`);
    await expect(page.getByText('Customers')).toBeVisible({ timeout: 15000 });

    // Create a probe customer to edit.
    const stamp = Date.now().toString(36);
    await page.getByRole('button', { name: 'Add Customer' }).first().click();
    await page.getByLabel('First Name *').fill('Round4');
    await page.getByLabel('Last Name *').fill(`E2E ${stamp}`);
    await page.getByLabel('Email *').fill(`r4-e2e-${stamp}@example.com`);
    await page.getByLabel('Phone *').fill('0400000000');
    await page.getByLabel('Street Address *').fill('1 Before Street');
    await page.getByLabel('Suburb *').fill('Sydney');
    await page.getByLabel('Postcode *').fill('2000');
    await page.getByRole('button', { name: 'Save Customer' }).click();
    await expect(page.getByText('1 Before Street')).toBeVisible({ timeout: 10000 });

    // Edit it: the new address must appear in the list without a reload.
    const nameButton = page.locator(`table tbody tr button[title="View / edit customer"]`, {
      hasText: `Round4 E2E ${stamp}`,
    });
    await nameButton.click();
    await expect(page.getByText('Edit Customer')).toBeVisible({ timeout: 5000 });
    await page.getByLabel('Street Address *').fill('2 After Street');
    await page.getByRole('button', { name: 'Save Customer' }).click();
    // The modal closes and the list shows the new address in place.
    await expect(page.getByText('2 After Street')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('1 Before Street')).toHaveCount(0);

    // Cleanup: archive the probe customer.
    const row = page.locator('table tbody tr', { hasText: `Round4 E2E ${stamp}` });
    await row.locator('button[title="Archive customer"]').click();
    await page.getByRole('button', { name: 'Archive Customer' }).click();
    await expect(page.getByText(`Round4 E2E ${stamp}`)).toHaveCount(0);
  });
});
