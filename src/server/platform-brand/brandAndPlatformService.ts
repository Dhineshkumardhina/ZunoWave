import { withTenantDb } from '../db/prisma.ts';
import { HttpError } from '../http/errors.ts';
import {
  PLATFORM_SPECIFICATIONS,
  type PlatformKey,
  validateAgainstPlatformSpec,
} from './platformSpecs.ts';

export interface BrandConsistencyReport {
  brandVersion: number;
  compliant: boolean;
  score: number;
  findings: Array<{
    area: string;
    status: 'PASS' | 'WARNING' | 'VIOLATION';
    evidence: string;
    recommendation: string;
  }>;
}

export async function createBrandProfileVersion(params: {
  workspaceId: string;
  userId: string;
  brandName: string;
  brandDescription?: string;
  targetAudience?: string;
  brandVoice?: string;
  toneGuidelines?: string;
  approvedTerminology?: string[];
  prohibitedTerminology?: string[];
  brandColors?: string[];
  typography?: Record<string, string>;
  logoAssetIds?: string[];
  visualStyle?: string;
  productInfo?: Record<string, unknown>;
  pronunciationGlossary?: Array<{ term: string; phonetic: string }>;
  languagePrefs?: string[];
  approvedCtas?: string[];
  contentRestrictions?: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const latest = await tx.brandProfileVersion.findFirst({
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const nextVersion = (latest?.version ?? 0) + 1;

    await tx.brandProfileVersion.updateMany({
      where: { isActive: true },
      data: { isActive: false },
    });

    return tx.brandProfileVersion.create({
      data: {
        workspaceId: params.workspaceId,
        version: nextVersion,
        brandName: params.brandName,
        brandDescription: params.brandDescription ?? '',
        targetAudience: params.targetAudience ?? '',
        brandVoice: params.brandVoice ?? '',
        toneGuidelines: params.toneGuidelines ?? '',
        approvedTerminology: (params.approvedTerminology ?? []) as object,
        prohibitedTerminology: (params.prohibitedTerminology ?? []) as object,
        brandColorsJson: (params.brandColors ?? []) as object,
        typographyJson: (params.typography ?? {}) as object,
        logoAssetIdsJson: (params.logoAssetIds ?? []) as object,
        visualStyle: params.visualStyle ?? '',
        productInfoJson: (params.productInfo ?? {}) as object,
        pronunciationGlossary: (params.pronunciationGlossary ?? []) as object,
        languagePrefsJson: (params.languagePrefs ?? []) as object,
        approvedCtasJson: (params.approvedCtas ?? []) as object,
        contentRestrictions: params.contentRestrictions ?? '',
        isActive: true,
        createdById: params.userId,
      },
    });
  });
}

export async function evaluateBrandConsistency(params: {
  workspaceId: string;
  scriptText: string;
  callToAction?: string;
  usedColors?: string[];
  hasLogoOverlay?: boolean;
}): Promise<BrandConsistencyReport> {
  const active = await withTenantDb(params.workspaceId, (tx) =>
    tx.brandProfileVersion.findFirst({ where: { isActive: true } })
  );
  if (!active) {
    return {
      brandVersion: 0,
      compliant: true,
      score: 100,
      findings: [
        {
          area: 'Brand Profile',
          status: 'WARNING',
          evidence: 'No versioned BrandProfileVersion configured yet.',
          recommendation: 'Create an active workspace brand profile.',
        },
      ],
    };
  }

  const findings: BrandConsistencyReport['findings'] = [];
  let score = 100;
  const lowerScript = params.scriptText.toLowerCase();

  const prohibited = (active.prohibitedTerminology as string[]) || [];
  const prohibitedHits = prohibited.filter((t) => lowerScript.includes(t.toLowerCase()));
  if (prohibitedHits.length > 0) {
    score -= 30;
    findings.push({
      area: 'Prohibited Terminology',
      status: 'VIOLATION',
      evidence: `Found prohibited term(s): ${prohibitedHits.join(', ')}`,
      recommendation: 'Remove prohibited terminology from script.',
    });
  } else {
    findings.push({
      area: 'Prohibited Terminology',
      status: 'PASS',
      evidence: '0 prohibited terms detected.',
      recommendation: 'None',
    });
  }

  const approved = (active.approvedTerminology as string[]) || [];
  if (approved.length > 0) {
    const usedCount = approved.filter((t) => lowerScript.includes(t.toLowerCase())).length;
    if (usedCount === 0) {
      score -= 10;
      findings.push({
        area: 'Approved Terminology',
        status: 'WARNING',
        evidence: 'None of the workspace approved brand terms appeared in script.',
        recommendation: `Incorporate approved terms where natural: ${approved.slice(0, 3).join(', ')}`,
      });
    } else {
      findings.push({
        area: 'Approved Terminology',
        status: 'PASS',
        evidence: `Used ${usedCount}/${approved.length} approved terms.`,
        recommendation: 'None',
      });
    }
  }

  const approvedCtas = (active.approvedCtasJson as string[]) || [];
  if (approvedCtas.length > 0 && params.callToAction) {
    const matchesCta = approvedCtas.some((c) =>
      params.callToAction!.toLowerCase().includes(c.toLowerCase())
    );
    if (!matchesCta) {
      score -= 10;
      findings.push({
        area: 'Calls to Action',
        status: 'WARNING',
        evidence: `CTA "${params.callToAction}" does not match approved CTAs.`,
        recommendation: `Use an approved CTA: ${approvedCtas[0]}`,
      });
    }
  }

  const logoIds = (active.logoAssetIdsJson as string[]) || [];
  if (logoIds.length > 0 && params.hasLogoOverlay === false) {
    score -= 10;
    findings.push({
      area: 'Logo Usage',
      status: 'WARNING',
      evidence: 'Workspace defines brand logo assets but visual has no logo overlay.',
      recommendation: 'Include workspace brand logo within platform safe zones.',
    });
  }

  return {
    brandVersion: active.version,
    compliant: !findings.some((f) => f.status === 'VIOLATION'),
    score: Math.max(0, score),
    findings,
  };
}

export async function createOptimizedPlatformVariant(params: {
  workspaceId: string;
  userId: string;
  projectId: string;
  sourceAssetId?: string | null;
  languageVariantId?: string | null;
  platform: PlatformKey;
  aspectRatio: string;
  durationSec: number;
  baseScript: string;
  baseTitle?: string;
}) {
  const spec = PLATFORM_SPECIFICATIONS[params.platform];
  if (!spec) {
    throw new HttpError(400, 'UNSUPPORTED_PLATFORM', `Platform ${params.platform} is not supported.`);
  }

  const brand = await withTenantDb(params.workspaceId, (tx) =>
    tx.brandProfileVersion.findFirst({ where: { isActive: true } })
  );
  const brandName = brand?.brandName || 'ZunoWave';
  const approvedCtas = (brand?.approvedCtasJson as string[]) || [];
  const defaultCta = approvedCtas[0] || `Learn more with ${brandName}`;

  const firstSentence = params.baseScript.split(/[.!?।]/)[0]?.trim() || params.baseScript.slice(0, 80);
  const rawTitle = params.baseTitle || `${brandName}: ${firstSentence}`.slice(0, 100);
  const title =
    spec.mandatory.titleMaxChars !== null
      ? rawTitle.slice(0, spec.mandatory.titleMaxChars)
      : rawTitle.slice(0, 120);
  const description = `${params.baseScript.slice(0, Math.min(600, spec.mandatory.descriptionMaxChars - 40))}\n\n${defaultCta}`.slice(
    0,
    spec.mandatory.descriptionMaxChars
  );

  const compliance = validateAgainstPlatformSpec({
    platform: params.platform,
    aspectRatio: params.aspectRatio,
    durationSec: params.durationSec,
    title,
    description,
  });

  const brandConsistency = await evaluateBrandConsistency({
    workspaceId: params.workspaceId,
    scriptText: params.baseScript,
    callToAction: defaultCta,
  });

  const hashtags = [
    `#${brandName.replace(/[^a-zA-Z0-9]/g, '')}`,
    '#ContentProduction',
    '#VideoWorkflow',
  ].slice(0, spec.optionalRecommendations.hashtagLimit);

  return withTenantDb(params.workspaceId, (tx) =>
    tx.platformVariant.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: params.projectId,
        sourceAssetId: params.sourceAssetId ?? null,
        languageVariantId: params.languageVariantId ?? null,
        createdById: params.userId,
        platform: params.platform,
        platformSpecVersion: spec.specVersion,
        aspectRatio: params.aspectRatio,
        durationSec: params.durationSec,
        localizedScript: params.baseScript,
        title,
        description,
        captionsText: spec.optionalRecommendations.captionGuidance,
        hashtagsJson: hashtags as object,
        keywordsJson: [brandName, params.platform.toLowerCase(), 'video'] as object,
        openingHook: firstSentence.slice(0, 280),
        callToAction: defaultCta,
        thumbnailConcept: `High-contrast ${params.aspectRatio} frame with 3-word hook overlay inside ${spec.optionalRecommendations.safeZoneGuidance}`,
        accessibilityText: `Video for ${brandName} (${params.platform}, ${params.aspectRatio}, ${params.durationSec}s) with captions.`,
        complianceReportJson: {
          platformCompliance: compliance,
          brandConsistency,
          advisoryNotice:
            'Optimization suggestions are creative/technical guidance only and do not guarantee reach, ranking, or virality.',
        } as object,
      },
    })
  );
}
