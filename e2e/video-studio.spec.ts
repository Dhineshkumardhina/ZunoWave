import { expect, test } from '@playwright/test';

const RUN_ID = `e2e-vs-${Date.now()}`;
const EMAIL = `${RUN_ID}@zunowave.local`;
const PASSWORD = 'StrongPassword!2026';
const ARTIFACT_DIR =
  'C:/Users/Dhina/.gemini/antigravity/brain/dad248b4-87c6-4a6c-bf8d-dcfbe792c872';

test.describe('Phase 4D & 5E Operational AI Video Studio E2E', () => {
  test('multi-track editing, AI production planning, cost authorization, scene review, final render & approval with screenshots', async ({
    page,
  }) => {
    // Sign up and onboard workspace
    await page.goto('/auth');
    await page.getByRole('button', { name: /Create an account/i }).click();
    await page.getByLabel(/Full Name/i).fill('Video Studio E2E');
    await page.getByLabel(/Work Email/i).fill(EMAIL);
    await page.getByLabel(/Password/i).fill(PASSWORD);
    await page.getByRole('button', { name: /Create Account & Continue/i }).click();

    await expect(page.getByRole('heading', { name: /Workspace Onboarding/i })).toBeVisible();
    await page.getByLabel(/Workspace Name/i).fill('Video Studio E2E WS');
    await page.getByRole('button', { name: /Finish Onboarding & Enter Studio/i }).click();

    await expect(page.getByRole('heading', { name: /Good morning, Creator!/i })).toBeVisible();

    // Create a project so Script-to-Video has an active projectId
    await page.getByRole('button', { name: /Create New Project/i }).click();
    await page.getByPlaceholder(/Q1 Product Keynote Highlights/i).fill('Phase 5E AI Film');
    await page.getByRole('dialog').getByRole('button', { name: /Create Project/i }).click();
    await expect(page.getByRole('heading', { name: /Project Management/i })).toBeVisible();

    // Navigate to Video Studio
    await page.goto('/video');
    await expect(page.getByRole('heading', { name: /Advanced AI Video Studio/i })).toBeVisible();

    // Verify all 5 tracks exist
    await expect(page.getByText('T1 • Subtitles')).toBeVisible();
    await expect(page.getByText('V2 • B-Roll')).toBeVisible();
    await expect(page.getByText('V1 • Video')).toBeVisible();
    await expect(page.getByText('A1 • Voiceover')).toBeVisible();
    await expect(page.getByText('A2 • Music')).toBeVisible();

    // Timeline operations: Split, Undo, Redo, Trim, Transition
    await page.getByRole('button', { name: 'Split' }).click();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled();
    await page.getByRole('button', { name: 'Redo' }).click();
    await page.getByRole('button', { name: 'Trim' }).click();
    await page.getByRole('button', { name: 'blur_on Transition', exact: true }).click();

    // Phase 5E: AI Video Generation & Automated Production Dashboard
    await expect(
      page.getByRole('heading', { name: /AI Video Generation & Automated Production/i })
    ).toBeVisible();
    await page.getByLabel(/Production Objective|Visual Prompt/i).fill('Launch film for ZunoWave');
    await page.getByRole('button', { name: 'Plan Production' }).click();

    // Wait for Plan & Cost Authorization button
    const authBtn = page.getByRole('button', { name: /Authorize Plan & Cost/i });
    await expect(authBtn).toBeVisible({ timeout: 20_000 });
    await page.screenshot({
      path: `${ARTIFACT_DIR}/phase5e_studio_planned.png`,
      fullPage: true,
    });

    // Open Paid-Generation Confirmation Modal & Confirm
    await authBtn.click();
    await expect(
      page.getByRole('heading', { name: /Confirm Paid AI Video Generation/i })
    ).toBeVisible();
    await page.getByRole('button', { name: /Confirm & Generate/i }).click();

    // Wait for Scene Breakdown & Review
    await expect(page.getByText(/Scene Breakdown & Review/i)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: /Assemble & Render Final Video/i })).toBeVisible({
      timeout: 30_000,
    });
    await page.screenshot({
      path: `${ARTIFACT_DIR}/phase5e_scenes_review.png`,
      fullPage: true,
    });

    // Assemble & Render Final Video via FFmpeg
    await page.getByRole('button', { name: /Assemble & Render Final Video/i }).click();
    const approveFinalBtn = page.getByRole('button', { name: /Approve Final Production/i });
    await expect(approveFinalBtn).toBeVisible({ timeout: 30_000 });
    await approveFinalBtn.click();
    await expect(page.getByText('APPROVED').first()).toBeVisible();
    await page.screenshot({
      path: `${ARTIFACT_DIR}/phase5e_final_approved.png`,
      fullPage: true,
    });
  });
});
