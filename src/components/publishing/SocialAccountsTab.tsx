import React, { useState } from 'react';
import {
  socialAccountsApi,
  type SocialConnectionItem,
  type SocialPlatformInfo,
} from '../../services/socialAccountsApi';
import { Button, Card, Modal, StatusBadge } from '../ui';

interface SocialAccountsTabProps {
  workspaceId: string;
  platforms: SocialPlatformInfo[];
  connections: SocialConnectionItem[];
  selectedConnectionIds: Record<string, string>;
  onSelectConnection: (platform: string, connectionId: string) => void;
  onRefresh: () => Promise<void>;
  pushToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const SocialAccountsTab: React.FC<SocialAccountsTabProps> = ({
  workspaceId,
  platforms,
  connections,
  selectedConnectionIds,
  onSelectConnection,
  onRefresh,
  pushToast,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState<SocialConnectionItem | null>(null);
  const [healthMap, setHealthMap] = useState<Record<string, { healthy: boolean; reason?: string }>>(
    {}
  );

  const handleConnect = async (platform: SocialPlatformInfo['platform']) => {
    setBusyId(platform);
    try {
      const res = await socialAccountsApi.startOAuth(
        workspaceId,
        platform,
        `${window.location.origin}/publishing`
      );
      window.open(res.authorizationUrl, '_blank', 'noopener,noreferrer');
      pushToast(`Opened OAuth authorization for ${platform}.`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : `Failed to start ${platform} OAuth.`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleHealthCheck = async (conn: SocialConnectionItem) => {
    setBusyId(conn.id);
    try {
      const res = await socialAccountsApi.checkHealth(workspaceId, conn.id);
      setHealthMap((prev) => ({
        ...prev,
        [conn.id]: { healthy: res.healthy, reason: res.reason },
      }));
      pushToast(
        res.healthy
          ? `${conn.socialAccount.displayName} connection is healthy.`
          : `${conn.socialAccount.displayName}: ${res.reason ?? 'Requires attention.'}`,
        res.healthy ? 'success' : 'warning'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Health check failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleTokenRefresh = async (conn: SocialConnectionItem) => {
    setBusyId(conn.id);
    try {
      await socialAccountsApi.refresh(workspaceId, conn.id);
      pushToast(`Refreshed credentials for ${conn.socialAccount.displayName}.`, 'success');
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Token refresh failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmedDisconnect = async () => {
    if (!confirmDisconnect) return;
    setBusyId(confirmDisconnect.id);
    try {
      await socialAccountsApi.disconnect(workspaceId, confirmDisconnect.id);
      pushToast(`Disconnected ${confirmDisconnect.socialAccount.displayName}.`, 'info');
      setConfirmDisconnect(null);
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Disconnect failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="p-4 rounded-2xl bg-info-container/50 border border-info/30 text-on-info-container flex items-start gap-3 text-[13px]">
        <span className="material-symbols-outlined text-[20px] mt-0.5 shrink-0">verified_user</span>
        <div>
          <div className="font-semibold">OAuth 2.0 + Encrypted Credential Vault</div>
          <div className="text-[12px] opacity-90 mt-0.5">
            Platforms without configured backend OAuth keys are marked as <strong>Missing Credentials</strong> and cannot be connected or faked. Any test-harness connections are explicitly labeled.
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {platforms.map((plat) => {
          const platConns = connections.filter(
            (c) => c.socialAccount.platform === plat.platform && c.status !== 'REVOKED'
          );
          const selectedId = selectedConnectionIds[plat.platform] ?? platConns[0]?.id;
          const activeConn = platConns.find((c) => c.id === selectedId) ?? platConns[0];
          const health = activeConn ? healthMap[activeConn.id] : undefined;

          return (
            <Card key={plat.platform} className="p-4 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[15px] font-semibold text-light-on-surface">
                      {plat.displayName}
                    </h3>
                    <p className="text-[11.5px] text-light-on-surface-variant mt-0.5">
                      Capabilities:{' '}
                      {[
                        plat.supportsVideo && 'Video',
                        plat.supportsImage && 'Image',
                        plat.supportsText && 'Text',
                        plat.supportsNativeSchedule && 'Native Schedule',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <StatusBadge
                    label={
                      activeConn
                        ? activeConn.status
                        : plat.configured
                          ? 'Not Connected'
                          : 'Missing Credentials'
                    }
                    tone={
                      activeConn?.status === 'ACTIVE'
                        ? 'success'
                        : activeConn
                          ? 'warning'
                          : plat.configured
                            ? 'info'
                            : 'warning'
                    }
                  />
                </div>

                {!plat.configured && plat.missingEnvKeys.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-warning-container/50 border border-warning/30 text-[11.5px] text-on-warning-container">
                    <div className="font-semibold">Missing Backend Credentials</div>
                    <div className="font-mono text-[11px] mt-0.5 break-all">
                      {plat.missingEnvKeys.join(', ')}
                    </div>
                  </div>
                )}

                <div className="p-2.5 rounded-xl bg-light-surface-container-low text-[11.5px] text-light-on-surface-variant">
                  <span className="font-semibold text-light-on-surface">App Review & Policy: </span>
                  {plat.appReviewNote}
                </div>

                {platConns.length > 0 && activeConn && (
                  <div className="space-y-2 pt-1 border-t border-light-surface-variant">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-medium text-light-on-surface">Connected Account</span>
                      {health && (
                        <StatusBadge
                          label={health.healthy ? 'Healthy' : 'Needs Reauth'}
                          tone={health.healthy ? 'success' : 'error'}
                        />
                      )}
                    </div>
                    {platConns.length > 1 ? (
                      <select
                        aria-label={`Select ${plat.displayName} account`}
                        value={activeConn.id}
                        onChange={(e) => onSelectConnection(plat.platform, e.target.value)}
                        className="w-full rounded-lg border border-light-outline-variant bg-light-surface px-2.5 py-1.5 text-[12px]"
                      >
                        {platConns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.socialAccount.displayName} ({c.socialAccount.accountHandle})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="text-[12.5px] font-medium text-light-on-surface">
                        {activeConn.socialAccount.displayName}{' '}
                        <span className="text-light-on-surface-variant font-mono text-[11.5px]">
                          ({activeConn.socialAccount.accountHandle})
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1">
                      {activeConn.grantedScopes.slice(0, 4).map((scope) => (
                        <span
                          key={scope}
                          className="px-2 py-0.5 rounded-full bg-light-surface-container text-[10.5px] font-mono text-light-on-surface-variant"
                        >
                          {scope.replace('https://www.googleapis.com/auth/', '')}
                        </span>
                      ))}
                    </div>

                    {activeConn.lastError && (
                      <p className="text-[11.5px] text-light-error">{activeConn.lastError}</p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-2 border-t border-light-surface-variant">
                <Button
                  size="sm"
                  variant={activeConn ? 'outline' : 'primary'}
                  disabled={!plat.configured || busyId === plat.platform}
                  onClick={() => handleConnect(plat.platform)}
                >
                  {activeConn ? 'Reconnect' : 'Connect Account'}
                </Button>
                {activeConn && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === activeConn.id}
                      onClick={() => handleHealthCheck(activeConn)}
                    >
                      Health
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === activeConn.id}
                      onClick={() => handleTokenRefresh(activeConn)}
                    >
                      Refresh Token
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === activeConn.id}
                      onClick={() => setConfirmDisconnect(activeConn)}
                    >
                      Disconnect
                    </Button>
                  </>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Modal
        open={Boolean(confirmDisconnect)}
        onClose={() => setConfirmDisconnect(null)}
        title="Disconnect Social Account"
        subtitle="Revoke OAuth credentials for this workspace"
        size="sm"
      >
        {confirmDisconnect && (
          <div className="space-y-4 text-[13px] text-light-on-surface-variant">
            <p>
              Disconnect{' '}
              <strong className="text-light-on-surface">
                {confirmDisconnect.socialAccount.displayName}
              </strong>{' '}
              ({confirmDisconnect.socialAccount.platform})? Pending scheduled jobs for this account
              will fail pre-execution validation until reconnected.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmDisconnect(null)}>
                Cancel
              </Button>
              <Button onClick={handleConfirmedDisconnect} disabled={busyId === confirmDisconnect.id}>
                Confirm Disconnect
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
