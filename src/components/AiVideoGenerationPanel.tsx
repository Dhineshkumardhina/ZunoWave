import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { domainApiService } from '../services/domainApiService';
import { CreditCostPreview } from './billing/CreditCostPreview';
import { Button, Modal, ProgressBar, StatusBadge } from './ui';

type GenMode = 'TEXT_TO_VIDEO' | 'IMAGE_TO_VIDEO' | 'SCRIPT_TO_VIDEO';

interface AiVideoGenerationPanelProps {
  workspaceId: string | null;
  projectId: string | null;
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
  onPreviewVideoUrl: (url: string) => void;
  onPlaceGeneratedAsset: (assetId: string, label: string, durationSec: number) => void;
  onNotify: (msg: string, tone: 'success' | 'info' | 'error' | 'warning') => void;
}

export const AiVideoGenerationPanel: React.FC<AiVideoGenerationPanelProps> = ({
  workspaceId,
  projectId,
  aspectRatio,
  onPreviewVideoUrl,
  onPlaceGeneratedAsset,
  onNotify,
}) => {
  const [mode, setMode] = useState<GenMode>('SCRIPT_TO_VIDEO');
  const [prompt, setPrompt] = useState('');
  const [providerKey, setProviderKey] = useState<'runway' | 'vertex_veo' | 'mock'>('runway');
  const [modelKey, setModelKey] = useState('gen4_turbo');
  const [resolution, setResolution] = useState<'480p' | '720p' | '1080p'>('720p');
  const [durationSec, setDurationSec] = useState(5);
  const [sourceAssetId, setSourceAssetId] = useState('');
  const [editedPrompts, setEditedPrompts] = useState<Record<string, string>>({});

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmPaidOpen, setConfirmPaidOpen] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  const [models, setModels] = useState<
    Array<{
      providerKey: 'runway' | 'vertex_veo' | 'mock';
      modelKey: string;
      displayName: string;
      costPerSecUsd: number;
    }>
  >([]);
  const [liveCreds, setLiveCreds] = useState({
    runwayConfigured: false,
    vertexVeoConfigured: false,
  });
  const [imageAssets, setImageAssets] = useState<Array<{ id: string; originalName: string }>>([]);
  const [runs, setRuns] = useState<
    Array<{
      id: string;
      objective: string;
      status: string;
      currentStep: number;
      progressPct: number;
      estimatedCostUsd: number;
      actualCostUsd: number;
      costAuthorized: boolean;
      finalAssetId: string | null;
      failureReason: string | null;
    }>
  >([]);
  const [scenes, setScenes] = useState<
    Array<{
      id: string;
      sceneNumber: number;
      durationSec: number;
      narrativePurpose: string;
      generationPrompt: string;
      generationStatus: string;
      reviewStatus: string;
      activeMediaAssetId: string | null;
      attemptCount: number;
    }>
  >([]);

  const refreshAll = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const [mRes, rRes, aRes] = await Promise.all([
        domainApiService.listVideoGenModels(workspaceId),
        domainApiService.listProductionRuns(workspaceId),
        domainApiService.listMediaAssets(workspaceId),
      ]);
      setModels(mRes.models);
      setLiveCreds(mRes.liveCredentials);
      setRuns(rRes.runs);
      setImageAssets(
        aRes.assets.filter((a) => ['PNG', 'JPG', 'JPEG', 'WEBP'].includes(a.mediaType))
      );
      if (projectId) {
        const sRes = await domainApiService.listProjectVideoScenes(workspaceId, projectId);
        setScenes(sRes.scenes);
      } else {
        setScenes([]);
      }
    } catch {
      // Keep error state non-blocking on initial poll
    }
  }, [projectId, workspaceId]);

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    void (async () => {
      try {
        const [mRes, rRes, aRes] = await Promise.all([
          domainApiService.listVideoGenModels(workspaceId),
          domainApiService.listProductionRuns(workspaceId),
          domainApiService.listMediaAssets(workspaceId),
        ]);
        if (!active) return;
        setModels(mRes.models);
        setLiveCreds(mRes.liveCredentials);
        setRuns(rRes.runs);
        setImageAssets(
          aRes.assets.filter((a) => ['PNG', 'JPG', 'JPEG', 'WEBP'].includes(a.mediaType))
        );
        if (projectId) {
          const sRes = await domainApiService.listProjectVideoScenes(workspaceId, projectId);
          if (active) setScenes(sRes.scenes);
        }
      } catch {
        // Resilient offline
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, workspaceId]);

  const latestRun = runs[0] ?? null;
  const selectedModel = models.find((m) => m.modelKey === modelKey) ?? models[0];
  const estimatedSingleCost = useMemo(() => {
    const rate = selectedModel?.costPerSecUsd ?? 0.05;
    const mult = resolution === '1080p' ? 1.5 : 1.0;
    return Number((rate * durationSec * mult).toFixed(2));
  }, [durationSec, resolution, selectedModel?.costPerSecUsd]);

  const sceneStats = useMemo(() => {
    const total = scenes.length;
    const completed = scenes.filter((s) => s.generationStatus === 'GENERATED').length;
    const failed = scenes.filter((s) => s.generationStatus === 'FAILED').length;
    const pending = Math.max(0, total - completed - failed);
    return { total, completed, failed, pending };
  }, [scenes]);

  const handleStartWorkflowOrDirect = async () => {
    if (!workspaceId) {
      onNotify('Sign in to a workspace to use AI Video Generation', 'info');
      return;
    }
    setErrorMsg(null);
    setLoading(true);
    try {
      if (mode === 'SCRIPT_TO_VIDEO') {
        if (!projectId) {
          throw new Error('Select or create a project first to run Script-to-Video.');
        }
        const res = await domainApiService.startProductionRun(workspaceId, {
          projectId,
          objective: prompt.trim() || 'Produce a studio-grade product launch video',
          aspectRatio,
          resolution,
          providerKey,
          modelKey,
          allowFallback: true,
        });
        await refreshAll();
        onNotify(
          `Production plan & cost estimate ready ($${res.run.estimatedCostUsd.toFixed(2)})`,
          'success'
        );
      } else {
        const res = await domainApiService.submitVideoGenJob(workspaceId, {
          providerKey,
          modelKey,
          mode,
          prompt: prompt.trim(),
          aspectRatio,
          resolution: resolution === '480p' ? '720p' : resolution,
          durationSec,
          sourceAssetId: mode === 'IMAGE_TO_VIDEO' ? sourceAssetId || null : null,
          projectId,
          allowMockFallback: false,
        });
        await refreshAll();
        onNotify(`Submitted ${mode} job (${res.job.status})`, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Generation request failed.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleAuthorizePaidRun = async () => {
    if (!workspaceId || !latestRun) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      await domainApiService.authorizeProductionRun(workspaceId, latestRun.id, {
        approvePlan: true,
        authorizeCost: true,
        allowMockFallback: !liveCreds.runwayConfigured && !liveCreds.vertexVeoConfigured,
      });
      setConfirmPaidOpen(false);
      await refreshAll();
      onNotify('Scenes generated and ready for human review', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authorization/generation failed.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleAssembleFinal = async () => {
    if (!workspaceId || !latestRun) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await domainApiService.assembleProductionRun(workspaceId, latestRun.id);
      if (res.run.finalAssetId) {
        const dl = await domainApiService.getMediaDownloadUrl(workspaceId, res.run.finalAssetId);
        onPreviewVideoUrl(dl.downloadUrl);
      }
      await refreshAll();
      onNotify('Final video rendered & ready for human approval', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Final assembly failed.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleCancelRun = async () => {
    if (!workspaceId || !latestRun) return;
    setLoading(true);
    try {
      await domainApiService.cancelProductionRun(workspaceId, latestRun.id);
      setConfirmCancelOpen(false);
      await refreshAll();
      onNotify('Production workflow cancelled', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cancel failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section
      aria-label="AI Video Generation & Production Dashboard"
      className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-headline text-[18px] text-light-on-surface">
            AI Video Generation &amp; Automated Production
          </h2>
          <p className="text-[12.5px] text-light-on-surface-variant">
            Script-to-video orchestration, scene-level review, cost authorization, and FFmpeg assembly.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            label={
              liveCreds.runwayConfigured || liveCreds.vertexVeoConfigured
                ? 'Live Provider Connected'
                : 'Live Provider Unconfigured (Credentials Required)'
            }
            tone={liveCreds.runwayConfigured || liveCreds.vertexVeoConfigured ? 'success' : 'warning'}
            dot
          />
        </div>
      </div>

      {!workspaceId ? (
        <div className="p-4 rounded-xl bg-light-surface-container-low text-[13px] text-light-on-surface-variant">
          Sign in to a workspace to access AI Video Generation, cost estimation, and scene persistence.
        </div>
      ) : (
        <>
          {/* Production Dashboard Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2.5">
            {[
              { label: 'Status', value: latestRun?.status ?? 'IDLE' },
              { label: 'Total Scenes', value: String(sceneStats.total) },
              { label: 'Completed', value: String(sceneStats.completed) },
              { label: 'Failed', value: String(sceneStats.failed) },
              { label: 'Pending', value: String(sceneStats.pending) },
              {
                label: 'Est. Cost',
                value: `$${(latestRun?.estimatedCostUsd ?? estimatedSingleCost).toFixed(2)}`,
              },
              { label: 'Actual Cost', value: `$${(latestRun?.actualCostUsd ?? 0).toFixed(2)}` },
              { label: 'Progress', value: `${latestRun?.progressPct ?? 0}%` },
            ].map((m) => (
              <div
                key={m.label}
                className="p-2.5 rounded-xl bg-light-surface-container-low border border-light-surface-variant"
              >
                <div className="text-[10.5px] font-semibold uppercase text-light-outline">
                  {m.label}
                </div>
                <div className="mt-0.5 font-mono text-[13px] font-bold text-light-on-surface truncate">
                  {m.value}
                </div>
              </div>
            ))}
          </div>

          {latestRun && <ProgressBar value={latestRun.progressPct} heightClass="h-1.5" />}

          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-error-container text-on-error-container text-[12.5px]"
            >
              {errorMsg}
            </div>
          )}

          {/* Generation Form */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
            <div className="lg:col-span-3 space-y-1">
              <label htmlFor="ai-gen-mode" className="block text-[11.5px] font-semibold">
                Generation Mode
              </label>
              <select
                id="ai-gen-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as GenMode)}
                className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant text-[12.5px]"
              >
                <option value="SCRIPT_TO_VIDEO">Script-to-Video (18-Step)</option>
                <option value="TEXT_TO_VIDEO">Text-to-Video</option>
                <option value="IMAGE_TO_VIDEO">Image-to-Video</option>
              </select>
            </div>

            <div className="lg:col-span-3 space-y-1">
              <label htmlFor="ai-gen-provider" className="block text-[11.5px] font-semibold">
                Provider &amp; Model
              </label>
              <select
                id="ai-gen-provider"
                value={`${providerKey}:${modelKey}`}
                onChange={(e) => {
                  const [pk, mk] = e.target.value.split(':');
                  setProviderKey(pk as 'runway' | 'vertex_veo' | 'mock');
                  setModelKey(mk);
                }}
                className="w-full px-2.5 py-2 rounded-lg border border-light-outline-variant text-[12.5px]"
              >
                {models.map((m) => (
                  <option key={m.modelKey} value={`${m.providerKey}:${m.modelKey}`}>
                    {m.displayName} (${m.costPerSecUsd}/s)
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-2 space-y-1">
              <label htmlFor="ai-gen-res" className="block text-[11.5px] font-semibold">
                Resolution &amp; Dur
              </label>
              <div className="flex gap-1.5">
                <select
                  id="ai-gen-res"
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value as '480p' | '720p' | '1080p')}
                  className="w-full px-2 py-2 rounded-lg border border-light-outline-variant text-[12.5px]"
                >
                  <option value="480p">480p</option>
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                </select>
                <input
                  type="number"
                  min={2}
                  max={10}
                  value={durationSec}
                  onChange={(e) => setDurationSec(Number(e.target.value))}
                  aria-label="Duration seconds"
                  className="w-16 px-2 py-2 rounded-lg border border-light-outline-variant text-[12.5px]"
                />
              </div>
            </div>

            <div className="lg:col-span-4 space-y-1">
              <label htmlFor="ai-gen-prompt" className="block text-[11.5px] font-semibold">
                {mode === 'SCRIPT_TO_VIDEO' ? 'Production Objective' : 'Visual Prompt'}
              </label>
              <div className="flex gap-2">
                <input
                  id="ai-gen-prompt"
                  type="text"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={
                    mode === 'SCRIPT_TO_VIDEO'
                      ? 'Launch film for ZunoWave Studio…'
                      : 'Cinematic studio orbit shot…'
                  }
                  className="flex-1 px-3 py-2 rounded-lg border border-light-outline-variant text-[12.5px]"
                />
                <Button disabled={loading} onClick={handleStartWorkflowOrDirect}>
                  {loading ? 'Working…' : mode === 'SCRIPT_TO_VIDEO' ? 'Plan Production' : 'Generate'}
                </Button>
              </div>
              <CreditCostPreview
                workspaceId={workspaceId}
                operationLabel={mode === 'SCRIPT_TO_VIDEO' ? 'AI Production Plan & Video Gen' : 'AI Video Clip Generation'}
                estimatedCredits={mode === 'SCRIPT_TO_VIDEO' ? 250 : 200}
                providerName={providerKey}
              />
            </div>
          </div>

          {mode === 'IMAGE_TO_VIDEO' && (
            <div className="flex items-center gap-3">
              <label htmlFor="ai-ref-img" className="text-[12px] font-semibold">
                Reference Image Asset:
              </label>
              <select
                id="ai-ref-img"
                value={sourceAssetId}
                onChange={(e) => setSourceAssetId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-light-outline-variant text-[12.5px]"
              >
                <option value="">Select uploaded PNG/JPG/WEBP…</option>
                {imageAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.originalName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Workflow Stage Controls */}
          {latestRun && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {latestRun.status === 'AWAITING_PLAN_AND_COST_APPROVAL' && (
                <Button size="sm" onClick={() => setConfirmPaidOpen(true)}>
                  Authorize Plan &amp; Cost (${latestRun.estimatedCostUsd.toFixed(2)})
                </Button>
              )}
              {latestRun.status === 'AWAITING_SCENE_REVIEW' && (
                <Button size="sm" disabled={loading} onClick={handleAssembleFinal}>
                  Assemble &amp; Render Final Video
                </Button>
              )}
              {latestRun.status === 'AWAITING_FINAL_APPROVAL' && (
                <Button
                  size="sm"
                  onClick={async () => {
                    await domainApiService.approveProductionRun(
                      workspaceId,
                      latestRun.id,
                      'APPROVE'
                    );
                    await refreshAll();
                    onNotify('Final production approved!', 'success');
                  }}
                >
                  Approve Final Production
                </Button>
              )}
              {latestRun.status !== 'CANCELLED' && latestRun.status !== 'APPROVED' && (
                <Button size="sm" variant="outline" onClick={() => setConfirmCancelOpen(true)}>
                  Cancel Run
                </Button>
              )}
            </div>
          )}

          {/* Scene Breakdown Viewer & Prompt Editor */}
          {scenes.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-light-surface-variant">
              <div className="text-[12px] font-semibold text-light-on-surface">
                Scene Breakdown &amp; Review ({scenes.length} Scenes)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {scenes.map((scene) => (
                  <div
                    key={scene.id}
                    className="p-3 rounded-xl bg-light-surface-container-low border border-light-surface-variant space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold text-light-on-surface">
                        Scene {scene.sceneNumber}: {scene.narrativePurpose}
                      </span>
                      <StatusBadge
                        label={`${scene.generationStatus} • ${scene.reviewStatus}`}
                        tone={scene.reviewStatus === 'APPROVED' ? 'success' : 'info'}
                      />
                    </div>
                    <textarea
                      rows={2}
                      aria-label={`Scene ${scene.sceneNumber} prompt`}
                      value={editedPrompts[scene.id] ?? scene.generationPrompt}
                      onChange={(e) =>
                        setEditedPrompts((p) => ({ ...p, [scene.id]: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-light-outline-variant text-[11.5px] bg-light-surface-container-lowest"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await domainApiService.generateSceneClip(workspaceId, scene.id, {
                            promptOverride: editedPrompts[scene.id] ?? scene.generationPrompt,
                            allowMockFallback:
                              !liveCreds.runwayConfigured && !liveCreds.vertexVeoConfigured,
                            pollImmediately: true,
                          });
                          await refreshAll();
                          onNotify(`Scene ${scene.sceneNumber} regenerated`, 'success');
                        }}
                      >
                        {scene.attemptCount > 0 ? 'Regenerate' : 'Generate'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await domainApiService.reviewVideoScene(workspaceId, scene.id, 'APPROVE');
                          await refreshAll();
                        }}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await domainApiService.reviewVideoScene(workspaceId, scene.id, 'REJECT');
                          await refreshAll();
                        }}
                      >
                        Reject
                      </Button>
                      {scene.activeMediaAssetId && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            onPlaceGeneratedAsset(
                              scene.activeMediaAssetId!,
                              `Scene_${scene.sceneNumber}.mp4`,
                              scene.durationSec
                            )
                          }
                        >
                          + Timeline
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Paid Generation Confirmation Modal */}
      <Modal
        open={confirmPaidOpen}
        onClose={() => setConfirmPaidOpen(false)}
        title="Confirm Paid AI Video Generation"
        subtitle="Explicit user authorization is required before generating clips."
        size="sm"
      >
        <div className="space-y-3 text-[13px]">
          <div>
            Estimated Cost:{' '}
            <strong className="font-mono">${(latestRun?.estimatedCostUsd ?? 0).toFixed(2)}</strong>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmPaidOpen(false)}>
              Cancel
            </Button>
            <Button disabled={loading} onClick={handleAuthorizePaidRun}>
              {loading ? 'Generating…' : 'Confirm & Generate'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Cancel Confirmation Modal */}
      <Modal
        open={confirmCancelOpen}
        onClose={() => setConfirmCancelOpen(false)}
        title="Cancel Production Workflow?"
        size="sm"
      >
        <div className="space-y-3 text-[13px]">
          <p>Are you sure you want to cancel the active automated production run?</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmCancelOpen(false)}>
              Keep Running
            </Button>
            <Button variant="danger" disabled={loading} onClick={handleCancelRun}>
              Confirm Cancel
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  );
};
