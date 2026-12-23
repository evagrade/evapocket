import React from 'react';
import type {
  PendingGradingListAttachment,
  PendingGradingStudentItem,
} from '../types/conversation';
import { useI18n } from '../i18n/useI18n';

interface PendingGradingListCardProps {
  list: PendingGradingListAttachment;
  onSendPrompt: (prompt: string) => void;
  disabled?: boolean;
  activeQueueStatus?: 'queued' | 'running';
}

function formatSubmittedDate(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

export const PendingGradingListCard: React.FC<PendingGradingListCardProps> = ({
  list,
  onSendPrompt,
  disabled = false,
  activeQueueStatus,
}) => {
  const { t, language } = useI18n();
  const isInQueue = Boolean(activeQueueStatus);
  const locale = language === 'en' ? 'en-US' : language === 'ca' ? 'ca-ES' : 'es-ES';
  const ref = `curso ID: ${list.courseId}, tarea ID: ${list.assignmentId}`;

  const handleGradeSingle = (student: PendingGradingStudentItem) => {
    onSendPrompt(
      `Evalúa en borrador la entrega de "${student.studentName}" (alumno ID: ${student.userId}) en la tarea "${list.taskName}" (${ref}).`
    );
  };

  const handleGradeAll = () => {
    if (list.hasRubric) {
      onSendPrompt(
        `Evalúa en borrador las entregas pendientes de la tarea "${list.taskName}" (${ref}) aplicando su rúbrica guardada.`
      );
    } else {
      onSendPrompt(
        `Evalúa en borrador las entregas pendientes de la tarea "${list.taskName}" (${ref}).`
      );
    }
  };

  return (
    <div
      className="pending-grading-card"
      role="region"
      aria-label={t('pendingGrading.aria', { task: list.taskName })}
    >
      <div className="pending-grading-header">
        <div className="pending-grading-title-wrap">
          <strong>{list.taskName}</strong>
          <span className="pending-grading-sub">
            {t('tasks.pendingCount', { count: list.students.length })}
          </span>
        </div>
        {list.students.length > 1 && (
          <button
            type="button"
            className="task-action-btn primary"
            disabled={disabled || isInQueue}
            onClick={handleGradeAll}
          >
            {activeQueueStatus === 'running'
              ? t('queue.btnRunning')
              : activeQueueStatus === 'queued'
                ? t('queue.btnQueued')
                : t('pendingGrading.gradeAll', { count: list.students.length })}
          </button>
        )}
      </div>

      {list.feasibilityWarning && (
        <div className="grade-approval-warning" role="alert">
          ⚠️ {list.feasibilityWarning}
        </div>
      )}

      <div className="pending-grading-list">
        {list.students.map((student) => {
          const dateLabel = formatSubmittedDate(student.submittedAt, locale);
          return (
            <div key={student.userId} className="pending-grading-row">
              <div className="pending-grading-info">
                <span className="pending-grading-name">{student.studentName}</span>
                <span className="pending-grading-meta">
                  {dateLabel && <span>📅 {dateLabel}</span>}
                  {(student.fileCount ?? 0) > 0 && (
                    <span>
                      📎{' '}
                      {student.fileCount === 1
                        ? t('pendingGrading.fileOne')
                        : t('pendingGrading.fileMany', { count: student.fileCount ?? 0 })}
                    </span>
                  )}
                  {student.hasOnlineText && <span>📝 {t('pendingGrading.onlineText')}</span>}
                </span>
              </div>
              <button
                type="button"
                className="task-action-btn primary"
                disabled={disabled || isInQueue}
                onClick={() => handleGradeSingle(student)}
              >
                {activeQueueStatus === 'running'
                  ? t('queue.btnRunning')
                  : activeQueueStatus === 'queued'
                    ? t('queue.btnQueued')
                    : t('tasks.gradeBtn')}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
