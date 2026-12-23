import React, { useState } from 'react';
import type { TaskListAttachment, TaskListCardItem } from '../types/conversation';
import { HiddenGradingTasksStore } from '../services/storage/hiddenGradingTasksStore';
import { useI18n } from '../i18n/useI18n';

interface TaskListCardProps {
  taskList: TaskListAttachment;
  disabled?: boolean;
  activeGradingAssignments?: ReadonlyMap<number, 'queued' | 'running'>;
  activeRubricAssignments?: ReadonlyMap<number, 'queued' | 'running'>;
  onSendPrompt: (prompt: string) => void;
  onPrefillPrompt?: (prompt: string) => void;
}

function formatDueDate(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(locale, { day: '2-digit', month: 'short' });
}

export const TaskListCard: React.FC<TaskListCardProps> = ({
  taskList,
  disabled = false,
  activeGradingAssignments,
  activeRubricAssignments,
  onSendPrompt,
}) => {
  const { t, language } = useI18n();
  const locale = language === 'en' ? 'en-US' : language === 'ca' ? 'ca-ES' : 'es-ES';
  const [viewMode, setViewMode] = useState<'pending' | 'all' | 'hidden'>('pending');
  const [expandedTaskId, setExpandedTaskId] = useState<number | null>(null);
  const [, setHiddenVersion] = useState(0);

  const hiddenTasks = taskList.tasks.filter((tk) => HiddenGradingTasksStore.isHidden(tk.id));
  const nonHiddenTasks = taskList.tasks.filter((tk) => !HiddenGradingTasksStore.isHidden(tk.id));
  const pendingTasks = nonHiddenTasks.filter((tk) => (tk.pendingToGrade ?? 0) > 0);

  const effectiveMode: 'pending' | 'all' | 'hidden' =
    viewMode === 'hidden' && hiddenTasks.length > 0
      ? 'hidden'
      : (viewMode === 'pending' || viewMode === 'hidden') && pendingTasks.length > 0
        ? 'pending'
        : nonHiddenTasks.length > 0
          ? 'all'
          : hiddenTasks.length > 0
            ? 'hidden'
            : 'all';

  const visibleTasks =
    effectiveMode === 'hidden'
      ? hiddenTasks
      : effectiveMode === 'pending'
        ? pendingTasks
        : nonHiddenTasks;

  const canToggleAllPending =
    pendingTasks.length > 0 && pendingTasks.length < nonHiddenTasks.length;

  const isPendingHeader =
    effectiveMode === 'pending' ||
    (effectiveMode === 'all' &&
      pendingTasks.length > 0 &&
      pendingTasks.length === nonHiddenTasks.length);

  const handleToggleHide = (task: TaskListCardItem) => {
    const currentlyHidden = HiddenGradingTasksStore.isHidden(task.id);
    HiddenGradingTasksStore.setHidden(task.id, !currentlyHidden);
    setExpandedTaskId(null);
    setHiddenVersion((v) => v + 1);
  };

  const handleGrade = (task: TaskListCardItem) => {
    const ref = `curso ID: ${task.courseId}, tarea ID: ${task.id}`;
    if (task.hasRubric) {
      onSendPrompt(
        `Evalúa en borrador las entregas pendientes de la tarea "${task.name}" (${ref}) aplicando su rúbrica guardada.`
      );
    } else {
      onSendPrompt(
        `Comprueba si la tarea "${task.name}" (${ref}) tiene rúbrica; si no tiene, genérala primero a partir del enunciado y muéstramela antes de corregir las entregas pendientes.`
      );
    }
  };

  const handleRubricAction = (task: TaskListCardItem) => {
    const ref = `curso ID: ${task.courseId}, tarea ID: ${task.id}`;
    if (task.hasRubric) {
      onSendPrompt(
        `Muéstrame la rúbrica guardada de la tarea "${task.name}" (${ref}) por si quiero ajustar algún criterio.`
      );
    } else {
      onSendPrompt(
        `Genera la rúbrica de la tarea "${task.name}" (${ref}) a partir de su enunciado y muéstramela para revisarla.`
      );
    }
  };

  const handleViewPendingToGrade = (task: TaskListCardItem) => {
    setExpandedTaskId(null);
    onSendPrompt(
      `¿Qué alumnos faltan por corregir en la tarea "${task.name}" (curso ID: ${task.courseId}, tarea ID: ${task.id})?`
    );
  };

  const handleWhoIsMissing = (task: TaskListCardItem) => {
    setExpandedTaskId(null);
    onSendPrompt(
      `¿Qué alumnos faltan por entregar la tarea "${task.name}" (curso ID: ${task.courseId}, tarea ID: ${task.id})?`
    );
  };

  const handleCheckSimilarity = (task: TaskListCardItem) => {
    setExpandedTaskId(null);
    onSendPrompt(
      `Comprueba si hay similitud o copias entre las entregas de la tarea "${task.name}" (curso ID: ${task.courseId}, tarea ID: ${task.id}).`
    );
  };

  const handleCalibrateModel = (task: TaskListCardItem) => {
    setExpandedTaskId(null);
    onSendPrompt(
      `Calibra el modelo de IA actual con entregas ya calificadas de la tarea "${task.name}" (curso ID: ${task.courseId}, tarea ID: ${task.id}) usando calibrate_grading_model.`
    );
  };

  return (
    <div className="task-list-card" role="region" aria-label={t('tasks.aria')}>
      <div className="task-list-header">
        <div className="task-list-title-wrap">
          <strong>
            {effectiveMode === 'hidden'
              ? t('tasks.titleHidden', { count: visibleTasks.length })
              : isPendingHeader
                ? t('tasks.titlePending', { count: visibleTasks.length })
                : t('tasks.title', { count: nonHiddenTasks.length })}
          </strong>
          {taskList.courseName && (
            <span className="task-list-sub">{taskList.courseName}</span>
          )}
        </div>
        <div className="task-list-header-actions">
          {(canToggleAllPending || (effectiveMode === 'hidden' && nonHiddenTasks.length > 0)) && (
            <button
              type="button"
              className={`task-filter-btn ${effectiveMode === 'pending' ? 'active' : ''}`}
              onClick={() =>
                setViewMode(
                  effectiveMode === 'pending'
                    ? 'all'
                    : pendingTasks.length > 0
                      ? 'pending'
                      : 'all'
                )
              }
            >
              {effectiveMode === 'pending'
                ? t('tasks.showAll', { count: nonHiddenTasks.length })
                : pendingTasks.length > 0
                  ? t('tasks.onlyPending', { count: pendingTasks.length })
                  : t('tasks.showAll', { count: nonHiddenTasks.length })}
            </button>
          )}
          {hiddenTasks.length > 0 && (
            <button
              type="button"
              className={`task-filter-btn ${effectiveMode === 'hidden' ? 'active' : ''}`}
              onClick={() =>
                setViewMode(effectiveMode === 'hidden' ? 'pending' : 'hidden')
              }
            >
              {t('tasks.hiddenBtn', { count: hiddenTasks.length })}
            </button>
          )}
        </div>
      </div>

      <div className="task-list-items">
        {visibleTasks.map((task) => {
          const dueLabel = formatDueDate(task.dueDate, locale);
          const hasPending = (task.pendingToGrade ?? 0) > 0;
          const noSubmissions = task.submittedCount === 0;
          const isExpanded = expandedTaskId === task.id;
          const activeQueueStatus = activeGradingAssignments?.get(task.id);
          const isInQueue = Boolean(activeQueueStatus);
          const activeRubricStatus = activeRubricAssignments?.get(task.id);
          const isRubricInQueue = Boolean(activeRubricStatus);

          return (
            <div
              key={task.id}
              className={`task-card-item ${hasPending ? 'has-pending' : ''}`}
            >
              <div className="task-card-top">
                <span className="task-card-title">{task.name}</span>
                {task.pendingToGrade !== undefined ? (
                  hasPending ? (
                    <button
                      type="button"
                      className="task-badge pending clickable"
                      disabled={disabled}
                      title={t('tasks.pendingClickTitle')}
                      onClick={() => handleViewPendingToGrade(task)}
                    >
                      {t('tasks.pendingCount', { count: task.pendingToGrade })}
                    </button>
                  ) : noSubmissions ? (
                    <span className="task-badge empty">{t('tasks.noSubmissions')}</span>
                  ) : (
                    <span className="task-badge done">
                      {t('tasks.upToDate', { count: task.submittedCount ?? 0 })}
                    </span>
                  )
                ) : task.submittedCount !== undefined ? (
                  <span className="task-badge empty">
                    {task.submittedCount === 1
                      ? t('tasks.submissionOne', { count: task.submittedCount })
                      : t('tasks.submissionMany', { count: task.submittedCount })}
                  </span>
                ) : null}
              </div>

              {(dueLabel || task.hasRubric || task.lastGradedModel || task.feasibilityLevel || (hasPending && task.submittedCount !== undefined)) && (
                <div className="task-card-meta">
                  {dueLabel && <span>📅 {dueLabel}</span>}
                  {hasPending && task.submittedCount !== undefined && (
                    <span>
                      {t('tasks.gradedFraction', {
                        graded: task.gradedCount ?? 0,
                        submitted: task.submittedCount,
                      })}
                    </span>
                  )}
                  {task.hasRubric && <span className="task-rubric-tag">{t('tasks.rubricReady')}</span>}
                  {task.feasibilityLevel && (
                    <span
                      className={`task-feasibility-tag level-${task.feasibilityLevel}`}
                      title={task.feasibilityWarning}
                    >
                      {task.feasibilityLevel === 'unsupported'
                        ? `⚠️ ${t('tasks.feasibilityManual')}`
                        : `⚠️ ${t('tasks.feasibilityPartial')}`}
                    </span>
                  )}
                  {task.lastGradedModel && (
                    <span className="task-model-tag" title={t('tasks.lastModelTitle')}>
                      🤖 {task.lastGradedModel}
                    </span>
                  )}
                </div>
              )}

              <div className="task-card-actions">
                <button
                  type="button"
                  className={`task-action-btn${task.hasRubric && !isInQueue ? ' primary' : ''}`}
                  disabled={disabled || noSubmissions || !task.hasRubric || isInQueue}
                  title={
                    isInQueue
                      ? activeQueueStatus === 'running'
                        ? t('queue.statusRunning')
                        : t('queue.statusQueued')
                      : !task.hasRubric
                        ? t('tasks.gradeNeedsRubric')
                        : undefined
                  }
                  onClick={() => handleGrade(task)}
                >
                  {activeQueueStatus === 'running'
                    ? t('queue.btnRunning')
                    : activeQueueStatus === 'queued'
                      ? t('queue.btnQueued')
                      : t('tasks.gradeBtn')}
                </button>
                <button
                  type="button"
                  className={`task-action-btn${!task.hasRubric && !isRubricInQueue ? ' primary' : ''}`}
                  disabled={disabled || isRubricInQueue}
                  onClick={() => handleRubricAction(task)}
                >
                  {activeRubricStatus === 'running'
                    ? t('queue.btnGeneratingRubric')
                    : activeRubricStatus === 'queued'
                      ? t('queue.btnQueued')
                      : task.hasRubric
                        ? t('tasks.viewRubric')
                        : t('tasks.generateRubric')}
                </button>
                <button
                  type="button"
                  className={`task-action-btn more ${isExpanded ? 'active' : ''}`}
                  disabled={disabled}
                  aria-expanded={isExpanded}
                  aria-label={t('tasks.moreActionsAria', { name: task.name })}
                  onClick={() => setExpandedTaskId(isExpanded ? null : task.id)}
                >
                  ⋯
                </button>
              </div>

              {isExpanded && (
                <div className="task-card-extra-actions">
                  <button
                    type="button"
                    className="task-action-btn"
                    disabled={disabled}
                    onClick={() => handleWhoIsMissing(task)}
                  >
                    {t('tasks.whoMissing')}
                  </button>
                  <button
                    type="button"
                    className="task-action-btn"
                    disabled={disabled || noSubmissions}
                    onClick={() => handleCheckSimilarity(task)}
                  >
                    {t('tasks.similarity')}
                  </button>
                  <button
                    type="button"
                    className="task-action-btn"
                    disabled={disabled || (task.gradedCount ?? 0) === 0}
                    title={
                      (task.gradedCount ?? 0) === 0
                        ? t('tasks.calibrateDisabled')
                        : t('tasks.calibrateTitle')
                    }
                    onClick={() => handleCalibrateModel(task)}
                  >
                    {t('tasks.calibrate')}
                  </button>
                  <button
                    type="button"
                    className="task-action-btn"
                    disabled={disabled}
                    onClick={() => handleToggleHide(task)}
                  >
                    {HiddenGradingTasksStore.isHidden(task.id)
                      ? t('tasks.unhideFromPending')
                      : t('tasks.hideFromPending')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
