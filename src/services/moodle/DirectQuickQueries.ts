import type { EnabledCourseRef, MoodleEnrolledUser, MoodleProfile } from '../../types/moodle';
import { tr } from '../../i18n';
import type {
  CourseReviewAttachment,
  GradebookAuditAttachment,
  GradebookExplorerAttachment,
  MissingSubmissionsAttachment,
  MissingSubmissionStudentItem,
  PendingGradingListAttachment,
  PendingGradingStudentItem,
  RubricAttachment,
  TaskListAttachment,
  TaskListCardItem,
} from '../../types/conversation';
import {
  auditGradebookStructure,
  parseGradebookFromRestItems,
  parseGradebookTreeHtml,
} from './GradebookAuditService';
import { buildGradebookExplorer } from './GradebookExplorerService';
import { fetchMoodleGradebookTreeHtml } from './authoring/MoodleWebAuthoring';
import { isMoodleWebAuthoringSupported } from './authoring/MoodleWebTransport';
import {
  buildAllCoursesReviewAttachment,
  buildCourseReviewAttachment,
  classifyCourseLifecycle,
} from './CourseLifecycleService';
import type { MoodleClient } from './MoodleClient';
import type { OpenAiClient } from '../ai/OpenAiClient';
import type { DoubleCheckGradingMode, GradePublishMode } from '../../types/ai';
import type { BatchGradingProgressInfo } from '../grading/BatchGrader';
import { RubricStore } from '../grading/RubricStore';
import { assessTaskFeasibility } from '../analyzer/TaskFeasibilityChecker';
import {
  GradingDraftStore,
  type PendingGradeApproval,
} from '../grading/GradingDraftStore';
import { ToolRegistry } from '../ai/ToolRegistry';
import { MissingTaskFilterStore } from '../storage/missingTaskFilterStore';
import { HiddenGradingTasksStore } from '../storage/hiddenGradingTasksStore';

export type DirectQuickQuery =
  | { type: 'review_course' }
  | { type: 'review_all_courses' }
  | { type: 'gradebook_audit' }
  | { type: 'course_tasks' }
  | { type: 'pending_to_grade' }
  | { type: 'all_courses_tasks' }
  | { type: 'course_missing_students' }
  | { type: 'all_courses_missing_students' }
  | { type: 'task_missing_students'; courseId: number; assignmentId: number; taskName?: string }
  | { type: 'task_pending_to_grade_students'; courseId: number; assignmentId: number; taskName?: string }
  | {
      type: 'grade_task_direct';
      courseId: number;
      assignmentId: number;
      taskName?: string;
      userId?: number;
      studentName?: string;
    }
  | { type: 'generate_rubric_direct'; courseId: number; assignmentId: number; taskName?: string }
  | { type: 'calibrate_model_direct'; courseId: number; assignmentId: number; taskName?: string }
  | { type: 'grades_summary'; scope: 'active' | 'all' }
  | { type: 'latest_task_similarity'; scope: 'active' | 'all' }
  | { type: 'upcoming_deadlines'; days: number; scope?: 'active' | 'all' }
  | { type: 'list_drafts' }
  | { type: 'publish_drafts' }
  | { type: 'courses_overview' }
  | { type: 'view_task_rubric'; assignmentId: number; taskName?: string }
  | { type: 'check_task_similarity'; courseId: number; assignmentId: number; taskName?: string };

export interface DirectQuickQueryResult {
  text: string;
  taskList?: TaskListAttachment;
  pendingGradingList?: PendingGradingListAttachment;
  pendingApproval?: PendingGradeApproval;
  rubric?: RubricAttachment;
  courseReview?: CourseReviewAttachment;
  missingSubmissions?: MissingSubmissionsAttachment;
  gradebookAudit?: GradebookAuditAttachment;
  gradebookExplorer?: GradebookExplorerAttachment;
}

const TEACHER_ROLE_SHORTNAMES = new Set([
  'editingteacher',
  'teacher',
  'manager',
  'coursecreator',
  'admin',
]);

function filterStudents(users: MoodleEnrolledUser[]): MoodleEnrolledUser[] {
  return users.filter((u) => {
    if (!u.roles || u.roles.length === 0) return true;
    const hasStudent = u.roles.some((r) => r.shortname === 'student');
    if (hasStudent) return true;
    return !u.roles.some((r) => TEACHER_ROLE_SHORTNAMES.has(r.shortname));
  });
}

function formatUserName(u: MoodleEnrolledUser): string {
  return u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim() || `Alumno ${u.id}`;
}

/**
 * Devuelve el nombre legible del curso si existe en `enabledCourses` y no es solo un ID numérico
 * (evita mostrar "Curso 385143" en mensajes y tarjetas cuando el curso ya está en la pestaña activa).
 */
function resolveCourseDisplayName(
  enabledCourses: EnabledCourseRef[],
  courseId: number
): string {
  const found = enabledCourses.find((c) => Number(c.id) === Number(courseId));
  const raw = (found?.name || found?.shortname || '').trim();
  if (!raw || /^(curso\s*)?\d+$/i.test(raw)) return '';
  return raw;
}

function formatCoursePrefix(icon: string, courseName: string): string {
  return courseName ? `${icon} **${courseName}** · ` : `${icon} `;
}

function parseCourseAndTaskIds(text: string): {
  courseId?: number;
  assignmentId?: number;
  taskName?: string;
} {
  const nameMatch = text.match(/"([^"]+)"/);
  const courseMatch =
    text.match(/curso\s+ID:\s*(\d+)/i) || text.match(/\bdel\s+curso\s+(\d+)\b/i);
  const explicitTaskMatch = text.match(/tarea\s+ID:\s*(\d+)/i);
  const parenIdMatch = text.match(/\(\s*ID:?\s*(\d+)\s*\)/i);
  const fallbackTaskMatch = !courseMatch ? text.match(/\bID:\s*(\d+)/i) : null;
  const taskMatch = explicitTaskMatch || parenIdMatch || fallbackTaskMatch;
  return {
    taskName: nameMatch?.[1],
    courseId: courseMatch ? Number(courseMatch[1]) : undefined,
    assignmentId: taskMatch ? Number(taskMatch[1]) : undefined,
  };
}

/**
 * Detecta si un mensaje corresponde a una consulta determinista que puede
 * resolverse directamente contra Moodle/estado local sin llamar al LLM.
 */
export function detectDirectTaskQuery(
  text: string,
  hasActiveCourse: boolean
): DirectQuickQuery | null {
  const normalized = text.trim().toLowerCase();

  // 0. Revisar curso / cursos (diagnóstico 0 tokens con botones de siguientes pasos)
  if (
    hasActiveCourse &&
    normalized === 'revisa este curso y sugiéreme los siguientes pasos.'
  ) {
    return { type: 'review_course' };
  }

  if (
    !hasActiveCourse &&
    normalized === 'revisa mis cursos habilitados y sugiéreme los siguientes pasos.'
  ) {
    return { type: 'review_all_courses' };
  }

  // 0b. Auditoría del libro de calificaciones (0 tokens)
  if (
    hasActiveCourse &&
    normalized ===
      'audita el libro de calificaciones de este curso y revisa categorías, agregaciones y pesos.'
  ) {
    return { type: 'gradebook_audit' };
  }

  // 1. Tareas y estado (curso activo)
  if (
    hasActiveCourse &&
    (normalized === 'lista las tareas de este curso e indica cuántas entregas faltan por calificar.' ||
      normalized === 'lista las tareas de este curso indicando cuántas entregas faltan por calificar.')
  ) {
    return { type: 'course_tasks' };
  }

  // 2. Por corregir / todas las tareas (todos los cursos)
  if (
    !hasActiveCourse &&
    normalized === '¿en qué tareas de mis cursos habilitados tengo entregas pendientes de calificar?'
  ) {
    return { type: 'pending_to_grade' };
  }

  if (
    !hasActiveCourse &&
    normalized === 'lista las tareas de mis cursos habilitados indicando cuántas entregas faltan por calificar.'
  ) {
    return { type: 'all_courses_tasks' };
  }

  // 3. Quién falta (todo el curso o todos los cursos habilitados)
  if (
    hasActiveCourse &&
    normalized === '¿qué alumnos tienen entregas pendientes en las tareas de este curso?'
  ) {
    return { type: 'course_missing_students' };
  }

  if (
    !hasActiveCourse &&
    normalized === '¿qué alumnos tienen entregas pendientes en las tareas de mis cursos habilitados?'
  ) {
    return { type: 'all_courses_missing_students' };
  }

  // 3b. Resumen de calificaciones, medias y aprobados (0 tokens)
  if (
    hasActiveCourse &&
    normalized === 'muéstrame el resumen de calificaciones, medias y aprobados de este curso.'
  ) {
    return { type: 'grades_summary', scope: 'active' };
  }

  if (
    !hasActiveCourse &&
    normalized === 'muéstrame el resumen de calificaciones, medias y aprobados de mis cursos habilitados.'
  ) {
    return { type: 'grades_summary', scope: 'all' };
  }

  // 3c. Similitud / copias de la última tarea (0 tokens)
  if (
    hasActiveCourse &&
    normalized === 'comprueba si hay similitud o copias entre las entregas de la última tarea de este curso.'
  ) {
    return { type: 'latest_task_similarity', scope: 'active' };
  }

  if (
    !hasActiveCourse &&
    normalized === 'comprueba si hay similitud o copias entre las entregas de la última tarea de mis cursos habilitados.'
  ) {
    return { type: 'latest_task_similarity', scope: 'all' };
  }

  // 4. Quién falta por entregar (tarea concreta desde TaskListCard)
  if (/^¿qué alumnos faltan por entregar la tarea\s+"/i.test(text.trim())) {
    const { courseId, assignmentId, taskName } = parseCourseAndTaskIds(text);
    if (assignmentId && (courseId || hasActiveCourse)) {
      return {
        type: 'task_missing_students',
        courseId: courseId ?? 0,
        assignmentId,
        taskName,
      };
    }
  }

  // 4b. Alumnos con entrega pendiente de calificar (clic en pastilla "X por corregir" de TaskListCard)
  if (/^¿qué alumnos faltan por corregir en la tarea\s+"/i.test(text.trim())) {
    const { courseId, assignmentId, taskName } = parseCourseAndTaskIds(text);
    if (assignmentId && (courseId || hasActiveCourse)) {
      return {
        type: 'task_pending_to_grade_students',
        courseId: courseId ?? 0,
        assignmentId,
        taskName,
      };
    }
  }

  // 5. Próximos plazos (14 días)
  if (normalized === '¿qué tareas vencen en los próximos 14 días en mis cursos habilitados?') {
    return { type: 'upcoming_deadlines', days: 14 };
  }
  if (
    hasActiveCourse &&
    normalized === '¿qué tareas vencen en los próximos 14 días en este curso?'
  ) {
    return { type: 'upcoming_deadlines', days: 14, scope: 'active' };
  }

  // 6. Borradores locales
  if (
    normalized === 'lista los borradores de calificación guardados para revisar.' ||
    normalized === 'lista todos los borradores de calificación pendientes de revisar.' ||
    normalized === 'lista los borradores de calificación guardados localmente.'
  ) {
    return { type: 'list_drafts' };
  }

  // 7. Revisar y publicar borradores (abre directamente GradeApprovalCard)
  if (normalized === 'quiero revisar y publicar en moodle los borradores de calificación pendientes.') {
    return { type: 'publish_drafts' };
  }

  // 8. Estado de cursos
  if (normalized === 'hazme un resumen breve del estado de mis cursos habilitados.') {
    return { type: 'courses_overview' };
  }

  // 9. Ver rúbrica guardada (botón de TaskListCard)
  if (/^muéstrame la rúbrica guardada de la tarea\s+"/i.test(text.trim())) {
    const { assignmentId, taskName } = parseCourseAndTaskIds(text);
    if (assignmentId) {
      return { type: 'view_task_rubric', assignmentId, taskName };
    }
  }

  // 10. Comprobar copias / similitud de tarea concreta (botón ⋯ de TaskListCard)
  if (/^comprueba si hay similitud o copias entre las entregas de la tarea\s+"/i.test(text.trim())) {
    const { courseId, assignmentId, taskName } = parseCourseAndTaskIds(text);
    if (assignmentId && (courseId || hasActiveCourse)) {
      return {
        type: 'check_task_similarity',
        courseId: courseId ?? 0,
        assignmentId,
        taskName,
      };
    }
  }

  // 10b. Corregir alumno concreto o tarea concreta en borrador (evita llamadas extra al LLM orquestador)
  const singleStudentMatch = text
    .trim()
    .match(
      /^evalúa en borrador (?:únicamente )?la entrega de "([^"]+)" \(alumno ID:\s*(\d+)\) en la tarea "([^"]+)"/i
    );
  if (singleStudentMatch) {
    const { courseId, assignmentId } = parseCourseAndTaskIds(text);
    const studentName = singleStudentMatch[1];
    const userId = Number(singleStudentMatch[2]);
    const taskName = singleStudentMatch[3];
    if (assignmentId && userId && (courseId || hasActiveCourse)) {
      return {
        type: 'grade_task_direct',
        courseId: courseId ?? 0,
        assignmentId,
        taskName,
        userId,
        studentName,
      };
    }
  }

  if (/^(?:evalúa|corrige) en borrador las entregas pendientes de la tarea\s+"/i.test(text.trim())) {
    const { courseId, assignmentId, taskName } = parseCourseAndTaskIds(text);
    if (assignmentId && (courseId || hasActiveCourse)) {
      return {
        type: 'grade_task_direct',
        courseId: courseId ?? 0,
        assignmentId,
        taskName,
      };
    }
  }

  // 10c. Generar rúbrica de una tarea concreta (evita 2 llamadas extra al LLM orquestador)
  if (/^genera la rúbrica de la tarea\s+"/i.test(text.trim())) {
    const { courseId, assignmentId, taskName } = parseCourseAndTaskIds(text);
    if (assignmentId && (courseId || hasActiveCourse)) {
      return {
        type: 'generate_rubric_direct',
        courseId: courseId ?? 0,
        assignmentId,
        taskName,
      };
    }
  }

  // 10d. Calibrar modelo de una tarea concreta (evita 2 llamadas extra al LLM orquestador)
  if (/^calibra el modelo de IA actual con entregas ya calificadas de la tarea\s+"/i.test(text.trim())) {
    const { courseId, assignmentId, taskName } = parseCourseAndTaskIds(text);
    if (assignmentId && (courseId || hasActiveCourse)) {
      return {
        type: 'calibrate_model_direct',
        courseId: courseId ?? 0,
        assignmentId,
        taskName,
      };
    }
  }

  return null;
}

async function resolveTargetCourses(
  client: MoodleClient,
  enabledCourses: EnabledCourseRef[]
): Promise<EnabledCourseRef[]> {
  if (enabledCourses.length > 0) return enabledCourses;
  const fetched = await client.getCourses();
  return fetched.map((c) => ({
    id: c.id,
    name: c.shortname || c.fullname,
    shortname: c.shortname,
  }));
}

async function buildTaskItemsForCourses(
  client: MoodleClient,
  courseIds: number[],
  courseNameMap: Map<number, string>,
  prefixCourseName: boolean
): Promise<TaskListCardItem[]> {
  if (courseIds.length === 0) return [];
  const assignments = await client.getAssignments(courseIds);
  if (assignments.length === 0) return [];

  const ids = assignments.map((a) => a.id);
  const [subsMap, gradesMap] = await Promise.all([
    client.getSubmissions(ids).catch(() => null),
    client.getAssignmentsGrades(ids).catch(() => null),
    RubricStore.syncWithMoodle(client).catch(() => null),
  ]);

  return assignments.map((a) => {
    const dueDate = a.duedate ? new Date(a.duedate * 1000).toISOString() : null;
    const hasRubric = RubricStore.hasRubric(a.id);
    const lastGradedModel = RubricStore.getTaskGrading(a.id)?.model;
    const courseLabel = courseNameMap.get(a.course);
    const displayName =
      prefixCourseName && courseLabel ? `[${courseLabel}] ${a.name}` : a.name;
    const feasibility = assessTaskFeasibility(a, subsMap?.[a.id] || []);
    const feasibilityFields =
      feasibility.level !== 'supported'
        ? {
            feasibilityLevel: feasibility.level,
            ...(feasibility.warningMessage ? { feasibilityWarning: feasibility.warningMessage } : {}),
          }
        : {};

    if (!subsMap) {
      return {
        id: a.id,
        courseId: a.course,
        name: displayName,
        dueDate,
        hasRubric,
        ...(lastGradedModel ? { lastGradedModel } : {}),
        ...feasibilityFields,
      };
    }

    const submitted = (subsMap[a.id] || []).filter((s) => s.status === 'submitted');
    const submittedCount = submitted.length;

    if (!gradesMap) {
      return {
        id: a.id,
        courseId: a.course,
        name: displayName,
        dueDate,
        submittedCount,
        hasRubric,
        ...(lastGradedModel ? { lastGradedModel } : {}),
        ...feasibilityFields,
      };
    }

    const gradedUserIds = new Set(
      (gradesMap[a.id] || [])
        .filter((g) => {
          const val = parseFloat(String(g.grade));
          return !Number.isNaN(val) && val >= 0;
        })
        .map((g) => g.userid)
    );
    const gradedCount = submitted.filter((s) => gradedUserIds.has(s.userid)).length;
    const pendingToGrade = Math.max(0, submittedCount - gradedCount);

    return {
      id: a.id,
      courseId: a.course,
      name: displayName,
      dueDate,
      submittedCount,
      gradedCount,
      pendingToGrade,
      hasRubric,
      ...(lastGradedModel ? { lastGradedModel } : {}),
      ...feasibilityFields,
    };
  });
}

export async function runDirectTaskQuery(params: {
  query: DirectQuickQuery;
  client: MoodleClient;
  aiClient?: OpenAiClient;
  gradePublishMode?: GradePublishMode;
  includeRubricBreakdownInFeedback?: boolean;
  doubleCheckGradingMode?: DoubleCheckGradingMode;
  activeCourseId: number | null;
  enabledCourses: EnabledCourseRef[];
  moodleProfile?: MoodleProfile | null;
  onProgress?: (status: string) => void;
  onStudentProgress?: (info: BatchGradingProgressInfo) => void;
  signal?: AbortSignal;
}): Promise<DirectQuickQueryResult> {
  const {
    query,
    client,
    aiClient,
    gradePublishMode,
    includeRubricBreakdownInFeedback,
    doubleCheckGradingMode,
    activeCourseId,
    enabledCourses,
    moodleProfile,
    onProgress,
    onStudentProgress,
    signal,
  } = params;

  switch (query.type) {
    case 'gradebook_audit': {
      if (!activeCourseId) {
        return { text: '⚠️ Selecciona un curso activo para auditar su libro de calificaciones.' };
      }
      const courseName = resolveCourseDisplayName(enabledCourses, activeCourseId);
      onProgress?.(tr('progress.calcGradeSummary'));

      let structure = null;
      if (moodleProfile && isMoodleWebAuthoringSupported()) {
        try {
          const html = await fetchMoodleGradebookTreeHtml(moodleProfile, activeCourseId);
          const parsed = parseGradebookTreeHtml(html);
          if (parsed.categories.length > 0 || parsed.items.length > 0) {
            structure = parsed;
          }
        } catch {
          // Fallback silencioso a REST
        }
      }

      if (!structure) {
        const usergrades = await client.getGradeItems(activeCourseId).catch(() => []);
        structure = parseGradebookFromRestItems(courseName, usergrades);
      }

      const audit = auditGradebookStructure({
        courseId: activeCourseId,
        courseName,
        structure,
      });

      const nonInfoCount = audit.issues.filter((i) => i.severity !== 'info').length;
      const summary = audit.healthy
        ? `${formatCoursePrefix('🧮', courseName)}Hoja de evaluación bien estructurada (${audit.totalCategories} categorías · ${audit.totalItems} ítems).`
        : `${formatCoursePrefix('🧮', courseName)}Detectado${nonInfoCount === 1 ? '' : 's'} **${nonInfoCount}** aviso${nonInfoCount === 1 ? '' : 's'} en la hoja de evaluación (${audit.totalCategories} categorías · ${audit.totalItems} ítems).`;

      return {
        text: summary,
        gradebookAudit: audit,
      };
    }

    case 'review_course': {
      if (!activeCourseId) {
        return { text: '⚠️ Selecciona un curso activo para revisarlo.' };
      }
      const courseName = resolveCourseDisplayName(enabledCourses, activeCourseId);
      onProgress?.(tr('progress.queryCourseTasks', { course: courseName || 'curso' }));

      const [sections, assignments] = await Promise.all([
        client.getCourseSections(activeCourseId).catch(() => []),
        client.getAssignments([activeCourseId]),
      ]);
      const lifecycle = classifyCourseLifecycle(sections, assignments);
      const draftsCount = GradingDraftStore.listDraftAssignments(activeCourseId).reduce(
        (acc, s) => acc + s.draftCount,
        0
      );

      const nowMs = Date.now();
      const in14dMs = nowMs + 14 * 24 * 60 * 60 * 1000;
      const upcoming14dCount = assignments.filter(
        (a) => a.duedate > 0 && a.duedate * 1000 >= nowMs && a.duedate * 1000 <= in14dMs
      ).length;

      let pendingTasksCount = 0;
      let pendingSubmissionsCount = 0;
      if (assignments.length > 0) {
        const courseNameMap = new Map<number, string>([[activeCourseId, courseName]]);
        const tasks = await buildTaskItemsForCourses(client, [activeCourseId], courseNameMap, false);
        const pendingTasks = tasks.filter(
          (t) => (t.pendingToGrade ?? 0) > 0 && !HiddenGradingTasksStore.isHidden(t.id)
        );
        pendingTasksCount = pendingTasks.length;
        pendingSubmissionsCount = pendingTasks.reduce((acc, t) => acc + (t.pendingToGrade ?? 0), 0);
      }

      const courseReview = buildCourseReviewAttachment({
        courseId: activeCourseId,
        courseName,
        lifecycle,
        pendingTasksCount,
        pendingSubmissionsCount,
        upcoming14dCount,
        draftsCount,
      });

      return {
        text: `${formatCoursePrefix('🔍', courseName)}${courseReview.headline}`,
        courseReview,
      };
    }

    case 'review_all_courses': {
      onProgress?.(tr('progress.queryTasksPending'));
      const courses = await resolveTargetCourses(client, enabledCourses);
      if (courses.length === 0) {
        return {
          text: '⚠️ No hay cursos disponibles para revisar. Configura tus cursos en **Ajustes → Moodle**.',
        };
      }

      const courseNameMap = new Map(courses.map((c) => [c.id, c.shortname || c.name]));
      const allTasks = await buildTaskItemsForCourses(
        client,
        courses.map((c) => c.id),
        courseNameMap,
        courses.length > 1
      );
      const pendingTasks = allTasks.filter(
        (t) => (t.pendingToGrade ?? 0) > 0 && !HiddenGradingTasksStore.isHidden(t.id)
      );
      const pendingSubmissionsCount = pendingTasks.reduce(
        (acc, t) => acc + (t.pendingToGrade ?? 0),
        0
      );
      const nowMs = Date.now();
      const in14dMs = nowMs + 14 * 24 * 60 * 60 * 1000;
      const upcoming14dCount = allTasks.filter((t) => {
        if (!t.dueDate) return false;
        const ts = new Date(t.dueDate).getTime();
        return !Number.isNaN(ts) && ts >= nowMs && ts <= in14dMs;
      }).length;
      const draftsCount = GradingDraftStore.listDraftAssignments(null).reduce(
        (acc, s) => acc + s.draftCount,
        0
      );

      const courseReview = buildAllCoursesReviewAttachment({
        coursesCount: courses.length,
        pendingTasksCount: pendingTasks.length,
        pendingSubmissionsCount,
        upcoming14dCount,
        draftsCount,
      });

      return {
        text: `🔍 **Resumen general** · ${courseReview.headline}`,
        courseReview,
      };
    }

    case 'course_tasks': {
      if (!activeCourseId) {
        return { text: '⚠️ Selecciona un curso activo para listar sus tareas.' };
      }
      const courseName = resolveCourseDisplayName(enabledCourses, activeCourseId);
      onProgress?.(tr('progress.queryCourseTasks', { course: courseName || 'curso' }));

      const courseNameMap = new Map<number, string>([[activeCourseId, courseName]]);
      const tasks = await buildTaskItemsForCourses(client, [activeCourseId], courseNameMap, false);

      if (tasks.length === 0) {
        return {
          text: `${formatCoursePrefix('📋', courseName)}No hay tareas registradas en este curso.`,
        };
      }

      const pendingTasks = tasks.filter(
        (t) => (t.pendingToGrade ?? 0) > 0 && !HiddenGradingTasksStore.isHidden(t.id)
      );
      const totalPending = pendingTasks.reduce((acc, t) => acc + (t.pendingToGrade ?? 0), 0);
      const summary =
        pendingTasks.length > 0
          ? `${formatCoursePrefix('📋', courseName)}${tasks.length} tarea${tasks.length === 1 ? '' : 's'} (**${pendingTasks.length}** con **${totalPending}** entrega${totalPending === 1 ? '' : 's'} por corregir).`
          : `${formatCoursePrefix('📋', courseName)}${tasks.length} tarea${tasks.length === 1 ? '' : 's'} · ¡Todo al día! ✅`;

      return {
        text: summary,
        taskList: {
          courseId: activeCourseId,
          ...(courseName ? { courseName } : {}),
          tasks,
        },
      };
    }

    case 'pending_to_grade':
    case 'all_courses_tasks': {
      onProgress?.(tr('progress.queryTasksPending'));
      const courses = await resolveTargetCourses(client, enabledCourses);
      if (courses.length === 0) {
        return {
          text: '⚠️ No hay cursos disponibles para consultar. Configura tus cursos en **Ajustes → Moodle**.',
        };
      }

      const courseNameMap = new Map(courses.map((c) => [c.id, c.shortname || c.name]));
      const allTasks = await buildTaskItemsForCourses(
        client,
        courses.map((c) => c.id),
        courseNameMap,
        courses.length > 1
      );

      if (query.type === 'pending_to_grade') {
        const allPendingWithHidden = allTasks
          .filter((t) => (t.pendingToGrade ?? 0) > 0)
          .sort((a, b) => (b.pendingToGrade ?? 0) - (a.pendingToGrade ?? 0));
        const visiblePending = allPendingWithHidden.filter(
          (t) => !HiddenGradingTasksStore.isHidden(t.id)
        );

        if (allPendingWithHidden.length === 0) {
          return {
            text: `✅ **¡Todo al día!** No tienes entregas pendientes de calificar en tus ${courses.length} curso${courses.length === 1 ? '' : 's'}.`,
          };
        }

        const totalPending = visiblePending.reduce((acc, t) => acc + (t.pendingToGrade ?? 0), 0);
        return {
          text:
            visiblePending.length > 0
              ? `📝 Tienes **${totalPending}** entrega${totalPending === 1 ? '' : 's'} por corregir repartida${totalPending === 1 ? '' : 's'} en **${visiblePending.length}** tarea${visiblePending.length === 1 ? '' : 's'}:`
              : `✅ **¡Todo al día!** Solo hay ${allPendingWithHidden.length} tarea${allPendingWithHidden.length === 1 ? '' : 's'} oculta${allPendingWithHidden.length === 1 ? '' : 's'}.`,
          taskList: {
            courseId: 0,
            courseName: `${courses.length} cursos`,
            tasks: allPendingWithHidden,
          },
        };
      }

      if (allTasks.length === 0) {
        return { text: '📋 No se encontraron tareas en tus cursos habilitados.' };
      }

      const pendingCount = allTasks.filter((t) => (t.pendingToGrade ?? 0) > 0).length;
      return {
        text: `📋 **${allTasks.length} tareas** en ${courses.length} curso${courses.length === 1 ? '' : 's'}${pendingCount > 0 ? ` (**${pendingCount}** con entregas por corregir)` : ' · ¡Todo al día! ✅'}.`,
        taskList: {
          courseId: 0,
          courseName: `${courses.length} cursos`,
          tasks: allTasks,
        },
      };
    }

    case 'task_missing_students': {
      const courseId = query.courseId || activeCourseId;
      if (!courseId) {
        return { text: '⚠️ No se pudo determinar el curso de esta tarea.' };
      }
      onProgress?.(tr('progress.queryStudentsSubmissions'));
      const [enrolled, subsMap] = await Promise.all([
        client.getEnrolledUsers(courseId),
        client.getSubmissions([query.assignmentId]),
      ]);

      const students = filterStudents(enrolled);
      const submissions = subsMap[query.assignmentId] || [];
      const statusByUser = new Map(submissions.map((s) => [s.userid, s.status]));

      const courseName = resolveCourseDisplayName(enabledCourses, courseId);
      const title = query.taskName || `Tarea ${query.assignmentId}`;

      const missing: MissingSubmissionStudentItem[] = students
        .filter((u) => statusByUser.get(u.id) !== 'submitted')
        .map((u) => {
          const st = statusByUser.get(u.id);
          const taskStatus: 'draft' | 'not_submitted' = st === 'draft' ? 'draft' : 'not_submitted';
          return {
            userId: u.id,
            studentName: formatUserName(u),
            missingTasks: [
              {
                id: query.assignmentId,
                name: title,
                status: taskStatus,
              },
            ],
          };
        })
        .sort((a, b) => a.studentName.localeCompare(b.studentName, 'es'));

      if (missing.length === 0) {
        return {
          text: `✅ **${title}**: todo el alumnado (${students.length}) ha entregado.`,
        };
      }

      return {
        text: `🔍 **${title}** · Faltan **${missing.length}** de ${students.length} alumnos por entregar:`,
        missingSubmissions: {
          courseId,
          courseName,
          assignmentId: query.assignmentId,
          taskName: title,
          totalStudents: students.length,
          totalTasks: 1,
          students: missing,
        },
      };
    }

    case 'task_pending_to_grade_students': {
      const courseId = query.courseId || activeCourseId;
      if (!courseId) {
        return { text: '⚠️ No se pudo determinar el curso de esta tarea.' };
      }
      onProgress?.(tr('progress.queryPendingGrading'));

      const [subsMap, grades, enrolled] = await Promise.all([
        client.getSubmissions([query.assignmentId]),
        client.getAssignmentGrades(query.assignmentId).catch(() => []),
        client.getEnrolledUsers(courseId).catch(() => []),
      ]);

      const userMap = new Map(enrolled.map((u) => [u.id, formatUserName(u)]));
      const gradedUserIds = new Set(
        grades
          .filter((g) => {
            const val = parseFloat(String(g.grade));
            return !Number.isNaN(val) && val >= 0;
          })
          .map((g) => g.userid)
      );

      const submitted = (subsMap[query.assignmentId] || []).filter(
        (s) => s.status === 'submitted' && !gradedUserIds.has(s.userid)
      );

      const title = query.taskName || `Tarea ${query.assignmentId}`;
      if (submitted.length === 0) {
        return {
          text: `✅ **${title}**: no queda ninguna entrega pendiente de calificar.`,
        };
      }

      const students: PendingGradingStudentItem[] = submitted
        .map((s) => {
          let fileCount = 0;
          let hasOnlineText = false;
          for (const p of s.plugins || []) {
            if (p.type === 'file' && p.fileareas) {
              for (const area of p.fileareas) {
                fileCount += area.files?.length || 0;
              }
            }
            if (p.type === 'onlinetext' && p.editorfields) {
              if (p.editorfields.some((f) => f.text && f.text.replace(/<[^>]+>/g, '').trim().length > 0)) {
                hasOnlineText = true;
              }
            }
          }
          return {
            userId: s.userid,
            studentName: userMap.get(s.userid) || `Alumno ${s.userid}`,
            submittedAt: s.timemodified ? new Date(s.timemodified * 1000).toISOString() : null,
            fileCount,
            hasOnlineText,
          };
        })
        .sort((a, b) => a.studentName.localeCompare(b.studentName, 'es'));

      const pendingFeasibility = assessTaskFeasibility(undefined, submitted);

      return {
        text: `📝 **${title}** · **${students.length}** entrega${students.length === 1 ? '' : 's'} pendiente${students.length === 1 ? '' : 's'} de calificar:`,
        pendingGradingList: {
          courseId,
          assignmentId: query.assignmentId,
          taskName: title,
          hasRubric: RubricStore.hasRubric(query.assignmentId),
          ...(pendingFeasibility.warningMessage
            ? { feasibilityWarning: pendingFeasibility.warningMessage }
            : {}),
          students,
        },
      };
    }

    case 'course_missing_students': {
      if (!activeCourseId) {
        return { text: '⚠️ Selecciona un curso activo para comprobar quién falta por entregar.' };
      }
      const courseName = resolveCourseDisplayName(enabledCourses, activeCourseId);
      onProgress?.(tr('progress.checkPendingCourse', { course: courseName || 'curso' }));

      const [enrolled, assignments, courseSections] = await Promise.all([
        client.getEnrolledUsers(activeCourseId),
        client.getAssignments([activeCourseId]),
        client.getCourseSections(activeCourseId).catch(() => []),
      ]);

      const restrictedCmids = new Set<number>();
      for (const sec of courseSections) {
        for (const mod of sec.modules || []) {
          if (mod.modname === 'assign' && mod.hasRestriction) {
            restrictedCmids.add(mod.id);
          }
        }
      }

      const students = filterStudents(enrolled);
      const submittableAssignments = assignments.filter((a) => a.nosubmissions !== 1);
      if (submittableAssignments.length === 0) {
        return {
          text: `${formatCoursePrefix('📋', courseName)}No hay tareas con entrega habilitada en este curso.`,
        };
      }

      const allTasks = submittableAssignments.map((a) => ({
        id: a.id,
        name: a.name,
        ...(restrictedCmids.has(a.cmid) ? { restricted: true } : {}),
      }));

      const subsMap = await client.getSubmissions(submittableAssignments.map((a) => a.id));
      const missingByStudent: MissingSubmissionStudentItem[] = [];

      for (const student of students) {
        const pendingTasks: MissingSubmissionStudentItem['missingTasks'] = [];
        for (const assign of submittableAssignments) {
          const subs = subsMap[assign.id] || [];
          const studentSub = subs.find((s) => s.userid === student.id);
          if (studentSub?.status !== 'submitted') {
            pendingTasks.push({
              id: assign.id,
              name: assign.name,
              status: studentSub?.status === 'draft' ? 'draft' : 'not_submitted',
            });
          }
        }
        if (pendingTasks.length > 0) {
          missingByStudent.push({
            userId: student.id,
            studentName: formatUserName(student),
            missingTasks: pendingTasks,
          });
        }
      }

      missingByStudent.sort(
        (a, b) =>
          b.missingTasks.length - a.missingTasks.length ||
          a.studentName.localeCompare(b.studentName, 'es')
      );

      const includedTaskIds = new Set(
        allTasks
          .filter((tk) => !MissingTaskFilterStore.isIgnored(tk.id, Boolean(tk.restricted)))
          .map((tk) => tk.id)
      );
      const excludedCount = allTasks.length - includedTaskIds.size;
      const visibleMissingCount = missingByStudent.filter((st) =>
        st.missingTasks.some((tk) => includedTaskIds.has(tk.id))
      ).length;

      if (missingByStudent.length === 0) {
        return {
          text: `${formatCoursePrefix('✅', courseName)}Todo el alumnado (${students.length}) tiene entregadas las ${submittableAssignments.length} tareas.`,
        };
      }

      const excludedSuffix =
        excludedCount > 0
          ? ` · ${excludedCount} excluida${excludedCount === 1 ? '' : 's'}`
          : '';

      return {
        text:
          visibleMissingCount === 0
            ? `${formatCoursePrefix('✅', courseName)}Todo el alumnado al día en las ${includedTaskIds.size} tareas incluidas${excludedSuffix}.`
            : `${formatCoursePrefix('🔍', courseName)}**${visibleMissingCount}** de ${students.length} alumnos con entregas pendientes (en ${includedTaskIds.size} tarea${includedTaskIds.size === 1 ? '' : 's'}${excludedSuffix}).`,
        missingSubmissions: {
          courseId: activeCourseId,
          courseName,
          totalStudents: students.length,
          totalTasks: submittableAssignments.length,
          allTasks,
          students: missingByStudent,
        },
      };
    }

    case 'all_courses_missing_students': {
      onProgress?.(tr('progress.checkPendingAll'));
      const courses = await resolveTargetCourses(client, enabledCourses);
      if (courses.length === 0) {
        return { text: '⚠️ No hay cursos habilitados en tu perfil.' };
      }

      const sections: string[] = [];
      let totalStudentsMissing = 0;

      for (const c of courses) {
        const [enrolled, allAssignments, courseSections] = await Promise.all([
          client.getEnrolledUsers(c.id).catch(() => []),
          client.getAssignments([c.id]).catch(() => []),
          client.getCourseSections(c.id).catch(() => []),
        ]);
        const restrictedCmids = new Set<number>();
        for (const sec of courseSections) {
          for (const mod of sec.modules || []) {
            if (mod.modname === 'assign' && mod.hasRestriction) {
              restrictedCmids.add(mod.id);
            }
          }
        }
        const assignments = allAssignments.filter(
          (a) =>
            a.nosubmissions !== 1 &&
            !MissingTaskFilterStore.isIgnored(a.id, restrictedCmids.has(a.cmid))
        );
        if (assignments.length === 0) continue;
        const students = filterStudents(enrolled);
        if (students.length === 0) continue;

        const subsMap = await client.getSubmissions(assignments.map((a) => a.id)).catch(() => ({}));
        const missingByStudent: Array<{ name: string; count: number }> = [];

        for (const student of students) {
          let pendingCount = 0;
          for (const assign of assignments) {
            const subs = (subsMap as Record<number, Array<{ userid: number; status: string }>>)[assign.id] || [];
            if (!subs.some((s) => s.userid === student.id && s.status === 'submitted')) {
              pendingCount++;
            }
          }
          if (pendingCount > 0) {
            missingByStudent.push({ name: formatUserName(student), count: pendingCount });
          }
        }

        if (missingByStudent.length > 0) {
          totalStudentsMissing += missingByStudent.length;
          missingByStudent.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'));
          const preview = missingByStudent
            .slice(0, 8)
            .map((m) => `  - ${m.name} (${m.count} tarea${m.count === 1 ? '' : 's'})`)
            .join('\n');
          const more =
            missingByStudent.length > 8
              ? `\n  - _…y ${missingByStudent.length - 8} alumno(s) más_`
              : '';
          sections.push(
            `**${c.name}** (${missingByStudent.length}/${students.length} con pendientes):\n${preview}${more}`
          );
        }
      }

      if (sections.length === 0) {
        return { text: '✅ ¡Todo el alumnado de tus cursos habilitados está al día con las entregas!' };
      }

      return {
        text: `🔍 **Entregas pendientes en tus cursos** (${totalStudentsMissing} alumnos):\n\n${sections.join('\n\n')}`,
      };
    }

    case 'grades_summary': {
      const targetCourses: EnabledCourseRef[] =
        query.scope === 'active' && activeCourseId
          ? [
              {
                id: activeCourseId,
                name: resolveCourseDisplayName(enabledCourses, activeCourseId) || 'Este curso',
              },
            ]
          : await resolveTargetCourses(client, enabledCourses);

      if (targetCourses.length === 0) {
        return { text: '⚠️ No hay cursos habilitados para consultar calificaciones.' };
      }

      onProgress?.(tr('progress.calcGradeSummary'));
      const sections: string[] = [];
      let singleCourseExplorer: GradebookExplorerAttachment | undefined;

      for (const c of targetCourses) {
        const [usergrades, enrolled] = await Promise.all([
          client.getGradeItems(c.id).catch(() => []),
          client.getEnrolledUsers(c.id).catch(() => []),
        ]);
        const enrolledStudents = filterStudents(enrolled);
        const studentIds = new Set(enrolledStudents.map((u) => u.id));
        const filteredUsers =
          studentIds.size > 0 ? usergrades.filter((ug) => studentIds.has(ug.userid)) : usergrades;

        if (query.scope === 'active' && targetCourses.length === 1 && filteredUsers.length > 0) {
          let treeCategories;
          if (moodleProfile && isMoodleWebAuthoringSupported()) {
            try {
              const html = await fetchMoodleGradebookTreeHtml(moodleProfile, c.id);
              const parsedTree = parseGradebookTreeHtml(html);
              if (parsedTree.categories.length > 0) {
                treeCategories = parsedTree.categories;
              }
            } catch {
              // Fallback silencioso a nombres REST/ordinales
            }
          }
          singleCourseExplorer = buildGradebookExplorer({
            courseId: c.id,
            courseName: resolveCourseDisplayName(enabledCourses, c.id),
            usergrades: filteredUsers,
            enrolledStudents,
            treeCategories,
          });
        }

        const studentAvgs: Array<{ name: string; pct: number }> = [];
        const itemStats = new Map<
          string,
          { name: string; max: number; values: number[]; passed: number }
        >();

        for (const ug of filteredUsers) {
          let sumPct = 0;
          let countPct = 0;
          for (const it of ug.gradeitems || []) {
            if (it.graderaw === null || it.graderaw === undefined || !it.grademax || it.grademax <= 0) {
              continue;
            }
            const pct = (it.graderaw / it.grademax) * 100;
            const isCourseTotal = it.itemtype === 'course';
            if (!isCourseTotal) {
              sumPct += pct;
              countPct++;
              const itemName = it.itemname || `Actividad ${it.id}`;
              const entry = itemStats.get(String(it.id)) || {
                name: itemName,
                max: it.grademax,
                values: [],
                passed: 0,
              };
              entry.values.push(it.graderaw);
              if (pct >= 50) entry.passed++;
              itemStats.set(String(it.id), entry);
            }
          }
          if (countPct > 0) {
            studentAvgs.push({
              name: ug.userfullname || `Alumno ${ug.userid}`,
              pct: sumPct / countPct,
            });
          }
        }

        if (itemStats.size === 0) {
          sections.push(`📊 **${c.name}**: todavía no hay calificaciones numéricas publicadas.`);
          continue;
        }

        const totalEvaluatedStudents = studentAvgs.length;
        const passedStudents = studentAvgs.filter((s) => s.pct >= 50).length;
        const passRate =
          totalEvaluatedStudents > 0
            ? Math.round((passedStudents / totalEvaluatedStudents) * 100)
            : 0;
        const globalAvg10 =
          totalEvaluatedStudents > 0
            ? (
                studentAvgs.reduce((acc, s) => acc + s.pct, 0) /
                totalEvaluatedStudents /
                10
              ).toFixed(2)
            : '—';

        const itemLines = Array.from(itemStats.values())
          .slice(0, 8)
          .map((st) => {
            const avg = st.values.reduce((a, b) => a + b, 0) / st.values.length;
            const pctPass = Math.round((st.passed / st.values.length) * 100);
            return `- **${st.name}**: media **${avg.toFixed(2)}/${st.max}** · aprobados **${st.passed}/${st.values.length}** (${pctPass}%)`;
          });

        const atRisk = studentAvgs
          .filter((s) => s.pct < 50)
          .sort((a, b) => a.pct - b.pct)
          .slice(0, 5);
        const riskBlock =
          atRisk.length > 0
            ? `\n- ⚠️ Por debajo del 50%: ${atRisk.map((s) => `${s.name} (${(s.pct / 10).toFixed(1)}/10)`).join(', ')}`
            : '';

        sections.push(
          `📊 **${c.name}** · Media global: **${globalAvg10}/10** · Aprobados: **${passedStudents}/${totalEvaluatedStudents}** (${passRate}%)\n${itemLines.join('\n')}${riskBlock}`
        );
      }

      if (singleCourseExplorer && singleCourseExplorer.categories.length > 0) {
        const mainCat = singleCourseExplorer.categories[0];
        const avgLabel =
          mainCat.averageOn10 !== null ? `Media **${mainCat.averageOn10.toFixed(1)}/10**` : 'Sin media aún';
        const passLabel =
          mainCat.passRatePct !== null ? ` · Aprobados **${mainCat.passRatePct}%**` : '';
        return {
          text: `${formatCoursePrefix('📈', singleCourseExplorer.courseName)}${avgLabel}${passLabel} (${singleCourseExplorer.totalStudents} alumnos).`,
          gradebookExplorer: singleCourseExplorer,
        };
      }

      return {
        text: sections.join('\n\n'),
      };
    }

    case 'latest_task_similarity': {
      const targetCourses: EnabledCourseRef[] =
        query.scope === 'active' && activeCourseId
          ? [
              {
                id: activeCourseId,
                name: resolveCourseDisplayName(enabledCourses, activeCourseId) || 'Este curso',
              },
            ]
          : await resolveTargetCourses(client, enabledCourses);

      if (targetCourses.length === 0) {
        return { text: '⚠️ No hay cursos habilitados para analizar similitud.' };
      }

      onProgress?.(tr('progress.findingLastTask'));
      const assignments = await client.getAssignments(targetCourses.map((c) => c.id));
      if (assignments.length === 0) {
        return { text: '📋 No hay tareas disponibles para analizar similitud.' };
      }

      const subsMap = await client.getSubmissions(assignments.map((a) => a.id));
      const candidates = assignments
        .map((a) => ({
          assignment: a,
          submittedCount: (subsMap[a.id] || []).filter((s) => s.status === 'submitted').length,
        }))
        .filter((x) => x.submittedCount >= 2)
        .sort(
          (a, b) =>
            (b.assignment.duedate || 0) - (a.assignment.duedate || 0) ||
            b.assignment.id - a.assignment.id
        );

      if (candidates.length === 0) {
        return {
          text: '📋 No hay ninguna tarea con al menos 2 entregas enviadas para comparar similitud.',
        };
      }

      const chosen = candidates[0].assignment;
      return runDirectTaskQuery({
        query: {
          type: 'check_task_similarity',
          courseId: chosen.course,
          assignmentId: chosen.id,
          taskName: chosen.name,
        },
        client,
        activeCourseId,
        enabledCourses,
        onProgress,
      });
    }

    case 'upcoming_deadlines': {
      onProgress?.(tr('progress.queryDeadlines', { days: query.days }));
      const courses =
        query.scope === 'active' && activeCourseId
          ? [
              {
                id: activeCourseId,
                name: resolveCourseDisplayName(enabledCourses, activeCourseId) || 'Este curso',
              },
            ]
          : await resolveTargetCourses(client, enabledCourses);
      if (courses.length === 0) {
        return { text: '⚠️ No hay cursos disponibles para consultar plazos.' };
      }

      const courseNameMap = new Map(courses.map((c) => [c.id, c.shortname || c.name]));
      const allTasks = await buildTaskItemsForCourses(
        client,
        courses.map((c) => c.id),
        courseNameMap,
        courses.length > 1
      );

      const nowMs = Date.now();
      const horizonMs = nowMs + query.days * 86_400_000;
      const upcoming = allTasks
        .filter((t) => {
          if (!t.dueDate) return false;
          const ts = new Date(t.dueDate).getTime();
          return ts >= nowMs && ts <= horizonMs;
        })
        .sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime());

      if (upcoming.length === 0) {
        return {
          text: `📅 No tienes ninguna tarea con vencimiento en los próximos **${query.days} días**.`,
        };
      }

      return {
        text: `📅 **${upcoming.length}** tarea${upcoming.length === 1 ? '' : 's'} vence${upcoming.length === 1 ? '' : 'n'} en los próximos **${query.days} días**:`,
        taskList: {
          courseId: 0,
          courseName: `Próximos ${query.days} días`,
          tasks: upcoming,
        },
      };
    }

    case 'list_drafts': {
      const summary = GradingDraftStore.listDraftAssignments(activeCourseId);
      if (summary.length === 0) {
        return {
          text: '🗂️ No tienes borradores de calificación guardados localmente.',
        };
      }

      const sections = summary.map((group) => {
        const drafts = GradingDraftStore.getDrafts(group.assignmentId);
        const rows = drafts.map((d) => {
          const icon = d.status === 'published' ? '✅' : d.status === 'error' ? '❌' : '📝';
          return `  - ${icon} **${d.studentName}**: ${d.grade}/${d.maxGrade}`;
        });
        return `**${group.assignmentName || `Tarea ${group.assignmentId}`}** (ID: ${group.assignmentId} · ${group.draftCount} pendientes, ${group.publishedCount} publicados)\n${rows.join('\n')}`;
      });

      return {
        text: `🗂️ **Borradores guardados localmente:**\n\n${sections.join('\n\n')}`,
      };
    }

    case 'publish_drafts': {
      const summary = GradingDraftStore.listDraftAssignments(activeCourseId).filter(
        (g) => g.draftCount > 0
      );
      if (summary.length === 0) {
        return {
          text: '✅ No tienes borradores pendientes de publicar en Moodle.',
        };
      }

      const target = summary[0];
      const pendingDrafts = GradingDraftStore.getDrafts(target.assignmentId).filter(
        (d) => d.status === 'draft'
      );

      const approval: PendingGradeApproval = {
        id: `approval-direct-${Date.now()}`,
        assignmentId: target.assignmentId,
        ...(pendingDrafts[0]?.cmid ? { cmid: pendingDrafts[0].cmid } : {}),
        assignmentName: target.assignmentName || `Tarea ${target.assignmentId}`,
        status: 'pending',
        items: pendingDrafts.map((d) => ({
          assignmentId: d.assignmentId,
          userId: d.userId,
          studentName: d.studentName,
          grade: d.grade,
          maxGrade: d.maxGrade,
          feedback: d.feedback,
          ...(d.summary ? { summary: d.summary } : {}),
          confidence: d.confidence,
          model: d.model,
          ...(d.rubricFillings ? { rubricFillings: d.rubricFillings } : {}),
          ...(d.criteriaBreakdown ? { criteriaBreakdown: d.criteriaBreakdown } : {}),
          ...(d.validationWarnings?.length ? { validationWarnings: d.validationWarnings } : {}),
        })),
      };

      const extraNote =
        summary.length > 1
          ? `\n\n*(Tienes borradores pendientes en ${summary.length - 1} tarea(s) más; cuando publiques esta puedes volver a pulsar para la siguiente).*`
          : '';

      return {
        text: `🚀 Revisa y ajusta las notas de **${approval.assignmentName}** antes de publicar en Moodle:${extraNote}`,
        pendingApproval: approval,
      };
    }

    case 'courses_overview': {
      onProgress?.(tr('progress.queryCourseSummary'));
      const courses = await resolveTargetCourses(client, enabledCourses);
      if (courses.length === 0) {
        return {
          text: '⚠️ No hay cursos habilitados. Actívalos en **Ajustes → Moodle**.',
        };
      }

      const courseNameMap = new Map(courses.map((c) => [c.id, c.name]));
      const allTasks = await buildTaskItemsForCourses(
        client,
        courses.map((c) => c.id),
        courseNameMap,
        false
      );

      const lines = courses.map((c) => {
        const cTasks = allTasks.filter((t) => t.courseId === c.id);
        const pendingSubs = cTasks.reduce((acc, t) => acc + (t.pendingToGrade ?? 0), 0);
        const pendingTasks = cTasks.filter((t) => (t.pendingToGrade ?? 0) > 0).length;
        const status =
          pendingSubs > 0
            ? `🟠 **${pendingSubs}** por corregir (${pendingTasks} tarea${pendingTasks === 1 ? '' : 's'})`
            : '✅ Al día';
        return `- **${c.name}**: ${cTasks.length} tarea${cTasks.length === 1 ? '' : 's'} · ${status}`;
      });

      return {
        text: `📊 **Estado de tus cursos (${courses.length}):**\n\n${lines.join('\n')}`,
      };
    }

    case 'view_task_rubric': {
      onProgress?.(tr('progress.queryRubric'));
      const sync = await RubricStore.syncWithMoodle(client).catch(() => null);
      const rubric = RubricStore.getRubric(query.assignmentId);
      const title = query.taskName || rubric?.task_title || `Tarea ${query.assignmentId}`;

      if (!rubric) {
        return {
          text: `📐 No hay ninguna rúbrica guardada para **${title}**. Pulsa **📐 Generar rúbrica** o pídeme que la genere a partir del enunciado.`,
        };
      }

      const analysisLine = rubric.schema.analisis_previo?.desglose_puntos_detectado
        ? `\n_${rubric.schema.analisis_previo.desglose_puntos_detectado}_`
        : '';

      return {
        text: `📐 **Rúbrica de ${title}** (consulta directa a 0 tokens):${analysisLine}`,
        rubric: {
          courseId: activeCourseId ?? undefined,
          assignmentId: rubric.task_id,
          taskTitle: title,
          criteria: rubric.schema.criteria,
          status: rubric.status,
          syncedToMoodle: Boolean(sync?.synced),
        },
      };
    }

    case 'check_task_similarity': {
      const courseId = query.courseId || activeCourseId;
      if (!courseId) {
        return { text: '⚠️ No se pudo determinar el curso de esta tarea.' };
      }
      const res = await ToolRegistry.executeTool(
        'check_task_similarity',
        JSON.stringify({ course_id: courseId, assignment_id: query.assignmentId }),
        client,
        { onProgress }
      );
      if (res.isError) {
        return { text: res.output.startsWith('🔒') ? res.output : `❌ ${res.output}` };
      }

      const data = JSON.parse(res.output) as {
        compared_submissions?: number;
        threshold?: number;
        flagged_pairs?: Array<{
          studentA: string;
          studentB: string;
          similarity: number;
          reason?: string;
        }>;
      };
      const title = query.taskName || `Tarea ${query.assignmentId}`;
      const pairs = data.flagged_pairs || [];
      const pct = Math.round((data.threshold ?? 0.8) * 100);

      if (pairs.length === 0) {
        return {
          text: `✅ **${title}**: analizadas **${data.compared_submissions ?? 0}** entregas y no se detectaron similitudes ≥ ${pct}%.`,
        };
      }

      const lines = pairs.map(
        (p) =>
          `- **${p.studentA}** ↔ **${p.studentB}**: **${Math.round(p.similarity * 100)}%**${p.reason ? ` (${p.reason})` : ''}`
      );
      return {
        text: `🕵️ **${title}** · Detectadas **${pairs.length}** pareja${pairs.length === 1 ? '' : 's'} con similitud ≥ ${pct}% (sobre ${data.compared_submissions ?? 0} entregas):\n\n${lines.join('\n')}`,
      };
    }

    case 'grade_task_direct': {
      const courseId = query.courseId || activeCourseId;
      if (!courseId) {
        return { text: '⚠️ No se pudo determinar el curso de esta tarea.' };
      }
      if (!aiClient) {
        return {
          text: '⚠️ Todavía no has configurado ningún motor de Inteligencia Artificial en **⚙️ Ajustes → IA**.',
        };
      }

      const toolArgs: Record<string, unknown> = {
        course_id: courseId,
        assignment_id: query.assignmentId,
      };
      if (query.userId) {
        toolArgs.student_ids = [query.userId];
        toolArgs.include_already_graded = true;
      }

      const res = await ToolRegistry.executeTool(
        'grade_assignment_batch',
        JSON.stringify(toolArgs),
        client,
        {
          aiClient,
          gradePublishMode: gradePublishMode ?? 'confirm',
          includeRubricBreakdownInFeedback: includeRubricBreakdownInFeedback ?? true,
          doubleCheckGradingMode: doubleCheckGradingMode ?? 'off',
          onProgress,
          onStudentProgress,
          signal,
        }
      );

      if (res.shortCircuitReply) {
        return { text: res.shortCircuitReply };
      }
      if (res.isError) {
        return { text: res.output.startsWith('🔒') ? res.output : `❌ ${res.output}` };
      }

      const data = JSON.parse(res.output) as {
        assignment_name?: string;
        evaluated_count?: number;
        error_count?: number;
        free_tier_notice?: string;
        errors?: Array<{ student_name?: string; error?: string }>;
      };

      const title = data.assignment_name || query.taskName || `Tarea ${query.assignmentId}`;
      const evalCount = data.evaluated_count ?? 0;

      if (evalCount === 0) {
        const errInfo =
          data.errors && data.errors.length > 0
            ? `\n\n${data.errors.map((e) => `- ${e.student_name || 'Entrega'}: ${e.error || 'Error'}`).join('\n')}`
            : '';
        return {
          text: query.studentName
            ? `⚠️ No se pudo evaluar la entrega de **${query.studentName}** en **${title}**.${errInfo}`
            : `✅ **${title}**: no hay entregas pendientes por evaluar.${errInfo}`,
        };
      }

      const header = query.studentName
        ? `📝 Borrador listo para **${query.studentName}** en **${title}**.`
        : `📝 Evaluadas **${evalCount}** entrega${evalCount === 1 ? '' : 's'} de **${title}**.`;
      const extraNotice = data.free_tier_notice ? `\n\n📌 ${data.free_tier_notice}` : '';
      const modeHint =
        gradePublishMode === 'draft_only'
          ? ' Guardado solo como borrador local.'
          : ' Revisa la nota y el feedback abajo y pulsa **Publicar en Moodle** cuando quieras subirlo.';

      return {
        text: `${header}${modeHint}${extraNotice}`,
        pendingApproval: res.pendingApproval,
      };
    }

    case 'generate_rubric_direct': {
      const courseId = query.courseId || activeCourseId;
      if (!courseId) {
        return { text: '⚠️ No se pudo determinar el curso de esta tarea.' };
      }
      if (!aiClient) {
        return {
          text: '⚠️ Todavía no has configurado ningún motor de Inteligencia Artificial en **⚙️ Ajustes → IA**.',
        };
      }

      const res = await ToolRegistry.executeTool(
        'generate_task_rubric',
        JSON.stringify({ course_id: courseId, assignment_id: query.assignmentId }),
        client,
        { aiClient, onProgress }
      );
      if (res.shortCircuitReply) return { text: res.shortCircuitReply };
      if (res.isError) {
        return { text: res.output.startsWith('🔒') ? res.output : `❌ ${res.output}` };
      }

      const title = res.rubric?.taskTitle || query.taskName || `Tarea ${query.assignmentId}`;
      return {
        text: `📐 **Rúbrica generada para ${title}**. Revísala abajo o pulsa **📝 Corregir** para aplicarla a las entregas pendientes.`,
        rubric: res.rubric,
      };
    }

    case 'calibrate_model_direct': {
      const courseId = query.courseId || activeCourseId;
      if (!courseId) {
        return { text: '⚠️ No se pudo determinar el curso de esta tarea.' };
      }
      if (!aiClient) {
        return {
          text: '⚠️ Todavía no has configurado ningún motor de Inteligencia Artificial en **⚙️ Ajustes → IA**.',
        };
      }

      const res = await ToolRegistry.executeTool(
        'calibrate_grading_model',
        JSON.stringify({ course_id: courseId, assignment_id: query.assignmentId }),
        client,
        { aiClient, onProgress }
      );
      if (res.shortCircuitReply) return { text: res.shortCircuitReply };
      if (res.isError) {
        return { text: res.output.startsWith('🔒') ? res.output : `❌ ${res.output}` };
      }

      const data = JSON.parse(res.output) as {
        assignment_name?: string;
        model?: string;
        sample_count?: number;
        mean_absolute_error?: number;
        mean_bias?: number;
        agreement_within_1pt_pct?: number;
        verdict?: string;
        samples?: Array<{
          student_name: string;
          teacher_grade: number;
          ai_grade: number;
          delta: number;
          max_grade: number;
        }>;
      };

      const title = data.assignment_name || query.taskName || `Tarea ${query.assignmentId}`;
      const sampleLines = (data.samples || []).map((s) => {
        const sign = s.delta > 0 ? '+' : '';
        return `- **${s.student_name}**: Profe **${s.teacher_grade}/${s.max_grade}** vs IA **${s.ai_grade}/${s.max_grade}** (${sign}${s.delta})`;
      });
      const biasSign = (data.mean_bias ?? 0) > 0 ? '+' : '';

      return {
        text: [
          `🧪 **Calibración ciega · ${title}** (\`${data.model || 'modelo'}\`, ${data.sample_count ?? 0} entregas)`,
          `- **Error medio absoluto (MAE):** ${data.mean_absolute_error ?? '—'} pts`,
          `- **Sesgo medio:** ${biasSign}${data.mean_bias ?? 0} pts`,
          `- **Acuerdo ±1 punto:** ${data.agreement_within_1pt_pct ?? 0}%`,
          data.verdict ? `- **Veredicto:** ${data.verdict}` : '',
          sampleLines.length > 0 ? `\n${sampleLines.join('\n')}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      };
    }
  }
}
