import { expect, test } from '@playwright/test';

const ARTIFACT_DIR =
  'C:/Users/Dhina/.gemini/antigravity/brain/dad248b4-87c6-4a6c-bf8d-dcfbe792c872';

test('Phase 9E Analytics Studio: Overview, Audience, Optimization, Experiments & Reporting', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const ts = Date.now();
  const email = `e2e-p9e-${ts}@zunowave.local`;

  // 1. Register & Onboard Workspace
  await page.goto('/auth');
  await page.getByRole('button', { name: /Create an account/i }).click();
  await page.getByLabel(/Full Name/i).fill('Analytics Studio Tester');
  await page.getByLabel(/Work Email/i).fill(email);
  await page.getByLabel(/Password/i).fill('StrongPassword!2026');
  await page.getByRole('button', { name: /Create Account & Continue/i }).click();

  await expect(page.getByRole('heading', { name: /Workspace Onboarding/i })).toBeVisible();
  await page.getByLabel(/Workspace Name/i).fill('Analytics E2E WS');
  await page.getByRole('button', { name: /Finish Onboarding & Enter Studio/i }).click();
  await expect(page.getByRole('heading', { name: /Good morning, Creator!/i })).toBeVisible();

  // 2. Navigate to Analytics Studio
  await page.goto('/analytics');
  await expect(
    page.getByRole('heading', { name: /Analytics & Audience Intelligence/i })
  ).toBeVisible({ timeout: 10_000 });

  // Verify Data Availability & honest empty state
  await expect(page.getByText(/Data Availability & Platform Freshness/i)).toBeVisible();
  await expect(page.getByText(/Missing Credentials/i).first()).toBeVisible();
  await expect(page.getByText(/No Observed Platform Analytics Yet/i)).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase9e_overview.png`, fullPage: true });

  // 3. Audience Intelligence Tab
  await page.getByRole('button', { name: /Audience Intelligence/i }).click();
  await expect(page.getByText(/Aggregated platform-level audience distributions/i)).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase9e_audience.png`, fullPage: true });

  // 4. Optimization & Experiments Tab
  await page.getByRole('button', { name: /Optimization & Experiments/i }).click();
  await page.getByRole('button', { name: /Generate Recommendations/i }).click();
  await expect(page.getByText(/Collect Baseline Analytics Before Optimization/i)).toBeVisible({
    timeout: 10_000,
  });

  await page.getByLabel(/Experiment Name/i).fill('Hook Retention Test');
  await page.getByLabel(/Hypothesis/i).fill('Question hook improves 5s retention');
  await page.getByRole('button', { name: /Create Experiment/i }).click();
  await expect(page.getByText('Hook Retention Test')).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase9e_optimization_experiments.png`, fullPage: true });

  // 5. Reporting & Exports Tab (CSV, JSON, Backend Report)
  await page.getByRole('button', { name: /Reporting & Exports/i }).click();
  const [csvDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Export CSV/i }).click(),
  ]);
  expect(csvDownload.suggestedFilename()).toContain('zunowave-analytics-30d.csv');

  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Export JSON/i }).click(),
  ]);
  expect(jsonDownload.suggestedFilename()).toContain('zunowave-analytics-30d.json');

  await page.getByRole('button', { name: /Save Backend Report/i }).click();
  await expect(page.getByText(/Saved backend performance report/i)).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase9e_reporting.png`, fullPage: true });
});
