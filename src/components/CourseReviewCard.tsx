import React from 'react';
import type { CourseReviewAction, CourseReviewAttachment } from '../types/conversation';
import { useI18n } from '../i18n/useI18n';

interface CourseReviewCardProps {
  review: CourseReviewAttachment;
  disabled?: boolean;
  onSendPrompt: (prompt: string) => void;
  onPrefillPrompt?: (prompt: string) => void;
}

export const CourseReviewCard: React.FC<CourseReviewCardProps> = ({
  review,
  disabled = false,
  onSendPrompt,
  onPrefillPrompt,
}) => {
  const { t } = useI18n();

  const handleAction = (action: CourseReviewAction) => {
    if (action.mode === 'prefill') {
      (onPrefillPrompt ?? onSendPrompt)(action.prompt);
    } else {
      onSendPrompt(action.prompt);
    }
  };

  return (
    <div className="course-review-card" role="region" aria-label={t('courseReview.aria')}>
      <div className="course-review-header">
        {review.courseName && <strong className="course-review-title">{review.courseName}</strong>}
        {review.metrics.length > 0 && (
          <div className="course-review-metrics">
            {review.metrics.map((m, idx) => (
              <span
                key={`${m.label}-${idx}`}
                className={`course-review-metric tone-${m.tone ?? 'neutral'}`}
              >
                {m.label}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="course-review-section-label">{t('courseReview.nextSteps')}</div>
      <div className="course-review-actions">
        {review.actions.map((action) => (
          <button
            key={action.id}
            type="button"
            className={`course-review-action-btn ${action.emphasis === 'primary' ? 'primary' : ''}`}
            disabled={disabled}
            onClick={() => handleAction(action)}
          >
            <span>{action.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
