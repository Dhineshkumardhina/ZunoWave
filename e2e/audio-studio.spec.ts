import { expect, test } from '@playwright/test';

const ARTIFACT_DIR =
  'C:/Users/Dhina/.gemini/antigravity/brain/dad248b4-87c6-4a6c-bf8d-dcfbe792c872';

test('Phase 6E Audio Studio: Voice TTS, Timeline Mix, Speech Subtitles & Multilingual Dubbing', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const ts = Date.now();
  const email = `e2e-p6e-${ts}@zunowave.local`;

  await page.goto('/auth');
  await page.getByRole('button', { name: /Create an account/i }).click();
  await page.getByLabel(/Full Name/i).fill('Audio Studio Tester');
  await page.getByLabel(/Work Email/i).fill(email);
  await page.getByLabel(/Password/i).fill('StrongPassword!2026');
  await page.getByRole('button', { name: /Create Account & Continue/i }).click();

  await expect(page.getByRole('heading', { name: /Workspace Onboarding/i })).toBeVisible();
  await page.getByLabel(/Workspace Name/i).fill('Audio Studio E2E WS');
  await page.getByRole('button', { name: /Finish Onboarding & Enter Studio/i }).click();

  await expect(page.getByRole('heading', { name: /Good morning, Creator!/i })).toBeVisible();

  // Create a project so Multilingual Dubbing has an active projectId
  await page.getByRole('button', { name: /Create New Project/i }).click();
  await page.getByPlaceholder(/Q1 Product Keynote Highlights/i).fill('Phase 6E Audio Film');
  await page.getByRole('dialog').getByRole('button', { name: /Create Project/i }).click();
  await expect(page.getByRole('heading', { name: /Project Management/i })).toBeVisible();

  // Navigate to Audio Studio
  await page.goto('/audio');
  await expect(page.getByRole('heading', { name: /Audio & Voice Studio/i })).toBeVisible({
    timeout: 10_000,
  });

  // Verify real provider availability
  await expect(page.getByText('Local System Speech', { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Development Mock (Non-Speech Test Tone)')).toBeVisible();

  // Generate real local TTS voiceover
  await page.getByLabel('Text-to-speech script').fill('ZunoWave audio studio is ready.');
  await page.getByRole('button', { name: /Generate Voiceover/i }).click();
  await expect(page.getByLabel('Audio Preview Player')).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase6e_voice_studio.png`, fullPage: true });

  // Switch to Timeline & Audio Mix
  await page.getByRole('button', { name: /Timeline & Audio Mix/i }).click();
  await expect(page.getByText(/Audio Timeline, Ducking & FFmpeg DSP/i)).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase6e_timeline_mix.png`, fullPage: true });

  // Switch to Speech & Subtitles, transcribe, and export SRT
  await page.getByRole('button', { name: /Speech & Subtitles/i }).click();
  await page.getByRole('button', { name: /Transcribe Selected Asset/i }).click();
  await expect(page.getByRole('button', { name: /Export SRT/i })).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: /Export SRT/i }).click();
  await expect(page.locator('pre')).toContainText('-->');
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase6e_speech_subtitles.png`, fullPage: true });

  // Switch to Multilingual Dubbing, create variant, approve translation, dub
  await page.getByRole('button', { name: /Multilingual Dubbing/i }).click();
  await page.getByRole('button', { name: /Translate & Create Variant/i }).click();
  await expect(page.getByRole('button', { name: /Approve Translation/i })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: /Approve Translation/i }).click();
  await page.getByRole('button', { name: /Generate Dubbed Audio & Video/i }).click();
  await expect(page.getByText(/Dubbing & quality assessment completed/i)).toBeVisible({
    timeout: 30_000,
  });
  await page.screenshot({ path: `${ARTIFACT_DIR}/phase6e_multilingual_dubbing.png`, fullPage: true });
});
