import { expect, test } from '@playwright/test';

const ARTIFACT_DIR =
  'C:/Users/Dhina/.gemini/antigravity/brain/dad248b4-87c6-4a6c-bf8d-dcfbe792c872';

test('Phase 8E Publishing Studio: Composer, Calendar, Queue & Campaigns, and Social Accounts', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const ts = Date.now();
  const email = `e2e-p8e-${ts}@zunowave.local`;

  // 1. Register & Onboard Workspace
  await page.goto('/auth');
  await page.getByRole('button', { name: /Create an account/i }).click();
  await page.getByLabel(/Full Name/i).fill('Publishing Studio Tester');
  await page.getByLabel(/Work Email/i).fill(email);
  await page.getByLabel(/Password/i).fill('StrongPassword!2026');
  await page.getByRole('button', { name: /Create Account & Continue/i }).click();

  await expect(page.getByRole('heading', { name: /Workspace Onboarding/i })).toBeVisible();
  await page.getByLabel(/Workspace Name/i).fill('Publishing E2E WS');
  await page.getByRole('button', { name: /Finish Onboarding & Enter Studio/i }).click();
  await expect(page.getByRole('heading', { name: /Good morning, Creator!/i })).toBeVisible();

  // 2. Create a Project
  await page.getByRole('button', { name: /Create New Project/i }).click();
  await page.getByPlaceholder(/Q1 Product Keynote Highlights/i).fill('Phase 8E Launch Video');
  await page.getByRole('dialog').getByRole('button', { name: /Create Project/i }).click();
  await expect(page.getByRole('heading', { name: /Project Management/i })).toBeVisible();

  // 3. Create & Approve a Platform Variant in Review & Approval
  await page.goto('/review');
  await expect(
    page.getByRole('heading', { name: /Quality Intelligence & Optimization Dashboard/i })
  ).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /Platform Variants/i }).click();
  await page.getByRole('button', { name: /Create Variant/i }).click();
  await expect(page.getByRole('button', { name: /Approve Variant/i })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: /Approve Variant/i }).click();
  await expect(page.getByText(/Spec Compliant: Yes/i)).toBeVisible({ timeout: 10_000 });

  // 4. Open Publishing Studio
  await page.goto('/publishing');
  await expect(page.getByRole('heading', { name: /Publishing Studio/i })).toBeVisible({
    timeout: 10_000,
  });

  // Verify 9-stage Production & Distribution Pipeline
  await expect(page.getByText(/Production & Distribution Pipeline/i)).toBeVisible();
  await expect(page.getByText('Human Content Approval', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Publishing Authorization', { exact: true }).first()).toBeVisible();

  // Verify Publishing Composer shows approved variant & separate authorization checkbox
  await expect(page.getByText(/1\. Select Approved Content & Account/i)).toBeVisible();
  await expect(page.getByText(/Grant Explicit Publishing Authorization/i)).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase8e_composer.png`, fullPage: true });

  // 5. Switch to Content Calendar
  await page.getByRole('button', { name: /Content Calendar/i }).click();
  await expect(page.getByRole('button', { name: /Month View/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /Week View/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /Day View/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /List View/i })).toBeVisible();
  await expect(page.getByLabel('Calendar display timezone')).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase8e_calendar.png`, fullPage: true });

  // 6. Switch to Queue & Campaigns
  await page.getByRole('button', { name: /Queue & Campaigns/i }).click();
  await expect(page.getByText(/Live Publishing Queue/i)).toBeVisible();
  await expect(page.getByText(/Multi-Platform Campaign Builder/i)).toBeVisible();
  await expect(page.getByText(/Bounded Recurring Policies/i)).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase8e_queue_campaigns.png`, fullPage: true });

  // 7. Switch to Social Accounts
  await page.getByRole('button', { name: /Social Accounts/i }).click();
  await expect(page.getByText(/OAuth 2\.0 \+ Encrypted Credential Vault/i)).toBeVisible();
  await expect(page.getByText(/Missing Credentials/i).first()).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase8e_social_accounts.png`, fullPage: true });
});
