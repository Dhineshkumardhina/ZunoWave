import { getJson, patchJson, postJson } from './apiClient';

export interface QualityIssueItem {
  id: string;
  assetId: string;
  dimension: 'VIDEO' | 'AUDIO' | 'SUBTITLE' | 'MULTILINGUAL';
  checkCode: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  measuredValue: string;
  expectedThreshold: string;
  timestampRange: string | null;
  evidence: string;
  suggestedCorrection: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'FIXED' | 'WAIVED';
}

export interface MediaQualityAssessmentItem {
  id: string;
  mediaAssetId: string;
  status: string;
  progressPct: number;
  overallScore: number | null;
  gateStatus: 'PENDING' | 'PASSED' | 'BLOCKED' | 'WARNING';
  measurementsJson: Record<string, unknown>;
  issues: QualityIssueItem[];
  createdAt: string;
}

export interface ContentEvaluationItem {
  id: string;
  evaluationMode: string;
  externalVerifyStatus: string;
  editorialDimensionsJson: Array<{
    dimension: string;
    score: number;
    evaluatorType: string;
    finding: string;
  }>;
  safetyFlagsJson: Array<{
    category: string;
    severity: string;
    evidence: string;
  }>;
  heuristicEngagementScore: number;
  legalCertProvided: boolean;
  approvalStatus: string;
  claims: Array<{
    id: string;
    originalClaim: string;
    locationRef: string;
    status: string;
    evidence: string | null;
    sourceUrl: string | null;
  }>;
  recommendations: Array<{
    id: string;
    category: string;
    targetRef: string;
    originalText: string;
    suggestedText: string;
    rationale: string;
    status: string;
  }>;
}

export interface BrandProfileVersionItem {
  id: string;
  version: number;
  brandName: string;
  brandVoice: string;
  toneGuidelines: string;
  approvedTerminology: string[];
  prohibitedTerminology: string[];
  approvedCtasJson: string[];
  isActive: boolean;
}

export interface PlatformSpecItem {
  platform: string;
  specVersion: string;
  lastVerifiedAt: string;
  sourceDocUrl: string;
  mandatory: {
    aspectRatios: string[];
    maxDurationSec: number;
  };
}

export interface PlatformVariantItem {
  id: string;
  platform: string;
  aspectRatio: string;
  durationSec: number;
  title: string;
  description: string;
  openingHook: string;
  callToAction: string;
  approvalStatus: string;
  complianceReportJson: {
    platformCompliance?: { mandatoryCompliant: boolean; mandatoryFailures: string[] };
    brandConsistency?: { compliant: boolean; score: number };
  };
}

export const qualityIntelligenceApi = {
  runMediaAssessment(workspaceId: string, mediaAssetId: string) {
    return postJson<
      { mediaAssetId: string; executeImmediately: boolean },
      { assessment: MediaQualityAssessmentItem }
    >(`/api/v1/workspaces/${workspaceId}/quality/assessments`, {
      mediaAssetId,
      executeImmediately: true,
    });
  },

  getAssetQualityHistory(workspaceId: string, assetId: string) {
    return getJson<{ history: MediaQualityAssessmentItem[] }>(
      `/api/v1/workspaces/${workspaceId}/quality/assets/${assetId}/history`
    );
  },

  resolveQualityIssue(
    workspaceId: string,
    issueId: string,
    status: 'ACKNOWLEDGED' | 'FIXED' | 'WAIVED'
  ) {
    return patchJson<{ status: typeof status }, { issue: QualityIssueItem }>(
      `/api/v1/workspaces/${workspaceId}/quality/issues/${issueId}`,
      { status }
    );
  },

  remediateAudio(workspaceId: string, assetId: string) {
    return postJson<{ action: 'NORMALIZE_AUDIO'; assetId: string }, { asset: { id: string } }>(
      `/api/v1/workspaces/${workspaceId}/quality/remediate`,
      { action: 'NORMALIZE_AUDIO', assetId }
    );
  },

  evaluateContent(
    workspaceId: string,
    payload: { projectId?: string | null; scriptText: string; hasCaptions?: boolean }
  ) {
    return postJson<typeof payload, { evaluation: ContentEvaluationItem }>(
      `/api/v1/workspaces/${workspaceId}/content-quality/evaluate`,
      payload
    );
  },

  approveContentEvaluation(workspaceId: string, evaluationId: string) {
    return postJson<Record<string, never>, { evaluation: ContentEvaluationItem }>(
      `/api/v1/workspaces/${workspaceId}/content-quality/evaluations/${evaluationId}/approve`,
      {}
    );
  },

  applyRecommendation(workspaceId: string, recId: string, humanApproved: boolean) {
    return postJson<{ humanApproved: boolean }, { recommendation: { id: string; status: string } }>(
      `/api/v1/workspaces/${workspaceId}/content-quality/recommendations/${recId}/apply`,
      { humanApproved }
    );
  },

  listBrandProfiles(workspaceId: string) {
    return getJson<{ versions: BrandProfileVersionItem[] }>(
      `/api/v1/workspaces/${workspaceId}/platform-brand/brand-profiles`
    );
  },

  createBrandProfile(
    workspaceId: string,
    payload: {
      brandName: string;
      brandVoice: string;
      toneGuidelines: string;
      approvedTerminology: string[];
      prohibitedTerminology: string[];
      approvedCtas: string[];
    }
  ) {
    return postJson<typeof payload, { profile: BrandProfileVersionItem }>(
      `/api/v1/workspaces/${workspaceId}/platform-brand/brand-profiles`,
      payload
    );
  },

  listPlatforms(workspaceId: string) {
    return getJson<{ platforms: PlatformSpecItem[] }>(
      `/api/v1/workspaces/${workspaceId}/platform-brand/platforms`
    );
  },

  listProjectPlatformVariants(workspaceId: string, projectId: string) {
    return getJson<{ variants: PlatformVariantItem[] }>(
      `/api/v1/workspaces/${workspaceId}/platform-brand/projects/${projectId}/variants`
    );
  },

  createPlatformVariant(
    workspaceId: string,
    payload: {
      projectId: string;
      platform: string;
      aspectRatio: string;
      durationSec: number;
      baseScript: string;
    }
  ) {
    return postJson<typeof payload, { variant: PlatformVariantItem }>(
      `/api/v1/workspaces/${workspaceId}/platform-brand/variants`,
      payload
    );
  },

  approvePlatformVariant(workspaceId: string, variantId: string) {
    return postJson<Record<string, never>, { variant: PlatformVariantItem }>(
      `/api/v1/workspaces/${workspaceId}/platform-brand/variants/${variantId}/approve`,
      {}
    );
  },
};
