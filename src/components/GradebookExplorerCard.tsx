import React, { useState } from 'react';
import type { GradebookExplorerAttachment } from '../types/conversation';
import { useI18n } from '../i18n/useI18n';

interface GradebookExplorerCardProps {
  explorer: GradebookExplorerAttachment;
  disabled?: boolean;
  onSendPrompt: (prompt: string) => void;
}

const DEFAULT_VISIBLE = 10;

export const GradebookExplorerCard: React.FC<GradebookExplorerCardProps> = ({
  explorer,
  disabled = false,
  onSendPrompt,
}) => {
  const { t } = useI18n();
  const [selectedCatId, setSelectedCatId] = useState<string>(
    explorer.categories[0]?.id ?? 'course_total'
  );
  const [onlyAtRisk, setOnlyAtRisk] = useState(false);
  const [sortBy, setSortBy] = useState<'score' | 'alpha'>('score');
  const [expandedUserId, setExpandedUserId] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);

  const selectedCategory =
    explorer.categories.find((c) => c.id === selectedCatId) || explorer.categories[0];

  if (!selectedCategory) return null;

  const baseStudents =
    onlyAtRisk && selectedCategory.atRiskCount > 0
      ? selectedCategory.students.filter((s) => s.scoreOn10 !== null && s.scoreOn10 < 5)
      : selectedCategory.students;

  const sortedStudents = [...baseStudents].sort((a, b) => {
    if (sortBy === 'alpha') {
      return a.studentName.localeCompare(b.studentName, 'es');
    }
    const sa = a.scoreOn10 ?? 999;
    const sb = b.scoreOn10 ?? 999;
    if (sa !== sb) return sa - sb;
    return a.studentName.localeCompare(b.studentName, 'es');
  });

  const visibleStudents = showAll ? sortedStudents : sortedStudents.slice(0, DEFAULT_VISIBLE);
  const hasMore = sortedStudents.length > DEFAULT_VISIBLE;

  return (
    <div className="gradebook-explorer-card" role="region" aria-label={t('gradebookExplorer.aria')}>
      <div className="gradebook-explorer-header">
        <strong>
          {explorer.courseName
            ? `${t('gradebookExplorer.title')} · ${explorer.courseName}`
            : t('gradebookExplorer.title')}
        </strong>
        <button
          type="button"
          className="task-filter-btn"
          disabled={disabled}
          onClick={() =>
            onSendPrompt(
              'Audita el libro de calificaciones de este curso y revisa categorías, agregaciones y pesos.'
            )
          }
        >
          {t('gradebookExplorer.auditBtn')}
        </button>
      </div>

      {explorer.categories.length > 1 && (
        <div className="gradebook-explorer-tree" role="tablist">
          {explorer.categories.map((cat) => {
            const depth = cat.depth ?? 0;
            const isSelected = cat.id === selectedCategory.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`gradebook-tree-cat-btn ${isSelected ? 'active' : ''}`}
                style={{ paddingLeft: `${depth * 14 + 10}px` }}
                onClick={() => {
                  setSelectedCatId(cat.id);
                  setOnlyAtRisk(false);
                  setExpandedUserId(null);
                }}
              >
                <span className="gradebook-tree-cat-name">
                  {depth === 0 ? '📚' : depth === 1 ? '📁' : '↳'} {cat.name}
                </span>
                <span className="gradebook-tree-cat-meta">
                  {typeof cat.weight === 'number' && (
                    <span className="gradebook-tree-badge">{cat.weight}%</span>
                  )}
                  {cat.aggregation && (
                    <span className="gradebook-tree-badge subtle">{cat.aggregation}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="course-review-metrics">
        {selectedCategory.aggregation && (
          <span className="course-review-metric tone-neutral">
            ⚙️ {selectedCategory.aggregation}
          </span>
        )}
        {selectedCategory.averageOn10 !== null && (
          <span className="course-review-metric tone-neutral">
            {t('gradebookExplorer.avg', { value: `${selectedCategory.averageOn10.toFixed(1)}/10` })}
          </span>
        )}
        {selectedCategory.passRatePct !== null && (
          <span
            className={`course-review-metric ${
              selectedCategory.passRatePct >= 70 ? 'tone-success' : 'tone-warning'
            }`}
          >
            {t('gradebookExplorer.passRate', { value: selectedCategory.passRatePct })}
          </span>
        )}
        {selectedCategory.atRiskCount > 0 && (
          <span className="course-review-metric tone-warning">
            {t('gradebookExplorer.atRisk', { count: selectedCategory.atRiskCount })}
          </span>
        )}
      </div>

      <div className="gradebook-explorer-controls">
        {selectedCategory.atRiskCount > 0 && (
          <button
            type="button"
            className={`task-filter-btn ${onlyAtRisk ? 'active' : ''}`}
            onClick={() => setOnlyAtRisk((v) => !v)}
          >
            {t('gradebookExplorer.onlyAtRisk', { count: selectedCategory.atRiskCount })}
          </button>
        )}
        <button
          type="button"
          className="task-filter-btn"
          onClick={() => setSortBy((s) => (s === 'score' ? 'alpha' : 'score'))}
        >
          {sortBy === 'score' ? t('gradebookExplorer.sortAlpha') : t('gradebookExplorer.sortScore')}
        </button>
      </div>

      <div className="missing-card-list">
        {visibleStudents.map((student) => {
          const hasItems = student.items.length > 0;
          const isExpanded = hasItems && expandedUserId === student.userId;
          const scoreTone =
            student.scoreOn10 === null
              ? 'empty'
              : student.scoreOn10 < 5
                ? 'risk'
                : student.scoreOn10 >= 7
                  ? 'good'
                  : 'ok';

          return (
            <div key={student.userId} className="missing-student-item">
              <div className="missing-student-row">
                <button
                  type="button"
                  className={`missing-student-toggle ${!hasItems ? 'static' : ''}`}
                  disabled={!hasItems}
                  aria-expanded={hasItems ? isExpanded : undefined}
                  onClick={() =>
                    hasItems &&
                    setExpandedUserId((prev) => (prev === student.userId ? null : student.userId))
                  }
                >
                  {hasItems && (
                    <span className="missing-chevron" aria-hidden="true">
                      {isExpanded ? '▾' : '▸'}
                    </span>
                  )}
                  <span className="missing-student-name">{student.studentName}</span>
                  <span className={`gradebook-score-pill tone-${scoreTone}`}>
                    {student.scoreOn10 !== null
                      ? student.scoreOn10.toFixed(1)
                      : t('gradebookExplorer.noGrade')}
                  </span>
                </button>
              </div>

              {isExpanded && (
                <ul className="missing-student-tasks">
                  {student.items.map((item) => (
                    <li key={item.id} className="missing-student-task-row">
                      <span className="missing-student-task-name">{item.name}</span>
                      <span className="gradebook-item-score">
                        {item.grade !== null
                          ? `${item.grade}/${item.maxGrade}`
                          : t('gradebookExplorer.noGrade')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {hasMore && (
        <button
          type="button"
          className="missing-show-more-btn"
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll
            ? t('missing.showLess')
            : t('missing.showAll', { count: sortedStudents.length })}
        </button>
      )}
    </div>
  );
};
