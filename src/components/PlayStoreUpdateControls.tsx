import React, { useState } from 'react';
import {
  playInAppUpdateService,
  type PlayUpdateProgress,
  type PlayUpdateStatus,
} from '../services/updater/PlayInAppUpdateService';
import { useI18n } from '../i18n/useI18n';

export const PlayStoreUpdateControls: React.FC = () => {
  const { t } = useI18n();
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<PlayUpdateStatus | null>(null);
  const [progress, setProgress] = useState<PlayUpdateProgress | null>(null);
  const [busy, setBusy] = useState(false);

  const handleCheck = async () => {
    setChecking(true);
    setProgress(null);
    try {
      const res = await playInAppUpdateService.checkForPlayUpdate();
      setStatus(res);
    } finally {
      setChecking(false);
    }
  };

  const handleStartUpdate = async () => {
    setBusy(true);
    try {
      const outcome = await playInAppUpdateService.startPlayUpdate((p) => {
        setProgress(p);
        if (p.status === 'downloaded' || p.status === 'failed' || p.status === 'canceled') {
          setBusy(false);
        }
      });
      if (outcome !== 'started_flexible') {
        setBusy(false);
      }
      if (outcome === 'error') {
        await playInAppUpdateService.openPlayStore();
      }
    } catch {
      setBusy(false);
    }
  };

  const handleRestartInstall = async () => {
    setBusy(true);
    await playInAppUpdateService.completeFlexibleUpdate();
    setBusy(false);
  };

  const isDownloaded = status?.isDownloaded || progress?.status === 'downloaded';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn-primary"
          style={{ padding: '8px 14px', fontSize: '0.85rem' }}
          onClick={handleCheck}
          disabled={checking || busy}
        >
          {checking ? t('updates.checking') : t('updates.check')}
        </button>

        {isDownloaded ? (
          <button
            type="button"
            className="btn-primary"
            style={{ padding: '8px 14px', fontSize: '0.85rem' }}
            onClick={handleRestartInstall}
            disabled={busy}
          >
            🔄 {t('updates.playRestartInstall')}
          </button>
        ) : status?.hasUpdate ? (
          <button
            type="button"
            className="btn-primary"
            style={{ padding: '8px 14px', fontSize: '0.85rem' }}
            onClick={handleStartUpdate}
            disabled={busy}
          >
            ⬇️ {t('updates.playInstallNow')}
          </button>
        ) : null}

        <button
          type="button"
          className="btn-secondary"
          style={{ padding: '8px 14px', fontSize: '0.85rem' }}
          onClick={() => void playInAppUpdateService.openPlayStore()}
          disabled={busy}
        >
          {t('updates.openPlayStore')}
        </button>
      </div>

      {progress?.status === 'downloading' && (
        <div style={{ fontSize: '0.82rem', color: 'var(--accent-primary)' }}>
          ⬇️{' '}
          {progress.percent !== undefined
            ? t('updates.playDownloadingPct', { percent: progress.percent })
            : t('updates.playDownloading')}
        </div>
      )}

      {isDownloaded && (
        <div style={{ fontSize: '0.82rem', color: 'var(--success)' }}>
          ✅ {t('updates.playDownloadedReady')}
        </div>
      )}

      {status && !status.hasUpdate && !status.error && (
        <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
          {status.supported ? `✅ ${t('updates.upToDate')}` : t('updates.playStoreManaged')}
        </div>
      )}

      {status?.error && (
        <div style={{ fontSize: '0.8rem', color: 'var(--warning)' }}>
          ⚠️ {status.error}
        </div>
      )}
    </div>
  );
};
