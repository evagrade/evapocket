import React, { useMemo, useState } from 'react';
import type {
  MissingSubmissionStudentItem,
  MissingSubmissionTaskRef,
  MissingSubmissionsAttachment,
} from '../types/conversation';
import { MissingTaskFilterStore } from '../services/storage/missingTaskFilterStore';
import { useI18n } from '../i18n/useI18n';

interface MissingSubmissionsCardProps {
  data: MissingSubmissionsAttachment;
  disabled?: boolean;
  onSendPrompt: (prompt: string) => void;
}

const DEFAULT_VISIBLE_STUDENTS = 8;

function deriveTaskList(data: MissingSubmissionsAttachment): MissingSubmissionTaskRef[] {
  if (data.allTasks && data.allTasks.length > 0) return data.allTasks;
  const byId = new Map<number, MissingSubmissionTaskRef>();
  for (const st of data.students) {
    for (const tk of st.missingTasks) {
      if (!byId.has(tk.id)) {
        byId.set(tk.id, { id: tk.id, name: tk.name });
      }
    }
  }
  return Array.from(byId.values());
}

export const MissingSubmissionsCard: React.FC<MissingSubmissionsCardProps> = ({
  data,
  disabled = false,
  onSendPrompt,
}) => {
  const { t } = useI18n();
  const [expandedUserId, setExpandedUserId] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [, setFilterVersion] = useState(0);

  const isSingleTask = Boolean(data.assignmentId && data.taskName);
  const allTasks = useMemo(() => deriveTaskList(data), [data]);

  const ignoredTaskIds = new Set<number>();
  if (!isSingleTask) {
    for (const tk of allTasks) {
      if (MissingTaskFilterStore.isIgnored(tk.id, Boolean(tk.restricted))) {
        ignoredTaskIds.add(tk.id);
      }
    }
  }

  const excludedTasksCount = ignoredTaskIds.size;
  const includedTasksCount = Math.max(0, allTasks.length - excludedTasksCount);

  const filteredStudents: MissingSubmissionStudentItem[] = isSingleTask
    ? data.students
    : data.students
        .map((st) => ({
          ...st,
          missingTasks: st.missingTasks.filter((tk) => !ignoredTaskIds.has(tk.id)),
        }))
        .filter((st) => st.missingTasks.length > 0)
        .sort(
          (a, b) =>
            b.missingTasks.length - a.missingTasks.length ||
            a.studentName.localeCompare(b.studentName, 'es')
        );

  const visibleStudents = showAll
    ? filteredStudents
    : filteredStudents.slice(0, DEFAULT_VISIBLE_STUDENTS);
  const hasMore = filteredStudents.length > DEFAULT_VISIBLE_STUDENTS;

  const handleToggleTask = (task: MissingSubmissionTaskRef) => {
    const currentlyIgnored = ignoredTaskIds.has(task.id);
    MissingTaskFilterStore.setIgnored(task.id, !currentlyIgnored, Boolean(task.restricted));
    setFilterVersion((v) => v + 1);
  };

  const handleIgnoreTaskById = (taskId: number) => {
    const ref = allTasks.find((tk) => tk.id === taskId);
    MissingTaskFilterStore.setIgnored(taskId, true, Boolean(ref?.restricted));
    setFilterVersion((v) => v + 1);
  };

  const handleRemindAll = () => {
    if (isSingleTask && data.assignmentId && data.taskName) {
      onSendPrompt(
        `Prepara un recordatorio masivo para los alumnos que faltan por entregar la tarea "${data.taskName}" (curso ID: ${data.courseId}, tarea ID: ${data.assignmentId}).`
      );
      return;
    }
    const excludedNames = allTasks
      .filter((tk) => ignoredTaskIds.has(tk.id))
      .map((tk) => tk.name);
    const excludeClause =
      excludedNames.length > 0
        ? ` Ignora estas tareas excluidas: ${excludedNames.join(', ')}.`
        : '';
    onSendPrompt(
      `Prepara un recordatorio masivo para los alumnos con entregas pendientes del curso "${data.courseName}" (curso ID: ${data.courseId}) para revisar antes de enviar.${excludeClause}`
    );
  };

  const handleRemindStudent = (student: MissingSubmissionStudentItem) => {
    if (isSingleTask && data.assignmentId && data.taskName) {
      onSendPrompt(
        `Prepara un recordatorio para "${student.studentName}" (alumno ID: ${student.userId}) sobre la entrega pendiente de la tarea "${data.taskName}" (curso ID: ${data.courseId}, tarea ID: ${data.assignmentId}).`
      );
      return;
    }
    const taskPreview = student.missingTasks
      .slice(0, 5)
      .map((tk) => tk.name)
      .join(', ');
    onSendPrompt(
      `Prepara un recordatorio para "${student.studentName}" (alumno ID: ${student.userId}) en el curso "${data.courseName}" (curso ID: ${data.courseId}) recordándole sus ${student.missingTasks.length} tareas pendientes (${taskPreview}).`
    );
  };

  return (
    <div className="missing-card" role="region" aria-label={t('missing.aria')}>
      <div className="missing-card-header">
        <div className="missing-card-title-wrap">
          <strong>{isSingleTask ? data.taskName : data.courseName || t('missing.aria')}</strong>
          <span className="missing-card-sub">
            {filteredStudents.length} / {data.totalStudents}
            {!isSingleTask &&
              ` · ${
                includedTasksCount === 1
                  ? t('missing.taskOne')
                  : t('missing.taskMany', { count: includedTasksCount })
              }`}
          </span>
        </div>
        <div className="missing-card-header-actions">
          {!isSingleTask && allTasks.length > 1 && (
            <button
              type="button"
              className={`task-filter-btn ${isFilterOpen || excludedTasksCount > 0 ? 'active' : ''}`}
              aria-expanded={isFilterOpen}
              onClick={() => setIsFilterOpen((v) => !v)}
            >
              {excludedTasksCount > 0
                ? t('missing.filterTasksExcluded', { count: excludedTasksCount })
                : t('missing.filterTasks')}
            </button>
          )}
          <button
            type="button"
            className="task-action-btn primary"
            disabled={disabled || filteredStudents.length === 0}
            onClick={handleRemindAll}
          >
            {t('missing.remindAll')}
          </button>
        </div>
      </div>

      {isFilterOpen && !isSingleTask && (
        <div className="missing-filter-panel">
          {allTasks.map((tk) => {
            const isIncluded = !ignoredTaskIds.has(tk.id);
            return (
              <label key={tk.id} className="missing-filter-row">
                <input
                  type="checkbox"
                  checked={isIncluded}
                  onChange={() => handleToggleTask(tk)}
                />
                <span className={`missing-filter-name ${!isIncluded ? 'excluded' : ''}`}>
                  {tk.name}
                </span>
                {tk.restricted && (
                  <span className="missing-restricted-tag">{t('missing.restrictedTag')}</span>
                )}
              </label>
            );
          })}
        </div>
      )}

      {filteredStudents.length === 0 ? (
        <div className="missing-empty-state">{t('missing.allUpToDateFiltered')}</div>
      ) : (
        <div className="missing-card-list">
          {visibleStudents.map((student) => {
            const isExpanded = !isSingleTask && expandedUserId === student.userId;
            const singleStatus = isSingleTask ? student.missingTasks[0]?.status : undefined;
            const countLabel = isSingleTask
              ? singleStatus === 'draft'
                ? t('missing.draftStatus')
                : t('missing.notSubmitted')
              : student.missingTasks.length === 1
                ? t('missing.taskOne')
                : t('missing.taskMany', { count: student.missingTasks.length });

            return (
              <div key={student.userId} className="missing-student-item">
                <div className="missing-student-row">
                  <button
                    type="button"
                    className={`missing-student-toggle ${isSingleTask ? 'static' : ''}`}
                    disabled={isSingleTask}
                    aria-expanded={!isSingleTask ? isExpanded : undefined}
                    onClick={() =>
                      !isSingleTask &&
                      setExpandedUserId((prev) =>
                        prev === student.userId ? null : student.userId
                      )
                    }
                  >
                    {!isSingleTask && (
                      <span className="missing-chevron" aria-hidden="true">
                        {isExpanded ? '▾' : '▸'}
                      </span>
                    )}
                    <span className="missing-student-name">{student.studentName}</span>
                    <span
                      className={`missing-count-badge ${
                        student.missingTasks.length >= 4 ? 'high' : ''
                      }`}
                    >
                      {countLabel}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="missing-remind-one-btn"
                    disabled={disabled}
                    title={t('missing.remindStudentTitle', { name: student.studentName })}
                    aria-label={t('missing.remindStudentTitle', { name: student.studentName })}
                    onClick={() => handleRemindStudent(student)}
                  >
                    ✉️
                  </button>
                </div>

                {isExpanded && (
                  <ul className="missing-student-tasks">
                    {student.missingTasks.map((tk) => (
                      <li key={tk.id} className="missing-student-task-row">
                        <span className="missing-student-task-name">
                          {tk.name}
                          {tk.status === 'draft' && (
                            <span className="missing-draft-tag">({t('missing.draftStatus')})</span>
                          )}
                        </span>
                        <button
                          type="button"
                          className="missing-ignore-task-btn"
                          title={t('missing.ignoreTaskTitle')}
                          aria-label={`${t('missing.ignoreTaskTitle')}: ${tk.name}`}
                          onClick={() => handleIgnoreTaskById(tk.id)}
                        >
                          🙈
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}

      {hasMore && (
        <button
          type="button"
          className="missing-show-more-btn"
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll
            ? t('missing.showLess')
            : t('missing.showAll', { count: filteredStudents.length })}
        </button>
      )}
    </div>
  );
};
