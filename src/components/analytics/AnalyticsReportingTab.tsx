import React, { useMemo, useState } from 'react';
import { analyticsApi, type AnalyticsPeriod } from '../../services/analyticsApi';
import { Button, Card, CardHeader, FieldLabel, Select, StatusBadge } from '../ui';

interface SnapshotRow {
  id: string;
  platform: string;
  externalContentId: string;
  metricDate: string;
  views: number | null;
  impressions: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  watchTimeSec: number | null;
  freshnessStatus: string;
  executionMode: string;
}

interface AnalyticsReportingTabProps {
  workspaceId: string;
  period: AnalyticsPeriod;
  snapshots: SnapshotRow[];
  pushToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const AnalyticsReportingTab: React.FC<AnalyticsReportingTabProps> = ({
  workspaceId,
  period,
  snapshots,
  pushToast,
}) => {
  const [platformFilter, setPlatformFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    return snapshots.filter((s) => {
      if (platformFilter !== 'ALL' && s.platform !== platformFilter) return false;
      if (modeFilter !== 'ALL' && s.executionMode !== modeFilter) return false;
      return true;
    });
  }, [snapshots, platformFilter, modeFilter]);

  const downloadFile = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const headers = [
      'platform',
      'externalContentId',
      'metricDate',
      'views',
      'impressions',
      'likes',
      'comments',
      'shares',
      'watchTimeSec',
      'freshnessStatus',
      'executionMode',
    ];
    const rows = filtered.map((r) =>
      [
        r.platform,
        r.externalContentId,
        r.metricDate,
        r.views ?? '',
        r.impressions ?? '',
        r.likes ?? '',
        r.comments ?? '',
        r.shares ?? '',
        r.watchTimeSec ?? '',
        r.freshnessStatus,
        r.executionMode,
      ].join(',')
    );
    downloadFile([headers.join(','), ...rows].join('\n'), `zunowave-analytics-${period}.csv`, 'text/csv');
    pushToast(`Exported ${filtered.length} row(s) as CSV.`, 'success');
  };

  const handleExportJson = () => {
    downloadFile(
      JSON.stringify({ period, exportedAt: new Date().toISOString(), rows: filtered }, null, 2),
      `zunowave-analytics-${period}.json`,
      'application/json'
    );
    pushToast(`Exported ${filtered.length} row(s) as JSON.`, 'success');
  };

  const handleSaveReport = async () => {
    setSaving(true);
    try {
      const res = await analyticsApi.generateReport(workspaceId, period);
      pushToast(`Saved backend performance report (${res.report.id.slice(0, 8)}).`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Report generation failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardHeader
          title="Performance Reporting & Tenant-Scoped Exports"
          subtitle="Export observed snapshots in CSV or JSON, or persist a formal performance report."
          className="mb-0"
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" icon="download" onClick={handleExportCsv}>
            Export CSV
          </Button>
          <Button size="sm" variant="outline" icon="data_object" onClick={handleExportJson}>
            Export JSON
          </Button>
          <Button size="sm" onClick={handleSaveReport} disabled={saving} icon="summarize">
            {saving ? 'Generating...' : 'Save Backend Report'}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <FieldLabel htmlFor="rep-plat">Platform Filter</FieldLabel>
          <Select
            id="rep-plat"
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value)}
          >
            <option value="ALL">All Platforms</option>
            {['YOUTUBE', 'INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'LINKEDIN', 'X'].map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="rep-mode">Data Source / Execution Mode</FieldLabel>
          <Select
            id="rep-mode"
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value)}
          >
            <option value="ALL">All Modes</option>
            <option value="LIVE">LIVE</option>
            <option value="SYNTHETIC_FIXTURE">SYNTHETIC_FIXTURE</option>
            <option value="MOCK_HARNESS">MOCK_HARNESS</option>
          </Select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-semibold">
              <th className="py-2.5 px-3">Platform</th>
              <th className="py-2.5 px-3">Content ID</th>
              <th className="py-2.5 px-3">Date</th>
              <th className="py-2.5 px-3">Views / Imp.</th>
              <th className="py-2.5 px-3">Freshness</th>
              <th className="py-2.5 px-3">Source Mode</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-surface-variant text-[12.5px]">
            {filtered.map((row) => (
              <tr key={row.id}>
                <td className="py-2.5 px-3 font-semibold">{row.platform}</td>
                <td className="py-2.5 px-3 font-mono">{row.externalContentId}</td>
                <td className="py-2.5 px-3 font-mono">{row.metricDate.slice(0, 10)}</td>
                <td className="py-2.5 px-3 font-mono">
                  {row.views ?? row.impressions ?? 'N/A'}
                </td>
                <td className="py-2.5 px-3">
                  <StatusBadge
                    label={row.freshnessStatus}
                    tone={row.freshnessStatus === 'FRESH' ? 'success' : 'warning'}
                  />
                </td>
                <td className="py-2.5 px-3">
                  <StatusBadge
                    label={row.executionMode}
                    tone={row.executionMode === 'LIVE' ? 'success' : 'info'}
                  />
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-light-on-surface-variant">
                  No snapshots matching filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
};
