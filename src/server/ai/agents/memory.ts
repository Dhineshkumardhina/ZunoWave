import { withTenantDb } from '../../db/prisma.ts';
import { getWorkspaceBrandContext } from '../intelligence/brandContextService.ts';
import type { AgentMemoryContext } from './types.ts';

/**
 * Loads strictly workspace-scoped project context for specialist agents.
 * Enforces PostgreSQL RLS via withTenantDb(workspaceId) so no cross-tenant
 * project, brand guideline, research, or approved script data can ever leak.
 */
export async function loadWorkspaceAgentMemory(
  workspaceId: string,
  projectId?: string | null
): Promise<AgentMemoryContext> {
  const brand = await getWorkspaceBrandContext(workspaceId);

  return withTenantDb(workspaceId, async (tx) => {
    const project = projectId
      ? await tx.project.findFirst({
          where: { id: projectId, deletedAt: null },
          select: { id: true, title: true, platform: true },
        })
      : null;

    const recentResearch = await tx.researchFinding.findMany({
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: {
        id: true,
        topic: true,
        angle: true,
        trendScore: true,
        sourceType: true,
      },
    });

    const approvalGate = project
      ? await tx.approvalGate.findUnique({
          where: { workspaceId_projectId: { workspaceId, projectId: project.id } },
          select: { status: true },
        })
      : null;

    const approvedContent =
      project && approvalGate?.status === 'APPROVED'
        ? await tx.scriptVersion.findMany({
            where: { projectId: project.id },
            orderBy: { versionNumber: 'desc' },
            take: 3,
            select: {
              id: true,
              label: true,
              format: true,
              hook: true,
            },
          })
        : [];

    return {
      workspaceId,
      projectId: project?.id ?? null,
      projectTitle: project?.title ?? null,
      projectPlatform: project?.platform ?? null,
      brand: {
        brandName: brand.brandName,
        brandVoice: brand.brandVoice,
        guidelines: brand.guidelines,
        targetAudience: brand.targetAudience,
        preferredVocab: brand.preferredVocab,
        restrictedVocab: brand.restrictedVocab,
      },
      recentResearch,
      approvedContent,
      approvalStatus: approvalGate?.status ?? null,
    };
  });
}
