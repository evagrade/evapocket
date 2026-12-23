import React, { useState } from 'react';
import type { GradebookAuditAttachment, GradebookAuditIssue } from '../types/conversation';
import { useI18n } from '../i18n/useI18n';

interface GradebookAuditCardProps {
  audit: GradebookAuditAttachment;
  disabled?: boolean;
  onSendPrompt: (prompt: string) => void;
  onPrefillPrompt?: (prompt: string) => void;
}

export const GradebookAuditCard: React.FC<GradebookAuditCardProps> = ({
  audit,
  disabled = false,
  onSendPrompt,
  onPrefillPrompt,
}) => {
  const { t } = useI18n();
  const [showTree, setShowTree] = useState(audit.categories.length <= 6);

  const nonInfoIssuesCount = audit.issues.filter((i) => i.severity !== 'info').length;
  const statusBadge = audit.healthy
    ? t('gradebookAudit.healthy')
    : nonInfoIssuesCount === 1
      ? t('gradebookAudit.warningOne')
      : t('gradebookAudit.warnings', { count: nonInfoIssuesCount });

  const handleIssueAction = (issue: GradebookAuditIssue) => {
    if (!issue.suggestedActionPrompt) return;
    if (issue.suggestedActionPrompt.trimEnd().endsWith(':')) {
      (onPrefillPrompt ?? onSendPrompt)(issue.suggestedActionPrompt);
    } else {
      onSendPrompt(issue.suggestedActionPrompt);
    }
  };

  return (
    <div className="gradebook-audit-card" role="region" aria-label={t('gradebookAudit.aria')}>
      <div className="gradebook-audit-header">
        <div className="gradebook-audit-title-wrap">
          <strong>
            {audit.courseName ? `${t('gradebookAudit.title')} · ${audit.courseName}` : t('gradebookAudit.title')}
          </strong>
          <span className="gradebook-audit-sub">
            {t('gradebookAudit.summary', {
              categories: audit.totalCategories,
              items: audit.totalItems,
            })}
          </span>
        </div>
        <span className={`gradebook-audit-badge ${audit.healthy ? 'healthy' : 'warning'}`}>
          {statusBadge}
        </span>
      </div>

      {audit.issues.length > 0 && (
        <div className="gradebook-audit-issues">
          {audit.issues.map((issue) => (
            <div key={issue.id} className={`gradebook-audit-issue severity-${issue.severity}`}>
              <div className="gradebook-audit-issue-title">
                {issue.severity === 'error' ? '❌' : issue.severity === 'warning' ? '⚠️' : 'ℹ️'}{' '}
                <strong>{issue.title}</strong>
              </div>
              <p className="gradebook-audit-issue-detail">{issue.detail}</p>
              {issue.suggestedActionLabel && issue.suggestedActionPrompt && (
                <button
                  type="button"
                  className="task-action-btn"
                  disabled={disabled}
                  onClick={() => handleIssueAction(issue)}
                >
                  {issue.suggestedActionLabel}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {audit.categories.length > 0 && (
        <div className="gradebook-audit-tree-wrap">
          <button
            type="button"
            className="task-filter-btn"
            onClick={() => setShowTree((v) => !v)}
          >
            {showTree
              ? t('gradebookAudit.treeHide')
              : t('gradebookAudit.treeToggle', { count: audit.categories.length })}
          </button>

          {showTree && (
            <ul className="gradebook-audit-tree">
              {audit.categories.map((cat) => (
                <li
                  key={cat.id}
                  className="gradebook-audit-node"
                  style={{ paddingLeft: `${cat.depth * 14 + 8}px` }}
                >
                  <span className="gradebook-audit-node-name">
                    {cat.isCourseRoot ? '📚' : '📁'} {cat.name}
                  </span>
                  <span className="gradebook-audit-node-meta">
                    {typeof cat.weight === 'number' && cat.weight > 0 && (
                      <span className="gradebook-audit-pill">{cat.weight}%</span>
                    )}
                    {cat.aggregation && (
                      <span className="gradebook-audit-pill subtle">{cat.aggregation}</span>
                    )}
                    <span className="gradebook-audit-pill subtle">
                      {cat.itemCount} {cat.itemCount === 1 ? 'ítem' : 'ítems'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="course-review-actions">
        <button
          type="button"
          className={`course-review-action-btn ${!audit.healthy ? 'primary' : ''}`}
          disabled={disabled}
          onClick={() =>
            (onPrefillPrompt ?? onSendPrompt)(
              'Diseña o ajusta las categorías, agregación y pesos del libro de calificaciones de este curso (puedo adjuntar la programación con 📎): '
            )
          }
        >
          {t('gradebookAudit.designBtn')}
        </button>
        <button
          type="button"
          className="course-review-action-btn"
          disabled={disabled}
          onClick={() =>
            onSendPrompt('Muéstrame el resumen de calificaciones, medias y aprobados de este curso.')
          }
        >
          {t('gradebookAudit.gradesBtn')}
        </button>
      </div>
    </div>
  );
};
