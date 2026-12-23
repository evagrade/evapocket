import type { MoodleAssignment } from '../../types/moodle';
import type {
  CourseReviewAction,
  CourseReviewAttachment,
  CourseReviewMetric,
} from '../../types/conversation';
import type { MoodleClient } from './MoodleClient';

export type CourseLifecycleStage = 'empty' | 'planning' | 'active' | 'unknown';

export interface CourseSectionSummary {
  section: number;
  name: string;
  visible: boolean;
  modules: Array<{ id: number; name: string; modname: string }>;
}

export interface CourseLifecycleSnapshot {
  stage: CourseLifecycleStage;
  assignmentCount: number;
  contentModuleCount: number;
  activeAssignmentCount: number;
  upcomingAssignmentCount: number;
  /** true cuando la última tarea con plazo vence en <= 7 días y no hay ninguna posterior. */
  needsNextTaskSoon: boolean;
  fetchedAt: number;
}

const CLOSING_SOON_WINDOW_SEC = 7 * 24 * 60 * 60;
const CACHE_TTL_MS = 5 * 60 * 1000;

const ANNOUNCEMENT_FORUM_RE =
  /^(avisos?|anuncios?|novetats?|announcements?|news(\s+forum)?|f[oò]rum\s+de\s+novetats?)$/i;

function isDefaultAnnouncementModule(sectionNumber: number, mod: { name: string; modname: string }): boolean {
  if (sectionNumber !== 0 || mod.modname !== 'forum') return false;
  return ANNOUNCEMENT_FORUM_RE.test(mod.name.trim());
}

/**
 * Clasifica el estado del curso a partir de sus secciones y tareas de Moodle:
 * - `empty`: sin tareas y sin módulos docentes reales (solo foro de Avisos por defecto).
 * - `planning`: curso ya iniciado con recursos pero sin tareas, o donde todas las tareas
 *   ya tienen el plazo cerrado (sin ninguna tarea abierta o próxima) y toca seguir planificando.
 * - `active`: curso en marcha con al menos una tarea con plazo abierto o sin fecha de cierre.
 */
export function classifyCourseLifecycle(
  sections: CourseSectionSummary[],
  assignments: MoodleAssignment[],
  nowMs = Date.now()
): CourseLifecycleSnapshot {
  const nowSec = Math.floor(nowMs / 1000);

  let contentModuleCount = 0;
  for (const sec of sections) {
    for (const mod of sec.modules || []) {
      if (!isDefaultAnnouncementModule(sec.section, mod)) {
        contentModuleCount += 1;
      }
    }
  }

  let upcomingAssignmentCount = 0;
  let activeAssignmentCount = 0;
  let hasOpenEndedAssignment = false;
  let maxUpcomingDueSec = 0;

  for (const assign of assignments) {
    const due = typeof assign.duedate === 'number' ? assign.duedate : 0;
    if (due > nowSec) {
      upcomingAssignmentCount += 1;
      activeAssignmentCount += 1;
      if (due > maxUpcomingDueSec) {
        maxUpcomingDueSec = due;
      }
    } else if (due === 0) {
      activeAssignmentCount += 1;
      hasOpenEndedAssignment = true;
    }
  }

  let stage: CourseLifecycleStage;
  if (assignments.length === 0 && contentModuleCount === 0) {
    stage = 'empty';
  } else if (assignments.length === 0 || activeAssignmentCount === 0) {
    stage = 'planning';
  } else {
    stage = 'active';
  }

  const needsNextTaskSoon =
    stage === 'active' &&
    !hasOpenEndedAssignment &&
    maxUpcomingDueSec > 0 &&
    maxUpcomingDueSec <= nowSec + CLOSING_SOON_WINDOW_SEC;

  return {
    stage,
    assignmentCount: assignments.length,
    contentModuleCount,
    activeAssignmentCount,
    upcomingAssignmentCount,
    needsNextTaskSoon,
    fetchedAt: nowMs,
  };
}

const snapshotCache = new Map<string, CourseLifecycleSnapshot>();
const inFlightRequests = new Map<string, Promise<CourseLifecycleSnapshot>>();

function cacheKey(profileId: string, courseId: number): string {
  return `${profileId}:${courseId}`;
}

export function invalidateCourseLifecycleCache(profileId?: string, courseId?: number): void {
  if (!profileId) {
    snapshotCache.clear();
    inFlightRequests.clear();
    return;
  }
  if (typeof courseId === 'number') {
    const key = cacheKey(profileId, courseId);
    snapshotCache.delete(key);
    inFlightRequests.delete(key);
    return;
  }
  const prefix = `${profileId}:`;
  for (const key of snapshotCache.keys()) {
    if (key.startsWith(prefix)) snapshotCache.delete(key);
  }
  for (const key of inFlightRequests.keys()) {
    if (key.startsWith(prefix)) inFlightRequests.delete(key);
  }
}

export async function getCourseLifecycleSnapshot(
  client: Pick<MoodleClient, 'getCourseSections' | 'getAssignments'>,
  profileId: string,
  courseId: number,
  options?: { forceRefresh?: boolean; nowMs?: number }
): Promise<CourseLifecycleSnapshot> {
  const nowMs = options?.nowMs ?? Date.now();
  const key = cacheKey(profileId, courseId);

  if (!options?.forceRefresh) {
    const cached = snapshotCache.get(key);
    if (cached && nowMs - cached.fetchedAt < CACHE_TTL_MS) {
      return cached;
    }
    const pending = inFlightRequests.get(key);
    if (pending) return pending;
  }

  const promise = (async (): Promise<CourseLifecycleSnapshot> => {
    try {
      const [sections, assignments] = await Promise.all([
        client.getCourseSections(courseId),
        client.getAssignments([courseId]),
      ]);
      const snapshot = classifyCourseLifecycle(sections, assignments, nowMs);
      snapshotCache.set(key, snapshot);
      return snapshot;
    } catch {
      return {
        stage: 'unknown',
        assignmentCount: 0,
        contentModuleCount: 0,
        activeAssignmentCount: 0,
        upcomingAssignmentCount: 0,
        needsNextTaskSoon: false,
        fetchedAt: nowMs,
      };
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

export interface SingleCourseReviewInput {
  courseId: number;
  courseName: string;
  lifecycle: CourseLifecycleSnapshot;
  pendingTasksCount: number;
  pendingSubmissionsCount: number;
  upcoming14dCount: number;
  draftsCount: number;
}

/**
 * Construye la tarjeta interactiva de revisión de un curso activo con
 * diagnóstico breve y botones de siguientes pasos priorizados por estado real.
 */
export function buildCourseReviewAttachment(
  input: SingleCourseReviewInput
): CourseReviewAttachment {
  const {
    courseId,
    courseName,
    lifecycle,
    pendingTasksCount,
    pendingSubmissionsCount,
    upcoming14dCount,
    draftsCount,
  } = input;

  const stage: 'empty' | 'planning' | 'active' =
    lifecycle.stage === 'empty' || lifecycle.stage === 'planning'
      ? lifecycle.stage
      : 'active';

  const metrics: CourseReviewMetric[] = [];
  const actions: CourseReviewAction[] = [];

  if (draftsCount > 0) {
    metrics.push({
      label: `🗂️ ${draftsCount} borrador${draftsCount === 1 ? '' : 'es'}`,
      tone: 'warning',
    });
    actions.push({
      id: 'review_publish_drafts',
      label: `🚀 Publicar borradores (${draftsCount})`,
      prompt: 'Quiero revisar y publicar en Moodle los borradores de calificación pendientes.',
      mode: 'send',
      emphasis: 'primary',
    });
  }

  if (stage === 'empty') {
    metrics.push({ label: '0 tareas', tone: 'neutral' });
    metrics.push({ label: '0 recursos', tone: 'neutral' });
    actions.push(
      {
        id: 'review_plan_course',
        label: '🗺️ Planificar estructura del curso',
        prompt:
          'Planifica la estructura y secciones de este curso (puedo adjuntar la programación con 📎): ',
        mode: 'prefill',
        emphasis: draftsCount === 0 ? 'primary' : 'secondary',
      },
      {
        id: 'review_first_task',
        label: '➕ Crear primera tarea',
        prompt: 'Crea la primera tarea de este curso sobre ',
        mode: 'prefill',
      },
      {
        id: 'review_configure_course',
        label: '⚙️ Configurar curso y secciones',
        prompt:
          'Revisa las secciones y configuración actual de este curso y ayúdame a prepararlo (formato semanal o por temas, fecha de inicio y estructura inicial).',
        mode: 'send',
      }
    );

    return {
      scope: 'course',
      courseId,
      courseName,
      stage,
      headline: 'Curso vacío listo para programar.',
      metrics,
      actions,
    };
  }

  if (pendingSubmissionsCount > 0) {
    metrics.push({
      label: `📝 ${pendingSubmissionsCount} por corregir`,
      tone: 'warning',
    });
  } else if (lifecycle.assignmentCount > 0) {
    metrics.push({ label: '✅ Todo al día', tone: 'success' });
  }

  if (upcoming14dCount > 0) {
    metrics.push({
      label: `📅 ${upcoming14dCount} vence${upcoming14dCount === 1 ? '' : 'n'} pronto`,
      tone: 'neutral',
    });
  }

  if (lifecycle.assignmentCount > 0) {
    metrics.push({
      label: `📋 ${lifecycle.assignmentCount} tarea${lifecycle.assignmentCount === 1 ? '' : 's'}`,
      tone: 'neutral',
    });
  } else {
    metrics.push({
      label: `📄 ${lifecycle.contentModuleCount} recurso${lifecycle.contentModuleCount === 1 ? '' : 's'}`,
      tone: 'neutral',
    });
  }

  if (pendingSubmissionsCount > 0) {
    actions.push({
      id: 'review_pending_tasks',
      label: `📝 Ver tareas por corregir (${pendingTasksCount})`,
      prompt: 'Lista las tareas de este curso e indica cuántas entregas faltan por calificar.',
      mode: 'send',
      emphasis: draftsCount === 0 ? 'primary' : 'secondary',
    });
  }

  if (stage === 'planning') {
    const primaryNext = draftsCount === 0 && pendingSubmissionsCount === 0;
    actions.push(
      {
        id: 'review_next_task',
        label: '🧭 Proponer siguiente tarea',
        prompt:
          'Revisa las secciones y tareas actuales de este curso y propón la siguiente tarea para continuar la programación.',
        mode: 'send',
        emphasis: primaryNext ? 'primary' : 'secondary',
      },
      {
        id: 'review_plan_unit',
        label: '🗺️ Planificar siguiente unidad',
        prompt: 'Planifica la siguiente unidad o bloque de semanas de este curso sobre ',
        mode: 'prefill',
      }
    );
    if (lifecycle.assignmentCount > 0) {
      actions.push(
        {
          id: 'review_gradebook_audit',
          label: '🧮 Auditar hoja de evaluación',
          prompt:
            'Audita el libro de calificaciones de este curso y revisa categorías, agregaciones y pesos.',
          mode: 'send',
        },
        {
          id: 'review_grades',
          label: '📈 Resumen de notas y medias',
          prompt: 'Muéstrame el resumen de calificaciones, medias y aprobados de este curso.',
          mode: 'send',
        }
      );
      if (pendingSubmissionsCount === 0) {
        actions.push({
          id: 'review_all_tasks',
          label: `📋 Ver todas las tareas (${lifecycle.assignmentCount})`,
          prompt: 'Lista las tareas de este curso e indica cuántas entregas faltan por calificar.',
          mode: 'send',
        });
      }
    }

    const headline =
      lifecycle.assignmentCount === 0
        ? 'El curso ya tiene contenido, pero aún no hay tareas creadas.'
        : pendingSubmissionsCount > 0
          ? `Todas las tareas tienen el plazo cerrado (${pendingSubmissionsCount} por corregir) · listo para planificar la siguiente.`
          : 'Todas las tareas tienen el plazo cerrado y están al día · buen momento para planificar la siguiente.';

    return {
      scope: 'course',
      courseId,
      courseName,
      stage,
      headline,
      metrics,
      actions,
    };
  }

  // stage === 'active'
  const highlightNextTask =
    lifecycle.needsNextTaskSoon && draftsCount === 0 && pendingSubmissionsCount === 0;

  if (lifecycle.needsNextTaskSoon) {
    actions.push(
      {
        id: 'review_next_task',
        label: '🧭 Proponer siguiente tarea',
        prompt:
          'Revisa las secciones y tareas actuales de este curso y propón la siguiente tarea para continuar la programación.',
        mode: 'send',
        emphasis: highlightNextTask ? 'primary' : 'secondary',
      },
      {
        id: 'review_plan_unit',
        label: '🗺️ Planificar siguiente unidad',
        prompt: 'Planifica la siguiente unidad o bloque de semanas de este curso sobre ',
        mode: 'prefill',
      }
    );
  }

  if (upcoming14dCount > 0) {
    actions.push({
      id: 'review_upcoming',
      label: `📅 Próximos plazos (${upcoming14dCount})`,
      prompt: '¿Qué tareas vencen en los próximos 14 días en este curso?',
      mode: 'send',
      emphasis:
        !highlightNextTask && draftsCount === 0 && pendingSubmissionsCount === 0
          ? 'primary'
          : 'secondary',
    });
  }

  actions.push(
    {
      id: 'review_missing',
      label: '🔍 Quién falta por entregar',
      prompt: '¿Qué alumnos tienen entregas pendientes en las tareas de este curso?',
      mode: 'send',
    },
    {
      id: 'review_gradebook_audit',
      label: '🧮 Auditar hoja de evaluación',
      prompt:
        'Audita el libro de calificaciones de este curso y revisa categorías, agregaciones y pesos.',
      mode: 'send',
    },
    {
      id: 'review_grades',
      label: '📈 Resumen de notas y medias',
      prompt: 'Muéstrame el resumen de calificaciones, medias y aprobados de este curso.',
      mode: 'send',
    }
  );

  if (!lifecycle.needsNextTaskSoon) {
    actions.push({
      id: 'review_new_task',
      label: '➕ Crear nueva tarea',
      prompt: 'Crea una nueva tarea para este curso sobre ',
      mode: 'prefill',
    });
  }

  if (pendingSubmissionsCount === 0) {
    actions.push({
      id: 'review_all_tasks',
      label: `📋 Ver todas las tareas (${lifecycle.assignmentCount})`,
      prompt: 'Lista las tareas de este curso e indica cuántas entregas faltan por calificar.',
      mode: 'send',
    });
  }

  const headline = lifecycle.needsNextTaskSoon
    ? pendingSubmissionsCount > 0
      ? `Curso en marcha con ${pendingSubmissionsCount} entrega${pendingSubmissionsCount === 1 ? '' : 's'} por corregir · el último plazo cierra pronto.`
      : 'Al día en correcciones · el último plazo cierra pronto, buen momento para preparar la siguiente tarea.'
    : pendingSubmissionsCount > 0
      ? `Curso en marcha con ${pendingSubmissionsCount} entrega${pendingSubmissionsCount === 1 ? '' : 's'} por corregir.`
      : 'Curso en marcha y al día en correcciones.';

  return {
    scope: 'course',
    courseId,
    courseName,
    stage,
    headline,
    metrics,
    actions,
  };
}

export interface AllCoursesReviewInput {
  coursesCount: number;
  pendingTasksCount: number;
  pendingSubmissionsCount: number;
  upcoming14dCount: number;
  draftsCount: number;
}

export function buildAllCoursesReviewAttachment(
  input: AllCoursesReviewInput
): CourseReviewAttachment {
  const {
    coursesCount,
    pendingTasksCount,
    pendingSubmissionsCount,
    upcoming14dCount,
    draftsCount,
  } = input;

  const metrics: CourseReviewMetric[] = [
    { label: `📚 ${coursesCount} curso${coursesCount === 1 ? '' : 's'}`, tone: 'neutral' },
  ];
  const actions: CourseReviewAction[] = [];

  if (draftsCount > 0) {
    metrics.push({
      label: `🗂️ ${draftsCount} borrador${draftsCount === 1 ? '' : 'es'}`,
      tone: 'warning',
    });
    actions.push({
      id: 'review_all_publish_drafts',
      label: `🚀 Publicar borradores (${draftsCount})`,
      prompt: 'Quiero revisar y publicar en Moodle los borradores de calificación pendientes.',
      mode: 'send',
      emphasis: 'primary',
    });
  }

  if (pendingSubmissionsCount > 0) {
    metrics.push({
      label: `📝 ${pendingSubmissionsCount} por corregir`,
      tone: 'warning',
    });
    actions.push({
      id: 'review_all_pending',
      label: `📝 Ver tareas por corregir (${pendingTasksCount})`,
      prompt: '¿En qué tareas de mis cursos habilitados tengo entregas pendientes de calificar?',
      mode: 'send',
      emphasis: draftsCount === 0 ? 'primary' : 'secondary',
    });
  } else {
    metrics.push({ label: '✅ Todo al día', tone: 'success' });
  }

  if (upcoming14dCount > 0) {
    metrics.push({
      label: `📅 ${upcoming14dCount} vence${upcoming14dCount === 1 ? '' : 'n'} pronto`,
      tone: 'neutral',
    });
    actions.push({
      id: 'review_all_upcoming',
      label: `📅 Próximos plazos (${upcoming14dCount})`,
      prompt: '¿Qué tareas vencen en los próximos 14 días en mis cursos habilitados?',
      mode: 'send',
      emphasis: draftsCount === 0 && pendingSubmissionsCount === 0 ? 'primary' : 'secondary',
    });
  }

  actions.push(
    {
      id: 'review_all_overview',
      label: '📊 Estado de cursos',
      prompt: 'Hazme un resumen breve del estado de mis cursos habilitados.',
      mode: 'send',
    },
    {
      id: 'review_all_grades',
      label: '📈 Resumen de notas y medias',
      prompt: 'Muéstrame el resumen de calificaciones, medias y aprobados de mis cursos habilitados.',
      mode: 'send',
    },
    {
      id: 'review_all_missing',
      label: '🔍 Quién falta por entregar',
      prompt: '¿Qué alumnos tienen entregas pendientes en las tareas de mis cursos habilitados?',
      mode: 'send',
    }
  );

  const headline =
    pendingSubmissionsCount > 0
      ? `Tienes ${pendingSubmissionsCount} entrega${pendingSubmissionsCount === 1 ? '' : 's'} por corregir en ${pendingTasksCount} tarea${pendingTasksCount === 1 ? '' : 's'}.`
      : 'Todos tus cursos están al día en correcciones.';

  return {
    scope: 'all',
    courseId: 0,
    courseName: `${coursesCount} curso${coursesCount === 1 ? '' : 's'}`,
    stage: 'active',
    headline,
    metrics,
    actions,
  };
}
