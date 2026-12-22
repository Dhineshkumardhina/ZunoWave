import React, { useState } from 'react';
import {
  analyticsApi,
  type AnalyticsPeriod,
  type AnalyticsRecommendationItem,
  type ExperimentItem,
} from '../../services/analyticsApi';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  FieldLabel,
  Input,
  Modal,
  Select,
  StatusBadge,
  Textarea,
} from '../ui';

interface OptimizationAndExperimentsTabProps {
  workspaceId: string;
  period: AnalyticsPeriod;
  recommendations: AnalyticsRecommendationItem[];
  experiments: ExperimentItem[];
  onRefresh: () => Promise<void>;
  onNavigateStudio: (route: 'strategy' | 'scripts' | 'agents' | 'video' | 'audio' | 'publishing') => void;
  pushToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const OptimizationAndExperimentsTab: React.FC<OptimizationAndExperimentsTabProps> = ({
  workspaceId,
  period,
  recommendations,
  experiments,
  onRefresh,
  onNavigateStudio,
  pushToast,
}) => {
  const [busy, setBusy] = useState(false);
  const [editRec, setEditRec] = useState<AnalyticsRecommendationItem | null>(null);
  const [editedText, setEditedText] = useState('');

  // Experiment creation form
  const [expName, setExpName] = useState('');
  const [expHypothesis, setExpHypothesis] = useState('');
  const [expVariable, setExpVariable] = useState('HOOK');
  const [expMetric, setExpMetric] = useState('engagement_rate');
  const [expMinSample, setExpMinSample] = useState('100');

  const handleGenerate = async () => {
    setBusy(true);
    try {
      await analyticsApi.generateRecommendations(workspaceId, period);
      pushToast('Generated evidence-backed optimization recommendations.', 'success');
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Generation failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (
    recId: string,
    action: 'ACCEPT' | 'REJECT' | 'REVERT',
    editedRationale?: string
  ) => {
    setBusy(true);
    try {
      await analyticsApi.reviewRecommendation(workspaceId, recId, action, editedRationale);
      pushToast(`Recommendation ${action.toLowerCase()}ed.`, 'success');
      setEditRec(null);
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Review failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExperiment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expName.trim() || !expHypothesis.trim()) return;
    setBusy(true);
    try {
      await analyticsApi.createExperiment(workspaceId, {
        name: expName.trim(),
        hypothesis: expHypothesis.trim(),
        variableType: expVariable,
        primaryMetric: expMetric,
        minSampleSize: Math.max(20, Number(expMinSample) || 100),
        variants: [
          { key: 'A', label: 'Control Baseline', experimentType: 'RANDOMIZED' },
          { key: 'B', label: 'Challenger Variant', experimentType: 'RANDOMIZED' },
        ],
      });
      pushToast('Controlled experiment created.', 'success');
      setExpName('');
      setExpHypothesis('');
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Experiment creation failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Optimization Recommendations */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardHeader
            title="Evidence-Backed Optimization Recommendations"
            subtitle="Accepting syncs the insight to workspace agent memory. Agents cannot publish or alter schedules autonomously."
            className="mb-0"
          />
          <Button size="sm" onClick={handleGenerate} disabled={busy} icon="auto_awesome">
            Generate Recommendations
          </Button>
        </div>

        {recommendations.length === 0 ? (
          <EmptyState
            icon="lightbulb"
            title="No Recommendations Generated Yet"
            description="Click Generate Recommendations to analyze observed snapshots and cohorts."
          />
        ) : (
          <div className="space-y-3">
            {recommendations.map((rec) => (
              <div
                key={rec.id}
                className="p-4 rounded-xl border border-light-outline-variant bg-light-surface space-y-2.5 text-[12.5px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge label={rec.category} tone="info" />
                    <StatusBadge
                      label={rec.supportingEvidenceJson.evidenceStrength ?? rec.sourceType}
                      tone={rec.sourceType === 'INSUFFICIENT_DATA' ? 'warning' : 'neutral'}
                    />
                    <span className="font-semibold text-light-on-surface">{rec.title}</span>
                  </div>
                  <StatusBadge
                    label={rec.status}
                    tone={
                      rec.status === 'ACCEPTED'
                        ? 'success'
                        : rec.status === 'DISMISSED'
                          ? 'neutral'
                          : 'warning'
                    }
                  />
                </div>
                <p className="text-light-on-surface-variant">{rec.rationale}</p>
                <div className="text-[11.5px] text-light-on-surface-variant bg-light-surface-container-low p-2.5 rounded-lg">
                  <strong>Limitations:</strong>{' '}
                  {rec.supportingEvidenceJson.limitations ?? 'Observational data only.'} ·{' '}
                  <strong>Sample Size:</strong> {rec.supportingEvidenceJson.sampleSize ?? 0} ·{' '}
                  <strong>Confidence:</strong> {Math.round(rec.confidenceScore * 100)}%
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {rec.status === 'OPEN' && (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => handleReview(rec.id, 'ACCEPT')}
                      >
                        Accept & Save to Memory
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setEditRec(rec);
                          setEditedText(rec.rationale);
                        }}
                      >
                        Edit & Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => handleReview(rec.id, 'REJECT')}
                      >
                        Reject
                      </Button>
                    </>
                  )}
                  {rec.status === 'ACCEPTED' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => handleReview(rec.id, 'REVERT')}
                    >
                      Revert Approval
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Experiment Management & Production Workflow Links */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-6 p-5 space-y-4">
          <CardHeader
            title="Controlled Experiment Manager"
            subtitle="Track randomized experiments separately from observational comparisons."
          />
          <form onSubmit={handleCreateExperiment} className="space-y-3">
            <div>
              <FieldLabel htmlFor="exp-name">Experiment Name</FieldLabel>
              <Input
                id="exp-name"
                value={expName}
                onChange={(e) => setExpName(e.target.value)}
                placeholder="e.g. Question Hook vs Statement Hook"
              />
            </div>
            <div>
              <FieldLabel htmlFor="exp-hyp">Hypothesis</FieldLabel>
              <Textarea
                id="exp-hyp"
                rows={2}
                value={expHypothesis}
                onChange={(e) => setExpHypothesis(e.target.value)}
                placeholder="Question hooks improve 5-second retention..."
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <FieldLabel htmlFor="exp-var">Variable</FieldLabel>
                <Select
                  id="exp-var"
                  value={expVariable}
                  onChange={(e) => setExpVariable(e.target.value)}
                >
                  <option value="HOOK">Hook</option>
                  <option value="TITLE">Title</option>
                  <option value="THUMBNAIL">Thumbnail</option>
                  <option value="DURATION">Duration</option>
                  <option value="CTA">Call to Action</option>
                  <option value="POSTING_TIME">Schedule</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="exp-metric">Primary Metric</FieldLabel>
                <Select
                  id="exp-metric"
                  value={expMetric}
                  onChange={(e) => setExpMetric(e.target.value)}
                >
                  <option value="engagement_rate">Engagement Rate</option>
                  <option value="completion_rate">Completion Rate</option>
                  <option value="ctr">Click-Through Rate</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="exp-min">Min Sample</FieldLabel>
                <Input
                  id="exp-min"
                  type="number"
                  min={20}
                  value={expMinSample}
                  onChange={(e) => setExpMinSample(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" disabled={busy || !expName.trim() || !expHypothesis.trim()}>
              Create Experiment
            </Button>
          </form>

          {experiments.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-light-surface-variant">
              {experiments.map((exp) => (
                <div
                  key={exp.id}
                  className="p-3 rounded-xl border border-light-outline-variant text-[12px] space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{exp.name}</span>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge
                        label={exp.status}
                        tone={exp.status === 'RUNNING' ? 'info' : 'neutral'}
                      />
                      {exp.status === 'RUNNING' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await analyticsApi.stopExperiment(workspaceId, exp.id);
                            await onRefresh();
                          }}
                        >
                          Stop
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="text-light-on-surface-variant">{exp.hypothesis}</p>
                  {exp.results[0] && (
                    <div className="text-[11px] font-mono text-light-on-surface">
                      {exp.results[0].conclusionNote}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="xl:col-span-6 p-5 space-y-4">
          <CardHeader
            title="Production Workflow Integration"
            subtitle="Apply human-approved insights to downstream ZunoWave studios (human authorization required before modifying plans)."
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(
              [
                { route: 'strategy', label: 'Content Strategy', icon: 'campaign' },
                { route: 'scripts', label: 'Script Studio', icon: 'edit_note' },
                { route: 'agents', label: 'AI Agents', icon: 'smart_toy' },
                { route: 'video', label: 'Video Studio', icon: 'movie' },
                { route: 'audio', label: 'Multilingual & Audio', icon: 'translate' },
                { route: 'publishing', label: 'Publishing Studio', icon: 'publish' },
              ] as const
            ).map((dest) => (
              <Button
                key={dest.route}
                variant="outline"
                icon={dest.icon}
                onClick={() => onNavigateStudio(dest.route)}
                className="justify-start"
              >
                Open {dest.label}
              </Button>
            ))}
          </div>
        </Card>
      </div>

      <Modal
        open={Boolean(editRec)}
        onClose={() => setEditRec(null)}
        title="Edit & Approve Recommendation"
        subtitle="Human-edited insight will be saved to workspace agent memory"
        size="sm"
      >
        <div className="space-y-3">
          <Textarea
            rows={4}
            value={editedText}
            onChange={(e) => setEditedText(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditRec(null)}>
              Cancel
            </Button>
            <Button
              disabled={busy || !editedText.trim()}
              onClick={() => editRec && handleReview(editRec.id, 'ACCEPT', editedText)}
            >
              Save & Approve
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
