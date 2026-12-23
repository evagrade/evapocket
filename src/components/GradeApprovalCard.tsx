import React, { useState } from 'react';
import type { PendingGradeApproval, PendingGradeItem } from '../services/grading/GradingDraftStore';
import { useI18n } from '../i18n/useI18n';

interface GradeApprovalCardProps {
  approval: PendingGradeApproval;
  moodleBaseUrl?: string;
  onApprove: (approvalId: string, selectedItems: PendingGradeItem[]) => Promise<void>;
  onCancel: (approvalId: string) => void;
  onDiscardDrafts?: (approvalId: string, itemsToDiscard: PendingGradeItem[]) => void;
}

export const GradeApprovalCard: React.FC<GradeApprovalCardProps> = ({
  approval,
  moodleBaseUrl,
  onApprove,
  onCancel,
  onDiscardDrafts,
}) => {
  const { t } = useI18n();
  const [items, setItems] = useState<PendingGradeItem[]>(approval.items);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(
    () => new Set(approval.items.filter((it) => !it.needsManualReview).map((it) => it.userId))
  );
  const [expandedFeedbackIds, setExpandedFeedbackIds] = useState<Set<number>>(
    () => new Set(approval.items.length === 1 ? [approval.items[0].userId] : [])
  );
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const isPending = approval.status === 'pending';
  const isPublishing = approval.status === 'publishing';

  const toggleSelect = (userId: number) => {
    setConfirmDiscard(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const handleDiscardItems = (toDiscard: PendingGradeItem[]) => {
    if (!onDiscardDrafts || toDiscard.length === 0) return;
    const discardKeys = new Set(toDiscard.map((d) => `${d.assignmentId}:${d.userId}`));
    setItems((prev) => prev.filter((it) => !discardKeys.has(`${it.assignmentId}:${it.userId}`)));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const d of toDiscard) next.delete(d.userId);
      return next;
    });
    setConfirmDiscard(false);
    onDiscardDrafts(approval.id, toDiscard);
  };

  const toggleExpand = (userId: number) => {
    setExpandedFeedbackIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const updateItem = (userId: number, patch: Partial<Pick<PendingGradeItem, 'grade' | 'feedback'>>) => {
    setItems((prev) => prev.map((it) => (it.userId === userId ? { ...it, ...patch } : it)));
  };

  const selectedItems = items.filter((it) => selectedIds.has(it.userId));

  return (
    <div className={`grade-approval-card status-${approval.status}`}>
      <div className="grade-approval-header">
        <strong>
          {approval.status === 'published'
            ? t('approval.published')
            : approval.status === 'cancelled'
              ? t('approval.cancelled')
              : approval.status === 'partial_error'
                ? t('approval.partialError')
                : t('approval.reviewTitle', { count: items.length })}
        </strong>
        {approval.assignmentName && (
          <span className="grade-approval-sub">{approval.assignmentName}</span>
        )}
        {approval.model && (
          <span className="grade-model-badge" title={t('approval.modelTitle')}>
            🤖 {approval.model}
          </span>
        )}
      </div>

      {approval.resultSummary && (
        <div className="grade-approval-summary">{approval.resultSummary}</div>
      )}

      {approval.gradingWarning && (isPending || isPublishing) && (
        <div className="grade-approval-warning" role="alert">
          ⚠️ {approval.gradingWarning}
        </div>
      )}

      {moodleBaseUrl &&
        approval.cmid &&
        (Boolean(approval.gradingWarning) || approval.status === 'partial_error') && (
          <div className="grade-approval-moodle-links">
            <a
              href={`${moodleBaseUrl.replace(/\/+$/, '')}/course/modedit.php?update=${approval.cmid}`}
              target="_blank"
              rel="noopener noreferrer"
              className="grade-approval-link-btn"
            >
              {t('approval.openMoodleSettings')}
            </a>
            <a
              href={`${moodleBaseUrl.replace(/\/+$/, '')}/mod/assign/view.php?id=${approval.cmid}&action=grader`}
              target="_blank"
              rel="noopener noreferrer"
              className="grade-approval-link-btn"
            >
              {t('approval.openMoodleGrader')}
            </a>
          </div>
        )}

      {(isPending || isPublishing) && (
        <>
          <div className="grade-approval-list">
            {items.map((it) => {
              const checked = selectedIds.has(it.userId);
              const expanded = expandedFeedbackIds.has(it.userId);
              return (
                <div key={it.userId} className={`grade-approval-item ${checked ? '' : 'unchecked'}`}>
                  <div className="grade-approval-row">
                    <label className="grade-approval-student">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isPublishing}
                        onChange={() => toggleSelect(it.userId)}
                      />
                      <span>{it.studentName}</span>
                      {it.needsManualReview && (
                        <span
                          className="grade-manual-review-pill"
                          title={t('approval.manualReviewTitle')}
                        >
                          ⚠️ {t('approval.manualReviewBadge')}
                        </span>
                      )}
                      {it.confidence && !it.needsManualReview && (
                        <span
                          className={`grade-confidence-pill conf-${it.confidence}`}
                          title={t('approval.confidenceTitle', { level: it.confidence })}
                        >
                          {it.confidence === 'high'
                            ? t('approval.confHigh')
                            : it.confidence === 'medium'
                              ? t('approval.confMedium')
                              : t('approval.confLow')}
                        </span>
                      )}
                    </label>
                    <div className="grade-approval-score">
                      <input
                        type="number"
                        step="0.25"
                        min={0}
                        max={it.maxGrade}
                        value={it.grade}
                        disabled={isPublishing || !checked}
                        aria-label={t('approval.gradeAria', { name: it.studentName })}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          updateItem(it.userId, { grade: Number.isNaN(val) ? 0 : val });
                        }}
                      />
                      <span>/ {it.maxGrade}</span>
                      {onDiscardDrafts && (
                        <button
                          type="button"
                          className="grade-discard-one-btn"
                          disabled={isPublishing}
                          title={t('approval.discardOneTitle', { name: it.studentName })}
                          aria-label={t('approval.discardOneTitle', { name: it.studentName })}
                          onClick={() => handleDiscardItems([it])}
                        >
                          🗑️
                        </button>
                      )}
                    </div>
                  </div>

                  {it.validationWarnings && it.validationWarnings.length > 0 && (
                    <div className="grade-approval-item-warnings" role="note">
                      {it.validationWarnings.map((w, idx) => (
                        <div key={idx}>⚠️ {w}</div>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    className="grade-approval-toggle-fb"
                    onClick={() => toggleExpand(it.userId)}
                  >
                    {it.criteriaBreakdown && it.criteriaBreakdown.length > 0
                      ? expanded
                        ? t('approval.hideRubricAndFeedback')
                        : t('approval.showRubricAndFeedback')
                      : expanded
                        ? t('approval.hideFeedback')
                        : t('approval.showFeedback')}
                  </button>

                  {expanded && (
                    <>
                      {it.criteriaBreakdown && it.criteriaBreakdown.length > 0 && (
                        <div className="grade-approval-breakdown">
                          <div className="grade-approval-breakdown-title">
                            {t('approval.rubricBreakdownTitle')}
                          </div>
                          <ul className="grade-approval-breakdown-list">
                            {it.criteriaBreakdown.map((c, idx) => (
                              <li key={`${c.criterion}-${idx}`} className="grade-approval-breakdown-row">
                                <div className="grade-approval-breakdown-head">
                                  <span className="grade-approval-breakdown-name">{c.criterion}</span>
                                  <span className="grade-approval-breakdown-score">
                                    {c.points} / {c.maxPoints}
                                  </span>
                                </div>
                                {c.reason && (
                                  <div className="grade-approval-breakdown-reason">{c.reason}</div>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {(!it.criteriaBreakdown || it.criteriaBreakdown.length === 0) && it.summary && (
                        <div className="grade-approval-item-summary">{it.summary}</div>
                      )}
                      <textarea
                        className="grade-approval-feedback"
                        rows={it.criteriaBreakdown && it.criteriaBreakdown.length > 0 ? 5 : 3}
                        value={it.feedback}
                        disabled={isPublishing || !checked}
                        aria-label={t('approval.feedbackAria', { name: it.studentName })}
                        onChange={(e) => updateItem(it.userId, { feedback: e.target.value })}
                      />
                    </>
                  )}
                </div>
              );
            })}
          </div>

          <div className="grade-approval-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={isPublishing || selectedItems.length === 0}
              onClick={() => onApprove(approval.id, selectedItems)}
            >
              {isPublishing
                ? t('approval.publishing')
                : t('approval.publish', { count: selectedItems.length })}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={isPublishing}
              onClick={() => onCancel(approval.id)}
            >
              {t('approval.cancel')}
            </button>
            {onDiscardDrafts && selectedItems.length > 0 && (
              <button
                type="button"
                className={`btn-secondary grade-discard-btn ${confirmDiscard ? 'confirming' : ''}`}
                disabled={isPublishing}
                onClick={() => {
                  if (!confirmDiscard) {
                    setConfirmDiscard(true);
                  } else {
                    handleDiscardItems(selectedItems);
                  }
                }}
              >
                {confirmDiscard
                  ? t('approval.confirmDiscardSelected', { count: selectedItems.length })
                  : t('approval.discardSelected', { count: selectedItems.length })}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
};
