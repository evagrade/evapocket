import React, { useEffect, useRef, useState } from 'react';
import type { RubricAttachment } from '../types/conversation';
import { useI18n } from '../i18n/useI18n';
import { copyRubricForMoodle } from '../services/grading/rubricExport';

interface RubricCardProps {
  rubric: RubricAttachment;
  disabled?: boolean;
  activeQueueStatus?: 'queued' | 'running';
  onSendPrompt: (prompt: string) => void;
  onPrefillPrompt: (prompt: string) => void;
  onApproveRubric?: (rubric: RubricAttachment) => Promise<void> | void;
}

export const RubricCard: React.FC<RubricCardProps> = ({
  rubric,
  disabled = false,
  activeQueueStatus,
  onSendPrompt,
  onPrefillPrompt,
  onApproveRubric,
}) => {
  const { t } = useI18n();
  const isInQueue = Boolean(activeQueueStatus);
  const isDraft = rubric.status === 'draft';
  const [isApproving, setIsApproving] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);
  const totalWeight = rubric.criteria
    .filter((c) => !c.extra)
    .reduce((sum, c) => sum + (Number(c.weight) || 0), 0);

  const courseSuffix = rubric.courseId ? ` del curso ${rubric.courseId}` : '';

  const handleApprove = async () => {
    if (!onApproveRubric || isApproving) return;
    setIsApproving(true);
    try {
      await onApproveRubric(rubric);
    } finally {
      setIsApproving(false);
    }
  };

  const handleGradeWithRubric = () => {
    onSendPrompt(
      `Corrige en borrador las entregas pendientes de la tarea "${rubric.taskTitle}" (ID ${rubric.assignmentId})${courseSuffix} usando la rúbrica guardada.`
    );
  };

  const handleAdjustRubric = () => {
    onPrefillPrompt(
      `Ajusta la rúbrica de la tarea "${rubric.taskTitle}" (ID ${rubric.assignmentId}): `
    );
  };

  const handleRegenerateRubric = () => {
    onPrefillPrompt(
      `Regenera la rúbrica de la tarea "${rubric.taskTitle}" (ID ${rubric.assignmentId})${courseSuffix} teniendo en cuenta: `
    );
  };

  const handleCopyForMoodle = async () => {
    try {
      await copyRubricForMoodle(rubric, {
        heading: t('rubric.exportHeading'),
        colCriterion: t('rubric.exportColCriterion'),
        colDescription: t('rubric.exportColDescription'),
        colWeight: t('rubric.exportColWeight'),
        total: t('rubric.exportTotal'),
        extraSuffix: t('rubric.extra'),
      });
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="rubric-card">
      <div className="rubric-card-header">
        <div className="rubric-card-title-wrap">
          <strong>{t('rubric.title', { count: rubric.criteria.length })}</strong>
          <span className="rubric-card-sub">{rubric.taskTitle}</span>
        </div>
        <div className="rubric-card-badges">
          <span className={`rubric-status-badge ${isDraft ? 'is-draft' : 'is-approved'}`}>
            {isDraft ? t('rubric.statusDraft') : t('rubric.statusApproved')}
          </span>
          <span className="rubric-weight-badge">
            {Math.round(totalWeight)}%
          </span>
          {rubric.syncedToMoodle && (
            <span className="rubric-sync-badge" title={t('rubric.syncedTitle')}>
              ☁️ Moodle
            </span>
          )}
        </div>
      </div>

      <div className="rubric-criteria-list">
        {rubric.criteria.map((c, idx) => (
          <div key={`${c.name}-${idx}`} className="rubric-criterion-item">
            <div className="rubric-criterion-top">
              <span className="rubric-criterion-name">
                {c.name}
                {c.extra ? t('rubric.extra') : ''}
              </span>
              <span className="rubric-criterion-weight">{c.weight}%</span>
            </div>
            {c.description && (
              <p className="rubric-criterion-desc">{c.description}</p>
            )}
          </div>
        ))}
      </div>

      <div className="rubric-card-actions">
        {isDraft && onApproveRubric && (
          <button
            type="button"
            className="task-action-btn primary"
            disabled={disabled || isApproving}
            onClick={handleApprove}
          >
            {isApproving ? t('rubric.approvingBtn') : t('rubric.approveBtn')}
          </button>
        )}
        <button
          type="button"
          className={`task-action-btn ${!isDraft || !onApproveRubric ? 'primary' : ''}`}
          disabled={disabled || isInQueue}
          onClick={handleGradeWithRubric}
        >
          {activeQueueStatus === 'running'
            ? t('queue.btnRunning')
            : activeQueueStatus === 'queued'
              ? t('queue.btnQueued')
              : t('rubric.gradeBtn')}
        </button>
        <button
          type="button"
          className="task-action-btn"
          disabled={disabled}
          onClick={handleAdjustRubric}
        >
          {t('rubric.adjustBtn')}
        </button>
        <button
          type="button"
          className="task-action-btn"
          disabled={disabled}
          onClick={handleRegenerateRubric}
        >
          {t('rubric.regenerateBtn')}
        </button>
        <button
          type="button"
          className="task-action-btn"
          title={t('rubric.copyMoodleTitle')}
          onClick={handleCopyForMoodle}
        >
          {copied ? t('rubric.copiedMoodleBtn') : t('rubric.copyMoodleBtn')}
        </button>
      </div>
    </div>
  );
};
