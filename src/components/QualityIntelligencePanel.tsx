import React, { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { audioIntelligenceApi, type MediaAssetSummary } from '../services/audioIntelligenceApi';
import {
  type BrandProfileVersionItem,
  type ContentEvaluationItem,
  type MediaQualityAssessmentItem,
  type PlatformSpecItem,
  type PlatformVariantItem,
  qualityIntelligenceApi,
} from '../services/qualityIntelligenceApi';
import { Button, StatusBadge, Tabs } from './ui';

type QiTab = 'dashboard' | 'content' | 'brand' | 'platform';

export const QualityIntelligencePanel: React.FC<{ projectId: string | null }> = ({
  projectId,
}) => {
  const { activeWorkspaceUuid, setRoute, pushToast } = useApp();
  const [tab, setTab] = useState<QiTab>('dashboard');

  // Media QA state
  const [assets, setAssets] = useState<MediaAssetSummary[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [assessment, setAssessment] = useState<MediaQualityAssessmentItem | null>(null);
  const [history, setHistory] = useState<MediaQualityAssessmentItem[]>([]);
  const [runningMediaQa, setRunningMediaQa] = useState(false);

  // Content & Optimization state
  const [scriptInput, setScriptInput] = useState(
    'In 2025, 78% of teams automated video production. ZunoWave studio keeps you in creative control. Start your ZunoWave studio today.'
  );
  const [contentEval, setContentEval] = useState<ContentEvaluationItem | null>(null);
  const [runningContentQa, setRunningContentQa] = useState(false);

  // Brand Intelligence state
  const [brandProfiles, setBrandProfiles] = useState<BrandProfileVersionItem[]>([]);
  const [brandName, setBrandName] = useState('ZunoWave');
  const [brandVoice, setBrandVoice] = useState('Clear, authoritative, creator-friendly');
  const [toneGuidelines, setToneGuidelines] = useState('Never exaggerate metrics; cite sources.');
  const [approvedTerms, setApprovedTerms] = useState('studio, workflow');
  const [prohibitedTerms, setProhibitedTerms] = useState('cheap, hack');
  const [approvedCtas, setApprovedCtas] = useState('Start your ZunoWave studio today');

  // Platform Optimization state
  const [platforms, setPlatforms] = useState<PlatformSpecItem[]>([]);
  const [targetPlatform, setTargetPlatform] = useState('YOUTUBE');
  const [platformRatio, setPlatformRatio] = useState('16:9');
  const [platformDuration, setPlatformDuration] = useState(60);
  const [platformVariants, setPlatformVariants] = useState<PlatformVariantItem[]>([]);

  const loadWorkspaceQualityData = useCallback(async () => {
    if (!activeWorkspaceUuid) return;
    try {
      const [mediaRes, bpRes, platRes] = await Promise.all([
        audioIntelligenceApi.listMediaAssets(activeWorkspaceUuid),
        qualityIntelligenceApi.listBrandProfiles(activeWorkspaceUuid),
        qualityIntelligenceApi.listPlatforms(activeWorkspaceUuid),
      ]);
      setAssets(mediaRes.assets);
      if (mediaRes.assets[0] && !selectedAssetId) setSelectedAssetId(mediaRes.assets[0].id);
      setBrandProfiles(bpRes.versions);
      setPlatforms(platRes.platforms);
      if (projectId) {
        const varRes = await qualityIntelligenceApi.listProjectPlatformVariants(
          activeWorkspaceUuid,
          projectId
        );
        setPlatformVariants(varRes.variants);
      }
    } catch {
      // Non-blocking initial load
    }
  }, [activeWorkspaceUuid, projectId, selectedAssetId]);

  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      if (!cancelled) void loadWorkspaceQualityData();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [loadWorkspaceQualityData]);

  if (!activeWorkspaceUuid) {
    return null;
  }

  const handleRunMediaQa = async () => {
    if (!selectedAssetId) {
      pushToast('Select a workspace media asset first.', 'error');
      return;
    }
    setRunningMediaQa(true);
    try {
      const res = await qualityIntelligenceApi.runMediaAssessment(
        activeWorkspaceUuid,
        selectedAssetId
      );
      setAssessment(res.assessment);
      const hist = await qualityIntelligenceApi.getAssetQualityHistory(
        activeWorkspaceUuid,
        selectedAssetId
      );
      setHistory(hist.history);
      pushToast(`Media Quality Assessment: ${res.assessment.gateStatus}`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Media QA failed.', 'error');
    } finally {
      setRunningMediaQa(false);
    }
  };

  const handleRunContentEval = async () => {
    setRunningContentQa(true);
    try {
      const res = await qualityIntelligenceApi.evaluateContent(activeWorkspaceUuid, {
        projectId,
        scriptText: scriptInput,
        hasCaptions: true,
      });
      setContentEval(res.evaluation);
      pushToast(`Content evaluated (${res.evaluation.evaluationMode})`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Content evaluation failed.', 'error');
    } finally {
      setRunningContentQa(false);
    }
  };

  return (
    <section className="rounded-xl bg-light-surface-container-lowest border border-light-outline-variant p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-headline text-[18px] text-light-on-surface">
            Quality Intelligence & Optimization Dashboard
          </h2>
          <p className="text-[12.5px] text-light-on-surface-variant">
            Deterministic media QA, claim verification, versioned brand consistency, and platform optimization.
          </p>
        </div>
        <Tabs<QiTab>
          value={tab}
          onChange={setTab}
          options={[
            { id: 'dashboard', label: 'Media QA & Issues' },
            { id: 'content', label: 'Content & Claims' },
            { id: 'brand', label: 'Brand Intelligence' },
            { id: 'platform', label: 'Platform Variants' },
          ]}
        />
      </div>

      {/* TAB 1: MEDIA QA & ISSUES */}
      {tab === 'dashboard' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={selectedAssetId}
              onChange={(e) => setSelectedAssetId(e.target.value)}
              aria-label="Select media asset for quality check"
              className="px-3 py-1.5 rounded-lg border border-light-outline-variant text-[12.5px] bg-light-surface min-w-[240px]"
            >
              <option value="">Select Workspace Asset...</option>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.originalName} ({a.mediaType})
                </option>
              ))}
            </select>
            <Button
              icon="fact_check"
              disabled={runningMediaQa || !selectedAssetId}
              onClick={handleRunMediaQa}
            >
              {runningMediaQa ? 'Assessing...' : 'Run Media Quality Check'}
            </Button>
            {assessment && (
              <div className="flex items-center gap-2 ml-auto">
                <span className="text-[13px] font-semibold">
                  Score: {assessment.overallScore ?? 'N/A'}/100
                </span>
                <StatusBadge
                  label={assessment.gateStatus}
                  tone={
                    assessment.gateStatus === 'PASSED'
                      ? 'success'
                      : assessment.gateStatus === 'BLOCKED'
                        ? 'error'
                        : 'warning'
                  }
                />
              </div>
            )}
          </div>

          {assessment ? (
            <div className="space-y-3">
              <div className="text-[12px] text-light-on-surface-variant">
                Detected Issues ({assessment.issues.length}) • Assessment History Versions:{' '}
                {history.length}
              </div>
              {assessment.issues.length === 0 ? (
                <p className="text-[12.5px] text-on-success-container bg-success-container/40 p-3 rounded-lg">
                  All deterministic video & audio checks passed with zero blocking issues.
                </p>
              ) : (
                <div className="space-y-2">
                  {assessment.issues.map((iss) => (
                    <div
                      key={iss.id}
                      className="p-3 rounded-lg border border-light-outline-variant flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[12px]"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <StatusBadge
                            label={iss.severity}
                            tone={iss.severity === 'CRITICAL' ? 'error' : 'warning'}
                          />
                          <span className="font-semibold text-light-on-surface">
                            {iss.dimension} • {iss.checkCode}
                          </span>
                          <StatusBadge label={iss.status} tone="neutral" />
                        </div>
                        <p className="text-light-on-surface-variant">
                          Measured: <strong>{iss.measuredValue}</strong> (Expected:{' '}
                          {iss.expectedThreshold}) — {iss.evidence}
                        </p>
                        <p className="text-brand-primary">{iss.suggestedCorrection}</p>
                      </div>
                      <div className="flex flex-wrap gap-1.5 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setRoute(iss.dimension === 'AUDIO' ? 'audio' : 'video')
                          }
                        >
                          Fix in Studio
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await qualityIntelligenceApi.resolveQualityIssue(
                              activeWorkspaceUuid,
                              iss.id,
                              'FIXED'
                            );
                            await handleRunMediaQa();
                          }}
                        >
                          Mark Fixed
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-[12.5px] text-light-on-surface-variant">
              Select a workspace video or audio asset and click Run Media Quality Check to inspect deterministic FFmpeg & Python metrics.
            </p>
          )}
        </div>
      )}

      {/* TAB 2: CONTENT & CLAIMS */}
      {tab === 'content' && (
        <div className="space-y-4">
          <textarea
            rows={4}
            value={scriptInput}
            onChange={(e) => setScriptInput(e.target.value)}
            aria-label="Script text for content quality evaluation"
            className="w-full rounded-lg border border-light-outline-variant p-3 text-[12.5px] bg-light-surface"
          />
          <div className="flex items-center justify-between">
            <Button icon="analytics" disabled={runningContentQa} onClick={handleRunContentEval}>
              {runningContentQa ? 'Evaluating...' : 'Run Content & Claim Evaluation'}
            </Button>
            {contentEval && (
              <div className="flex items-center gap-2">
                <StatusBadge label={`Mode: ${contentEval.evaluationMode}`} tone="info" />
                <StatusBadge
                  label={`Claims: ${contentEval.externalVerifyStatus}`}
                  tone={contentEval.externalVerifyStatus === 'BLOCKED' ? 'warning' : 'neutral'}
                />
                <StatusBadge label={contentEval.approvalStatus} tone="neutral" />
              </div>
            )}
          </div>

          {contentEval && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11.5px]">
                {contentEval.editorialDimensionsJson.slice(0, 10).map((d) => (
                  <div
                    key={d.dimension}
                    className="p-2 rounded border border-light-outline-variant bg-light-surface"
                  >
                    <div className="font-semibold capitalize">
                      {d.dimension.replace(/_/g, ' ')}
                    </div>
                    <div className="text-light-on-surface-variant">
                      {d.evaluatorType === 'NOT_EVALUATED'
                        ? 'NOT_EVALUATED'
                        : `${d.score}/100 (${d.evaluatorType})`}
                    </div>
                  </div>
                ))}
              </div>

              {contentEval.recommendations.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[13px] font-semibold">
                    Optimization Recommendations (Approval Required)
                  </h3>
                  {contentEval.recommendations.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3 rounded-lg border border-light-outline-variant text-[12px] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-semibold">{rec.category}</div>
                        <div className="text-light-on-surface-variant">
                          Original: {rec.originalText} → Proposed: <strong>{rec.suggestedText}</strong>
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={rec.status === 'APPLIED'}
                        onClick={async () => {
                          await qualityIntelligenceApi.applyRecommendation(
                            activeWorkspaceUuid,
                            rec.id,
                            true
                          );
                          pushToast('Recommendation applied with human approval', 'success');
                          await handleRunContentEval();
                        }}
                      >
                        {rec.status === 'APPLIED' ? 'Applied' : 'Approve & Apply'}
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <Button
                  size="sm"
                  onClick={async () => {
                    await qualityIntelligenceApi.approveContentEvaluation(
                      activeWorkspaceUuid,
                      contentEval.id
                    );
                    pushToast('Content evaluation approved', 'success');
                    await handleRunContentEval();
                  }}
                >
                  Approve Content Evaluation
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: BRAND INTELLIGENCE */}
      {tab === 'brand' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
            <label className="space-y-1">
              <span>Brand Name</span>
              <input
                type="text"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                className="w-full px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface"
              />
            </label>
            <label className="space-y-1">
              <span>Brand Voice</span>
              <input
                type="text"
                value={brandVoice}
                onChange={(e) => setBrandVoice(e.target.value)}
                className="w-full px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface"
              />
            </label>
            <label className="space-y-1">
              <span>Approved Terminology (comma-separated)</span>
              <input
                type="text"
                value={approvedTerms}
                onChange={(e) => setApprovedTerms(e.target.value)}
                className="w-full px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface"
              />
            </label>
            <label className="space-y-1">
              <span>Prohibited Terminology (comma-separated)</span>
              <input
                type="text"
                value={prohibitedTerms}
                onChange={(e) => setProhibitedTerms(e.target.value)}
                className="w-full px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface"
              />
            </label>
            <label className="space-y-1">
              <span>Tone Guidelines</span>
              <input
                type="text"
                value={toneGuidelines}
                onChange={(e) => setToneGuidelines(e.target.value)}
                className="w-full px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface"
              />
            </label>
            <label className="space-y-1">
              <span>Approved CTA</span>
              <input
                type="text"
                value={approvedCtas}
                onChange={(e) => setApprovedCtas(e.target.value)}
                className="w-full px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface"
              />
            </label>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[12px] text-light-on-surface-variant">
              Saved Versions: {brandProfiles.length}
            </span>
            <Button
              icon="verified"
              onClick={async () => {
                await qualityIntelligenceApi.createBrandProfile(activeWorkspaceUuid, {
                  brandName,
                  brandVoice,
                  toneGuidelines,
                  approvedTerminology: approvedTerms.split(',').map((s) => s.trim()).filter(Boolean),
                  prohibitedTerminology: prohibitedTerms.split(',').map((s) => s.trim()).filter(Boolean),
                  approvedCtas: [approvedCtas],
                });
                pushToast('Saved new Brand Profile version', 'success');
                await loadWorkspaceQualityData();
              }}
            >
              Save Brand Profile Version
            </Button>
          </div>
        </div>
      )}

      {/* TAB 4: PLATFORM VARIANTS */}
      {tab === 'platform' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-[12px]">
            <label className="space-y-1">
              <span>Target Platform</span>
              <select
                value={targetPlatform}
                onChange={(e) => setTargetPlatform(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface"
              >
                {platforms.map((p) => (
                  <option key={p.platform} value={p.platform}>
                    {p.platform} (Verified {p.lastVerifiedAt})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span>Aspect Ratio</span>
              <select
                value={platformRatio}
                onChange={(e) => setPlatformRatio(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface"
              >
                <option value="16:9">16:9 Landscape</option>
                <option value="9:16">9:16 Vertical</option>
                <option value="4:5">4:5 Portrait</option>
                <option value="1:1">1:1 Square</option>
              </select>
            </label>
            <label className="space-y-1">
              <span>Duration (sec)</span>
              <input
                type="number"
                min={1}
                value={platformDuration}
                onChange={(e) => setPlatformDuration(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface"
              />
            </label>
            <div className="flex items-end">
              <Button
                className="w-full"
                icon="add_circle"
                disabled={!projectId}
                onClick={async () => {
                  if (!projectId) return;
                  await qualityIntelligenceApi.createPlatformVariant(activeWorkspaceUuid, {
                    projectId,
                    platform: targetPlatform,
                    aspectRatio: platformRatio,
                    durationSec: platformDuration,
                    baseScript: scriptInput,
                  });
                  pushToast(`Created ${targetPlatform} variant`, 'success');
                  await loadWorkspaceQualityData();
                }}
              >
                Create Variant
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            {platformVariants.map((v) => (
              <div
                key={v.id}
                className="p-3 rounded-lg border border-light-outline-variant text-[12px] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div>
                  <div className="font-semibold">
                    {v.platform} ({v.aspectRatio}, {v.durationSec}s) — {v.title}
                  </div>
                  <div className="text-light-on-surface-variant">
                    Spec Compliant:{' '}
                    {v.complianceReportJson.platformCompliance?.mandatoryCompliant ? 'Yes' : 'No'}{' '}
                    • Brand Score: {v.complianceReportJson.brandConsistency?.score ?? 100}/100
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge
                    label={v.approvalStatus}
                    tone={v.approvalStatus === 'APPROVED' ? 'success' : 'neutral'}
                  />
                  {v.approvalStatus !== 'APPROVED' && (
                    <Button
                      size="sm"
                      onClick={async () => {
                        await qualityIntelligenceApi.approvePlatformVariant(
                          activeWorkspaceUuid,
                          v.id
                        );
                        pushToast(`Approved ${v.platform} variant`, 'success');
                        await loadWorkspaceQualityData();
                      }}
                    >
                      Approve Variant
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
