import React, { useEffect, useRef, useState } from 'react';
import type { GradingQueueJob } from '../services/grading/GradingQueueService';
import { useI18n } from '../i18n/useI18n';

interface GradingQueueBarProps {
  jobs: readonly GradingQueueJob[];
  isOfflinePaused?: boolean;
  onReviewJob: (job: GradingQueueJob) => void;
  onResumeJob?: (job: GradingQueueJob) => void;
  onCancelJob: (jobId: string) => void;
  onDismissJob: (jobId: string) => void;
  onClearFinished?: () => void;
}

function getJobLabel(job: GradingQueueJob): string {
  const base = job.studentName ? `${job.taskName} · ${job.studentName}` : job.taskName;
  return job.kind === 'rubric' ? `📐 ${base}` : base;
}

function canReviewJob(job: GradingQueueJob): boolean {
  return (
    (job.status === 'completed' || job.status === 'cancelled') &&
    Boolean(job.pendingApproval || job.rubric || job.resultText)
  );
}

export const GradingQueueBar: React.FC<GradingQueueBarProps> = ({
  jobs,
  isOfflinePaused = false,
  onReviewJob,
  onResumeJob,
  onCancelJob,
  onDismissJob,
  onClearFinished,
}) => {
  const { t } = useI18n();
  const [isExpanded, setIsExpanded] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isExpanded) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsExpanded(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsExpanded(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExpanded]);

  if (jobs.length === 0) return null;

  const runningJob = jobs.find((j) => j.status === 'running');
  const queuedCount = jobs.filter((j) => j.status === 'queued').length;
  const pausedCount = jobs.filter((j) => j.status === 'paused').length;
  const readyCount = jobs.filter(canReviewJob).length;
  const finishedCount = jobs.filter(
    (j) => j.status === 'completed' || j.status === 'error' || j.status === 'cancelled'
  ).length;
  const hasQueuedOrRunning = Boolean(runningJob || queuedCount > 0);
  const singleJob = jobs.length === 1 ? jobs[0] : null;
  const showExpandToggle = jobs.length > 1 || Boolean(isOfflinePaused && hasQueuedOrRunning);

  const getJobStatusMeta = (job: GradingQueueJob) => {
    let icon = '⏳';
    let detail = t('queue.statusQueued');
    if (job.status === 'running') {
      icon = '🔄';
      detail =
        job.total > 0
          ? `${job.current}/${job.total}`
          : job.progressText ||
            (job.kind === 'rubric'
              ? t('queue.statusGeneratingRubric')
              : t('queue.statusRunning'));
    } else if (job.status === 'paused') {
      icon = '⏸️';
      detail = t('queue.statusPaused');
    } else if (job.status === 'completed') {
      icon = '✅';
      detail =
        job.evaluatedCount > 0
          ? t('queue.statusCompletedCount', { count: job.evaluatedCount })
          : t('queue.statusCompleted');
    } else if (job.status === 'cancelled') {
      icon = '⏹️';
      detail =
        job.evaluatedCount > 0
          ? t('queue.statusCancelledPartial', { count: job.evaluatedCount })
          : t('queue.statusCancelled');
    } else if (job.status === 'error') {
      icon = '❌';
      detail = job.errorMessage || t('queue.statusError');
    }
    return { icon, detail };
  };

  const handleReviewAndCollapse = (job: GradingQueueJob) => {
    setIsExpanded(false);
    onReviewJob(job);
  };

  // Construcción de la barra compacta (título truncable + pill fija de progreso que nunca se corta en móvil)
  let summaryIcon = '⏳';
  let summaryTitle = '';
  let summaryProgressPill = '';
  let summarySubline = '';
  const summaryBadges: string[] = [];

  if (isOfflinePaused && hasQueuedOrRunning) {
    summaryIcon = '📡';
    summaryTitle = t('queue.offlinePausedShort');
    summaryBadges.push(
      t('queue.moreQueued', { count: queuedCount + (runningJob ? 1 : 0) })
    );
  } else if (runningJob) {
    const meta = getJobStatusMeta(runningJob);
    summaryIcon = meta.icon;
    summaryTitle = getJobLabel(runningJob);
    summaryProgressPill = meta.detail;
    if (runningJob.progressText && runningJob.progressText !== meta.detail) {
      summarySubline = runningJob.progressText;
    }
    if (queuedCount > 0) summaryBadges.push(t('queue.moreQueued', { count: queuedCount }));
    if (readyCount > 0) summaryBadges.push(t('queue.readyCount', { count: readyCount }));
    if (pausedCount > 0) summaryBadges.push(t('queue.pausedCount', { count: pausedCount }));
  } else if (singleJob) {
    const meta = getJobStatusMeta(singleJob);
    summaryIcon = meta.icon;
    summaryTitle = getJobLabel(singleJob);
    summaryProgressPill = meta.detail;
    if (singleJob.status === 'error' && singleJob.errorMessage && singleJob.errorMessage !== meta.detail) {
      summarySubline = singleJob.errorMessage;
    }
  } else {
    summaryIcon = readyCount > 0 ? '✅' : pausedCount > 0 ? '⏸️' : '📋';
    if (readyCount > 0) summaryBadges.push(t('queue.readyCount', { count: readyCount }));
    if (queuedCount > 0) summaryBadges.push(t('queue.moreQueued', { count: queuedCount }));
    if (pausedCount > 0) summaryBadges.push(t('queue.pausedCount', { count: pausedCount }));
    summaryTitle =
      summaryBadges.shift() || t('queue.summaryTitle', { count: jobs.length });
  }

  const runningProgressPct =
    runningJob && runningJob.total > 0
      ? Math.min(100, Math.max(4, Math.round((runningJob.current / runningJob.total) * 100)))
      : null;

  return (
    <div
      ref={wrapperRef}
      className="grading-queue-wrapper"
      role="region"
      aria-label={t('queue.aria')}
      aria-live="polite"
    >
      <div
        className={`grading-queue-summary ${
          isOfflinePaused && hasQueuedOrRunning
            ? 'is-offline'
            : runningJob
              ? 'is-running'
              : readyCount > 0
                ? 'is-ready'
                : ''
        }`}
      >
        <button
          type="button"
          className="grading-queue-summary-trigger"
          onClick={() => setIsExpanded((v) => !v)}
          aria-expanded={isExpanded}
          aria-label={isExpanded ? t('queue.collapseAria') : t('queue.expandAria')}
        >
          <span
            className={`grading-queue-icon ${runningJob && !isOfflinePaused ? 'is-spinning' : ''}`}
            aria-hidden="true"
          >
            {summaryIcon}
          </span>
          <div className="grading-queue-summary-text">
            <div className="grading-queue-summary-top">
              <span className="grading-queue-name">{summaryTitle}</span>
              {summaryProgressPill && (
                <span className="grading-queue-progress-pill">{summaryProgressPill}</span>
              )}
              {summaryBadges.length > 0 && (
                <span className="grading-queue-summary-badges">
                  {summaryBadges.join(' · ')}
                </span>
              )}
            </div>
            {summarySubline && (
              <div className="grading-queue-subline">{summarySubline}</div>
            )}
          </div>
        </button>

        <div className="grading-queue-actions">
          {singleJob && singleJob.status === 'paused' && onResumeJob && (
            <button
              type="button"
              className="grading-queue-btn primary"
              onClick={() => onResumeJob(singleJob)}
            >
              {t('queue.resumeBtn')}
            </button>
          )}
          {singleJob && canReviewJob(singleJob) && (
            <button
              type="button"
              className="grading-queue-btn primary"
              onClick={() => handleReviewAndCollapse(singleJob)}
            >
              {t('queue.reviewBtn')}
            </button>
          )}
          {singleJob &&
            (singleJob.status === 'running' || singleJob.status === 'queued' ? (
              <button
                type="button"
                className="grading-queue-btn subtle"
                onClick={() => onCancelJob(singleJob.id)}
                title={t('queue.cancelTitle')}
                aria-label={t('queue.cancelAria', { task: getJobLabel(singleJob) })}
              >
                ✕
              </button>
            ) : (
              <button
                type="button"
                className="grading-queue-btn subtle"
                onClick={() => onDismissJob(singleJob.id)}
                title={t('queue.dismissTitle')}
                aria-label={t('queue.dismissAria', { task: getJobLabel(singleJob) })}
              >
                ✕
              </button>
            ))}

          {showExpandToggle && (
            <button
              type="button"
              className="grading-queue-btn subtle grading-queue-toggle"
              onClick={() => setIsExpanded((v) => !v)}
              aria-expanded={isExpanded}
              aria-label={isExpanded ? t('queue.collapseAria') : t('queue.expandAria')}
            >
              {jobs.length} {isExpanded ? '▴' : '▾'}
            </button>
          )}
        </div>

        {runningJob && !isOfflinePaused && (
          <div
            className="grading-queue-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={runningJob.total > 0 ? runningJob.total : 100}
            aria-valuenow={runningJob.total > 0 ? runningJob.current : undefined}
          >
            <div
              className={`grading-queue-progress-fill ${
                runningProgressPct === null ? 'is-indeterminate' : ''
              }`}
              style={runningProgressPct !== null ? { width: `${runningProgressPct}%` } : undefined}
            />
          </div>
        )}
      </div>

      {isExpanded && (
        <div className="grading-queue-popover" role="dialog" aria-label={t('queue.aria')}>
          <div className="grading-queue-popover-header">
            <strong>{t('queue.summaryTitle', { count: jobs.length })}</strong>
            {finishedCount > 0 && onClearFinished && (
              <button
                type="button"
                className="grading-queue-btn subtle"
                onClick={() => {
                  onClearFinished();
                  if (finishedCount === jobs.length) setIsExpanded(false);
                }}
              >
                {t('queue.clearFinished')}
              </button>
            )}
          </div>

          {isOfflinePaused && hasQueuedOrRunning && (
            <div className="grading-queue-offline-banner" role="status">
              📡 {t('queue.offlinePaused')}
            </div>
          )}

          <div className="grading-queue-popover-list">
            {jobs.map((job) => {
              const label = getJobLabel(job);
              const { icon, detail } = getJobStatusMeta(job);
              const reviewable = canReviewJob(job);

              return (
                <div
                  key={job.id}
                  className={`grading-queue-item status-${job.status}`}
                  title={job.progressText || job.errorMessage || label}
                >
                  <span className="grading-queue-icon" aria-hidden="true">
                    {icon}
                  </span>
                  <div className="grading-queue-item-body">
                    <div className="grading-queue-item-title">{label}</div>
                    <div className="grading-queue-item-meta">
                      <span className="grading-queue-progress-pill">{detail}</span>
                      {job.status === 'running' && job.progressText && job.progressText !== detail && (
                        <span className="grading-queue-detail">{job.progressText}</span>
                      )}
                    </div>
                  </div>
                  <div className="grading-queue-actions">
                    {job.status === 'paused' && onResumeJob && (
                      <button
                        type="button"
                        className="grading-queue-btn primary"
                        onClick={() => onResumeJob(job)}
                      >
                        {t('queue.resumeBtn')}
                      </button>
                    )}
                    {reviewable && (
                      <button
                        type="button"
                        className="grading-queue-btn primary"
                        onClick={() => handleReviewAndCollapse(job)}
                      >
                        {t('queue.reviewBtn')}
                      </button>
                    )}
                    {job.status === 'running' || job.status === 'queued' ? (
                      <button
                        type="button"
                        className="grading-queue-btn subtle"
                        onClick={() => onCancelJob(job.id)}
                        title={t('queue.cancelTitle')}
                        aria-label={t('queue.cancelAria', { task: label })}
                      >
                        ✕
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="grading-queue-btn subtle"
                        onClick={() => onDismissJob(job.id)}
                        title={t('queue.dismissTitle')}
                        aria-label={t('queue.dismissAria', { task: label })}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
