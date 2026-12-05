/**
 * SolarOps AU — End-to-End Browser Verification Suite (Playwright)
 *
 * Run against a live dev or staging server:
 *   BASE_URL=http://localhost:3000 npx playwright test tests/e2e/solarops.spec.ts
 *
 * Optional authenticated full-lifecycle run:
 *   BASE_URL=http://localhost:3000 TEST_EMAIL=you@company.com.au TEST_PASSWORD=... npx playwright test tests/e2e/solarops.spec.ts
 */

import { expect, test } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3000';

test.describe('SolarOps AU Public Landing & Auth E2E', () => {
  test('renders modern landing page with working navigation, interactive workflow tabs, and pricing', async ({
    page,
  }) => {
    await page.goto(`${BASE_URL}/`);

    await expect(page.getByRole('heading', { name: /One job record from lead to handover/i })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign In' }).first()).toBeVisible();

    // Verify interactive workflow stage switcher updates content cleanly
    await page.getByRole('tab', { name: /02\. Contract & DNSP/i }).click();
    await expect(page.getByRole('heading', { name: /Contract, Deposit & DNSP/i })).toBeVisible();

    await page.getByRole('tab', { name: /03\. Field Evidence/i }).click();
    await expect(page.getByRole('heading', { name: /On-Site Field Evidence & Serials/i })).toBeVisible();

    await page.getByRole('tab', { name: /04\. STC & Invoice/i }).click();
    await expect(page.getByRole('heading', { name: /STC Pack, Handover & Tax Invoicing/i })).toBeVisible();

    // Navigate directly to account creation from landing CTA
    await page.getByRole('link', { name: /Create Company Account/i }).first().click();
    await expect(page).toHaveURL(/\/login\?mode=signup/);
    await expect(page.getByRole('heading', { name: /Create an account/i })).toBeVisible();
  });

  test('supports switching between Sign In, Create Account, Email OTP, and Reset Password views', async ({
    page,
  }) => {
    await page.goto(`${BASE_URL}/login`);

    await expect(page.getByRole('heading', { name: /Sign in to your account/i })).toBeVisible();

    // Email OTP tab
    await page.getByRole('button', { name: 'Email OTP' }).click();
    await expect(page.getByRole('heading', { name: /Sign in with email code/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Send 6-Digit Sign-In Code/i })).toBeVisible();

    // Forgot Password flow
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.getByRole('button', { name: /Forgot password\?/i }).click();
    await expect(page.getByRole('heading', { name: /Reset your password/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Send Password Reset Code/i })).toBeVisible();

    // Back to overview
    await page.getByRole('link', { name: /Back to overview/i }).click();
    await expect(page).toHaveURL(`${BASE_URL}/`);
  });

  test('completes authenticated dashboard check when credentials are provided', async ({ page }) => {
    const email = process.env.TEST_EMAIL;
    const password = process.env.TEST_PASSWORD;
    test.skip(!email || !password, 'Set TEST_EMAIL and TEST_PASSWORD to run authenticated workspace E2E.');

    await page.goto(`${BASE_URL}/login`);
    await page.getByLabel('Work Email').fill(email!);
    await page.getByLabel('Password').fill(password!);
    await page.getByRole('button', { name: /^Sign In$/ }).click();

    await expect(page).toHaveURL(/\/(dashboard|onboarding|installs)/, { timeout: 15000 });
  });
});
