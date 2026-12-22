import { expect, test } from '@playwright/test';

const RUN_ID = `e2e-${Date.now()}`;
const USER_A_EMAIL = `${RUN_ID}-a@zunowave.local`;
const USER_B_EMAIL = `${RUN_ID}-b@zunowave.local`;
const PASSWORD = 'StrongPassword!2026';

test.describe('ZunoWave End-to-End SaaS Verification', () => {
  test('unauthorized access redirects unauthenticated users to Sign In and blocks protected APIs', async ({
    page,
    request,
  }) => {
    // Direct unauthenticated API call returns 401
    const apiRes = await request.get('/api/v1/workspaces');
    expect(apiRes.status()).toBe(401);

    // Navigating to a protected route shows Sign In screen
    await page.goto('/projects');
    await expect(page.getByRole('heading', { name: /Sign in to ZunoWave/i })).toBeVisible();
  });

  test('signup, workspace onboarding, project creation, persistence after refresh, research, script studio, workspace switch, logout & login', async ({
    page,
  }) => {
    // 1. Sign Up
    await page.goto('/auth');
    await page.getByRole('button', { name: /Create an account/i }).click();
    await page.getByLabel(/Full Name/i).fill('E2E Creator A');
    await page.getByLabel(/Work Email/i).fill(USER_A_EMAIL);
    await page.getByLabel(/Password/i).fill(PASSWORD);
    await page.getByRole('button', { name: /Create Account & Continue/i }).click();

    // Workspace onboarding
    await expect(page.getByRole('heading', { name: /Workspace Onboarding/i })).toBeVisible();
    await page.getByLabel(/Workspace Name/i).fill('E2E Business Studio');
    await page.getByRole('button', { name: /Finish Onboarding & Enter Studio/i }).click();

    await expect(page.getByRole('heading', { name: /Good morning, Creator!/i })).toBeVisible();

    // 2. Project Creation & Persistence After Refresh
    await page.getByRole('button', { name: /Create New Project/i }).click();
    await page.getByPlaceholder(/Q1 Product Keynote Highlights/i).fill('E2E Persistent Launch Film');
    await page.getByRole('dialog').getByRole('button', { name: /Create Project/i }).click();

    await expect(page.getByRole('heading', { name: /Project Management/i })).toBeVisible();
    await expect(page.getByText('E2E Persistent Launch Film').first()).toBeVisible();

    // Reload page and confirm project persists from PostgreSQL
    await page.reload();
    await expect(page.getByRole('heading', { name: /Project Management/i })).toBeVisible();
    await expect(page.getByText('E2E Persistent Launch Film').first()).toBeVisible();

    // 3. Research Page (persist finding to PostgreSQL)
    await page.getByRole('button', { name: /AI Research/i }).click();
    await expect(page.getByRole('heading', { name: /AI Research Room/i })).toBeVisible();
    await page.getByPlaceholder(/Enter a research topic/i).fill('E2E Video Retention Hooks');
    await page.getByRole('button', { name: /Generate Mock Research/i }).click();
    await expect(page.getByText(/E2E Video Retention Hooks/i).first()).toBeVisible();

    // 4. Script Studio (add scene persisted to PostgreSQL)
    await page.getByRole('button', { name: /Script Studio/i }).click();
    await expect(page.getByRole('heading', { name: /AI Script Studio/i })).toBeVisible();
    await page.getByRole('button', { name: /Add Scene/i }).click();
    await expect(page.getByText('SCENE 01')).toBeVisible();

    // 5. Workspace Switching (create second workspace & switch between them)
    await page.locator('aside').getByRole('button', { expanded: false }).first().click();
    await page.getByRole('button', { name: /Create \/ Rename Workspace/i }).click();
    await page.getByLabel(/Workspace Name/i).fill('E2E Agency Hub');
    await page.getByRole('button', { name: /Save Workspace/i }).click();

    // In the new workspace, E2E Business Studio's project must NOT appear
    await page.getByRole('button', { name: /My Projects/i }).click();
    await expect(page.getByText(/No projects in this workspace yet/i)).toBeVisible();

    // Switch back to E2E Business Studio and confirm project reappears
    await page.locator('aside').getByRole('button', { expanded: false }).first().click();
    await page.getByRole('option', { name: /E2E Business Studio/i }).click();
    await expect(page.getByText('E2E Persistent Launch Film').first()).toBeVisible();

    // 6. Logout & Re-Login
    await page.getByRole('button', { name: /E2E Creator A|User menu/i }).first().click();
    await page.getByRole('button', { name: /Sign out/i }).click();
    await expect(page.getByRole('heading', { name: /Sign in to ZunoWave/i })).toBeVisible();

    await page.getByLabel(/Work Email/i).fill(USER_A_EMAIL);
    await page.getByLabel(/Password/i).fill(PASSWORD);
    await page.getByRole('button', { name: /Sign In$/i }).click();
    await expect(page.getByRole('heading', { name: /Select a Workspace/i })).toBeVisible();
    await page.getByRole('button', { name: /Enter Workspace/i }).click();
    await expect(page.getByRole('heading', { name: /Good morning, Creator!/i })).toBeVisible();
  });

  test('cross-workspace access denial between User A and User B', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      // User A logs in and retrieves their workspace ID
      await pageA.goto('/auth');
      await pageA.getByLabel(/Work Email/i).fill(USER_A_EMAIL);
      await pageA.getByLabel(/Password/i).fill(PASSWORD);
      await pageA.getByRole('button', { name: /Sign In$/i }).click();
      await pageA.getByRole('button', { name: /Enter Workspace/i }).click();

      const wsListA = await pageA.evaluate(async () => {
        const res = await fetch('/api/v1/workspaces', { credentials: 'include' });
        return res.json() as Promise<{ workspaces: Array<{ id: string }> }>;
      });
      const userAWorkspaceId = wsListA.workspaces[0].id;

      // User B signs up separately
      await pageB.goto('/auth');
      await pageB.getByRole('button', { name: /Create an account/i }).click();
      await pageB.getByLabel(/Full Name/i).fill('E2E Creator B');
      await pageB.getByLabel(/Work Email/i).fill(USER_B_EMAIL);
      await pageB.getByLabel(/Password/i).fill(PASSWORD);
      await pageB.getByRole('button', { name: /Create Account & Continue/i }).click();
      await pageB.getByRole('button', { name: /Finish Onboarding & Enter Studio/i }).click();

      // User B attempts to access User A's workspace directly via API -> 403 Forbidden
      const deniedStatus = await pageB.evaluate(async (targetWsId: string) => {
        const res = await fetch(`/api/v1/workspaces/${targetWsId}/projects`, {
          credentials: 'include',
        });
        return res.status;
      }, userAWorkspaceId);

      expect(deniedStatus).toBe(403);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
