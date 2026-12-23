import React, { useMemo, useState } from 'react';
import type {
  BlueprintItemKind,
  CourseBlueprintSection,
  PendingCourseBlueprint,
} from '../types/courseBlueprint';
import { useI18n } from '../i18n/useI18n';

interface CoursePlanCardProps {
  blueprint: PendingCourseBlueprint;
  canPublishDirectly: boolean;
  onBuild: (blueprintId: string, edited: PendingCourseBlueprint) => Promise<void>;
  onCancel: (blueprintId: string) => void;
  onStop?: (blueprintId: string) => void;
}

const KIND_ICON: Record<BlueprintItemKind, string> = {
  page: '📄',
  assignment: '📝',
  url: '🔗',
  forum: '💬',
  label: '🏷️',
  quiz: '❓',
  file: '📎',
};

export const CoursePlanCard: React.FC<CoursePlanCardProps> = ({
  blueprint,
  canPublishDirectly,
  onBuild,
  onCancel,
  onStop,
}) => {
  const { t } = useI18n();
  const [sections, setSections] = useState<CourseBlueprintSection[]>(blueprint.sections);

  const isEditable = blueprint.status === 'pending' || blueprint.status === 'partial_error';
  const isBuilding = blueprint.status === 'building';

  const stats = useMemo(() => {
    const enabledSecs = sections.filter((s) => s.enabled);
    const enabledItems = enabledSecs.reduce(
      (sum, s) => sum + s.items.filter((i) => i.enabled).length,
      0
    );
    return { sectionsCount: enabledSecs.length, itemsCount: enabledItems };
  }, [sections]);

  const toggleSection = (tempId: string) => {
    setSections((prev) =>
      prev.map((s) => (s.tempId === tempId ? { ...s, enabled: !s.enabled } : s))
    );
  };

  const renameSection = (tempId: string, title: string) => {
    setSections((prev) =>
      prev.map((s) => (s.tempId === tempId ? { ...s, title } : s))
    );
  };

  const toggleItem = (secId: string, itemId: string) => {
    setSections((prev) =>
      prev.map((s) =>
        s.tempId === secId
          ? {
              ...s,
              items: s.items.map((it) =>
                it.tempId === itemId ? { ...it, enabled: !it.enabled } : it
              ),
            }
          : s
      )
    );
  };

  const renameItem = (secId: string, itemId: string, title: string) => {
    setSections((prev) =>
      prev.map((s) =>
        s.tempId === secId
          ? {
              ...s,
              items: s.items.map((it) => (it.tempId === itemId ? { ...it, title } : it)),
            }
          : s
      )
    );
  };

  const heading =
    blueprint.status === 'completed'
      ? t('blueprint.completed')
      : blueprint.status === 'cancelled'
        ? t('blueprint.cancelled')
        : blueprint.status === 'partial_error'
          ? t('blueprint.partialError')
          : t('blueprint.draftTitle');

  const progressPct =
    blueprint.progress && blueprint.progress.total > 0
      ? Math.round((blueprint.progress.current / blueprint.progress.total) * 100)
      : 0;

  return (
    <div className={`content-publish-card course-plan-card status-${blueprint.status}`}>
      <div className="content-publish-header">
        <strong>{heading}</strong>
        <span className="grade-approval-sub">
          {blueprint.courseName ? `${blueprint.courseName} · ` : ''}
          {blueprint.title}
        </span>
      </div>

      {blueprint.resultSummary && (
        <div className="grade-approval-summary">{blueprint.resultSummary}</div>
      )}

      {isBuilding && blueprint.progress && (
        <div className="course-plan-progress">
          <div className="course-plan-progress-label">
            <span>
              {t('blueprint.buildingStep', {
                current: blueprint.progress.current,
                total: blueprint.progress.total,
              })}
            </span>
            <span>{progressPct}%</span>
          </div>
          <div className="progress-bar-container">
            <div className="progress-bar-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="course-plan-progress-item">{blueprint.progress.currentLabel}</div>
        </div>
      )}

      {(isEditable || isBuilding) && (
        <>
          <div className="course-plan-meta">
            <span>
              {t('blueprint.summaryCounts', {
                sections: stats.sectionsCount,
                items: stats.itemsCount,
              })}
            </span>
            {blueprint.courseFormat === 'weeks' && (
              <span className="course-plan-badge">{t('blueprint.weeklyBadge')}</span>
            )}
          </div>

          <div className="course-plan-tree">
            {sections.map((sec) => (
              <div
                key={sec.tempId}
                className={`course-plan-section ${sec.enabled ? '' : 'is-disabled'}`}
              >
                <div className="course-plan-section-head">
                  <input
                    type="checkbox"
                    checked={sec.enabled}
                    disabled={isBuilding}
                    aria-label={sec.title}
                    onChange={() => toggleSection(sec.tempId)}
                  />
                  <input
                    type="text"
                    className="form-input course-plan-title-input"
                    value={sec.title}
                    disabled={isBuilding || !sec.enabled || Boolean(sec.keepDefaultTitle)}
                    onChange={(e) => renameSection(sec.tempId, e.target.value)}
                  />
                  <span className="course-plan-sec-tag">
                    {sec.mode === 'edit' && typeof sec.targetSectionNumber === 'number'
                      ? `#${sec.targetSectionNumber}`
                      : '+'}
                  </span>
                </div>

                {sec.enabled && sec.items.length > 0 && (
                  <ul className="course-plan-items">
                    {sec.items.map((item) => (
                      <li
                        key={item.tempId}
                        className={`course-plan-item ${item.enabled ? '' : 'is-disabled'}`}
                      >
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          disabled={isBuilding}
                          aria-label={item.title}
                          onChange={() => toggleItem(sec.tempId, item.tempId)}
                        />
                        <span className="course-plan-item-icon">{KIND_ICON[item.kind]}</span>
                        <input
                          type="text"
                          className="form-input course-plan-item-input"
                          value={item.title}
                          disabled={isBuilding || !item.enabled}
                          onChange={(e) => renameItem(sec.tempId, item.tempId, e.target.value)}
                        />
                        {item.dueDateIso && (
                          <span className="course-plan-item-date">
                            {item.dueDateIso.slice(0, 10)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>

          {!canPublishDirectly && (
            <div className="grade-approval-item-summary">{t('content.webFallbackHint')}</div>
          )}

          <div className="grade-approval-actions">
            {canPublishDirectly && !isBuilding && (
              <button
                type="button"
                className="btn-primary"
                disabled={stats.sectionsCount === 0}
                onClick={() => onBuild(blueprint.id, { ...blueprint, sections })}
              >
                {blueprint.status === 'partial_error'
                  ? t('blueprint.retryBtn')
                  : t('blueprint.buildBtn')}
              </button>
            )}
            {isBuilding && onStop && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => onStop(blueprint.id)}
              >
                {t('blueprint.stopBtn')}
              </button>
            )}
            {!isBuilding && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => onCancel(blueprint.id)}
              >
                {t('approval.cancel')}
              </button>
            )}
          </div>
        </>
      )}

      {blueprint.results && blueprint.results.length > 0 && !isBuilding && (
        <ul className="course-plan-results">
          {blueprint.results.map((r) => (
            <li key={`${r.tempId}-${r.status}`} className={`course-plan-result is-${r.status}`}>
              <span>
                {r.status === 'created' ? '✅' : r.status === 'skipped_existing' ? '⏭️' : '❌'}{' '}
                {r.label}
              </span>
              {r.url && (
                <a href={r.url} target="_blank" rel="noopener noreferrer">
                  {t('content.openInMoodle')}
                </a>
              )}
              {r.error && <span className="course-plan-result-err">{r.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
