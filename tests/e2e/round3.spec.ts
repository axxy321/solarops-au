/**
 * SolarOps AU — Round 3: address spaces + mobile layout e2e specs.
 *
 * Run against a dev server with a real signed-in account:
 *   BASE_URL=http://localhost:3000 TEST_EMAIL=you@company.com.au TEST_PASSWORD=<password> npx playwright test tests/e2e/round3.spec.ts
 *
 * Round 2's address fix was "verified" with a schema-level tsx probe and
 * FAILED live — typing "5 Test Road" displayed "5TestRoad". These specs
 * type into the real forms with Playwright's keyboard and assert spaces
 * survive end to end. They are skipped without credentials (npm test
 * excludes tests/e2e/** by design).
 */

import { expect, test } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3000';
const TEST_EMAIL = process.env.TEST_EMAIL || '';
const TEST_PASSWORD = process.env.TEST_PASSWORD || '';

test.describe('Round 3 — address spaces survive real typing (bug 1)', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!TEST_EMAIL || !TEST_PASSWORD, 'needs TEST_EMAIL / TEST_PASSWORD');
    await page.goto(`${BASE_URL}/login`);
    await page.getByLabel('Work Email').fill(TEST_EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard|\/onboarding/);
  });

  test('typing an address with spaces into Add Customer keeps the spaces', async ({ page }) => {
    await page.goto(`${BASE_URL}/customers`);
    await page.getByRole('button', { name: 'Add Customer' }).first().click();

    const street = page.getByLabel('Street Address *');
    await street.click();
    await page.keyboard.type('9 Playwright Way', { delay: 15 });
    await expect(street).toHaveValue('9 Playwright Way');

    await page.getByLabel('First Name *').fill('Playwright');
    await page.getByLabel('Last Name *').fill('E2E Spaces');
    await page.getByLabel('Email *').fill(`pw-e2e-${Date.now()}@example.com`);
    await page.getByLabel('Phone *').fill('0400000000');
    await page.getByLabel('Suburb *').fill('Test Suburb');
    await page.getByLabel('Postcode *').fill('2000');

    await page.getByRole('button', { name: 'Save Customer' }).click();
    await expect(page.getByText('Playwright E2E Spaces')).toBeVisible();
    // The list renders the address with spaces, not "9PlaywrightWay".
    await expect(page.getByText('9 Playwright Way, Test Suburb NSW 2000')).toBeVisible();
  });

  test('typing an address with spaces into Create Job keeps the spaces', async ({ page }) => {
    await page.goto(`${BASE_URL}/jobs`);
    await page.getByRole('button', { name: 'Create Job' }).first().click();

    const siteAddress = page.locator('#job-site-address');
    await siteAddress.click();
    await page.keyboard.type('7 Job Test Lane', { delay: 15 });
    await expect(siteAddress).toHaveValue('7 Job Test Lane');
  });
});

test.describe('Round 3 — mobile 375px layout (bugs 3, 4)', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!TEST_EMAIL || !TEST_PASSWORD, 'needs TEST_EMAIL / TEST_PASSWORD');
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(`${BASE_URL}/login`);
    await page.getByLabel('Work Email').fill(TEST_EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard|\/onboarding/);
  });

  test('no horizontal page scroll on jobs, customers, dashboard, reference', async ({ page }) => {
    for (const path of ['/jobs', '/customers', '/dashboard', '/admin/reference']) {
      await page.goto(`${BASE_URL}${path}`);
      await page.waitForTimeout(800);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} has ${overflow}px of horizontal overflow`).toBe(0);
    }
  });

  test('Create Job button is fully visible at 375px', async ({ page }) => {
    await page.goto(`${BASE_URL}/jobs`);
    const button = page.getByRole('button', { name: 'Create Job' }).first();
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box, 'Create Job button has no bounding box').not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  });

  test('bottom nav never hides the last page content at max scroll', async ({ page }) => {
    await page.goto(`${BASE_URL}/dashboard`);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);
    const nav = page.locator('nav[aria-label="Field navigation"]').first();
    await expect(nav).toBeVisible();
    const navBox = await nav.boundingBox();
    // The layout spacer must be exactly as tall as the nav.
    const spacerHeight = await page.evaluate(() => {
      const spacers = [...document.querySelectorAll('div[aria-hidden="true"]')];
      const spacer = spacers.find((el) => el.className.includes('bottom-nav-height'));
      return spacer ? spacer.getBoundingClientRect().height : 0;
    });
    expect(spacerHeight).toBe(navBox!.height);
  });
});
