import { expect, test } from '@playwright/test';

const ARTIFACT_DIR =
  'C:/Users/Dhina/.gemini/antigravity/brain/dad248b4-87c6-4a6c-bf8d-dcfbe792c872';

test('Phase 10E Billing Studio & SaaS Admin: Plans, Wallet, History, Cost Preview & Admin RBAC', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const ts = Date.now();
  const email = `e2e-p10e-${ts}@zunowave.local`;

  // 1. Register & Onboard Workspace
  await page.goto('/auth');
  await page.getByRole('button', { name: /Create an account/i }).click();
  await page.getByLabel(/Full Name/i).fill('Billing Studio Tester');
  await page.getByLabel(/Work Email/i).fill(email);
  await page.getByLabel(/Password/i).fill('StrongPassword!2026');
  await page.getByRole('button', { name: /Create Account & Continue/i }).click();

  await expect(page.getByRole('heading', { name: /Workspace Onboarding/i })).toBeVisible();
  await page.getByLabel(/Workspace Name/i).fill('Billing E2E WS');
  await page.getByRole('button', { name: /Finish Onboarding & Enter Studio/i }).click();
  await expect(page.getByRole('heading', { name: /Good morning, Creator!/i })).toBeVisible();

  // 2. Open Billing & Subscription Studio
  await page.goto('/billing');
  await expect(
    page.getByRole('heading', { name: /Billing & Subscription Studio/i })
  ).toBeVisible({ timeout: 10_000 });

  await expect(page.getByText(/Sandbox \/ Illustrative Pricing Mode/i)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Personal Creator' })).toBeVisible();

  // Activate 14-Day Trial via consequence confirmation modal
  await page.getByRole('button', { name: /Start 14-Day Trial/i }).click();
  await expect(page.getByText(/Confirm Subscription Change/i)).toBeVisible();
  await page.getByRole('button', { name: /Confirm Change/i }).click();
  await expect(page.getByText(/FREE_TRIAL/i).first()).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase10e_plans.png`, fullPage: true });

  // 3. Credit Wallet & Usage Tab
  await page.getByRole('button', { name: /Credit Wallet & Usage/i }).click();
  await expect(page.getByText(/Available Credits/i)).toBeVisible();
  await expect(page.getByText(/Missing Credentials/i).first()).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase10e_wallet_usage.png`, fullPage: true });

  // 4. Billing History & Invoices Tab
  await page.getByRole('button', { name: /Billing History & Invoices/i }).click();
  await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase10e_history.png`, fullPage: true });

  // 5. Platform Admin Tab -> Ordinary workspace owner is blocked (403)
  await page.getByRole('button', { name: /Platform Admin/i }).click();
  await expect(
    page.getByText(/Platform Administrator Authorization Required/i)
  ).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase10e_admin_blocked.png`, fullPage: true });

  // 6. Verify Cost Preview in Audio Studio
  await page.goto('/audio');
  await expect(page.getByText(/Cost Preview: Voiceover Synthesis/i)).toBeVisible({
    timeout: 10_000,
  });
});
