import { expect, test } from '@playwright/test';

const ARTIFACT_DIR =
  'C:/Users/Dhina/.gemini/antigravity/brain/dad248b4-87c6-4a6c-bf8d-dcfbe792c872';

test('Phase 7E Quality Intelligence Dashboard: Content Claims, Brand Profile, Platform Variants & Media QA', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const ts = Date.now();
  const email = `e2e-p7e-${ts}@zunowave.local`;

  await page.goto('/auth');
  await page.getByRole('button', { name: /Create an account/i }).click();
  await page.getByLabel(/Full Name/i).fill('Quality Dashboard Tester');
  await page.getByLabel(/Work Email/i).fill(email);
  await page.getByLabel(/Password/i).fill('StrongPassword!2026');
  await page.getByRole('button', { name: /Create Account & Continue/i }).click();

  await expect(page.getByRole('heading', { name: /Workspace Onboarding/i })).toBeVisible();
  await page.getByLabel(/Workspace Name/i).fill('Quality E2E WS');
  await page.getByRole('button', { name: /Finish Onboarding & Enter Studio/i }).click();

  await expect(page.getByRole('heading', { name: /Good morning, Creator!/i })).toBeVisible();

  // Create a project
  await page.getByRole('button', { name: /Create New Project/i }).click();
  await page.getByPlaceholder(/Q1 Product Keynote Highlights/i).fill('Phase 7E QA Film');
  await page.getByRole('dialog').getByRole('button', { name: /Create Project/i }).click();
  await expect(page.getByRole('heading', { name: /Project Management/i })).toBeVisible();

  // Generate a quick audio asset so Media QA has a real asset to assess
  await page.goto('/audio');
  await page.getByLabel('Text-to-speech script').fill('ZunoWave quality audit.');
  await page.getByRole('button', { name: /Generate Voiceover/i }).click();
  await expect(page.getByLabel('Audio Preview Player')).toBeVisible({ timeout: 30_000 });

  // Navigate to Review & Approval -> Quality Intelligence Dashboard
  await page.goto('/review');
  await expect(
    page.getByRole('heading', { name: /Quality Intelligence & Optimization Dashboard/i })
  ).toBeVisible({ timeout: 10_000 });

  // 1. Media QA & Issues
  await page.getByRole('button', { name: /Run Media Quality Check/i }).click();
  await expect(page.getByText(/Score:/i)).toBeVisible({ timeout: 25_000 });
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase7e_media_qa.png`, fullPage: true });

  // 2. Content & Claims
  await page.getByRole('button', { name: /Content & Claims/i }).click();
  await page.getByRole('button', { name: /Run Content & Claim Evaluation/i }).click();
  await expect(page.getByText(/Claims: BLOCKED/i)).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase7e_content_claims.png`, fullPage: true });

  // 3. Brand Intelligence
  await page.getByRole('button', { name: /Brand Intelligence/i }).click();
  await page.getByRole('button', { name: /Save Brand Profile Version/i }).click();
  await expect(page.getByText(/Saved Versions: 1/i)).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase7e_brand_intelligence.png`, fullPage: true });

  // 4. Platform Variants
  await page.getByRole('button', { name: /Platform Variants/i }).click();
  await page.getByRole('button', { name: /Create Variant/i }).click();
  await expect(page.getByRole('button', { name: /Approve Variant/i })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: /Approve Variant/i }).click();
  await expect(page.getByText(/Spec Compliant: Yes/i)).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase7e_platform_variants.png`, fullPage: true });
});
