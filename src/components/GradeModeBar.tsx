import React from 'react';
import type { EnabledCourseRef } from '../types/moodle';
import { useI18n } from '../i18n/useI18n';

interface GradeModeBarProps {
  enabledCourses?: EnabledCourseRef[];
  activeCourseId?: number | null;
  onChangeActiveCourse?: (courseId: number | null) => void;
  onManageCourses?: () => void;
}

export const GradeModeBar: React.FC<GradeModeBarProps> = ({
  enabledCourses = [],
  activeCourseId = null,
  onChangeActiveCourse,
  onManageCourses,
}) => {
  const { t } = useI18n();
  if (!onChangeActiveCourse) return null;

  return (
    <div className="grade-mode-wrapper">
      <div className="course-scope-row">
        <span className="grade-mode-label">{t('courseBar.label')}</span>
        {enabledCourses.length > 0 ? (
          <>
            <select
              aria-label={t('courseBar.aria')}
              className="course-scope-select"
              value={activeCourseId ? String(activeCourseId) : ''}
              onChange={(e) => {
                const val = e.target.value;
                onChangeActiveCourse(val ? Number(val) : null);
              }}
            >
              <option value="">{t('courseBar.allEnabled', { count: enabledCourses.length })}</option>
              {enabledCourses.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  🎯 {c.name}
                </option>
              ))}
            </select>
            {onManageCourses && (
              <button
                type="button"
                className="course-manage-btn"
                onClick={onManageCourses}
                title={t('courseBar.manageTitle')}
              >
                📚
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            className="course-setup-btn"
            onClick={onManageCourses}
          >
            {t('courseBar.setupBtn')}
          </button>
        )}
      </div>
    </div>
  );
};
