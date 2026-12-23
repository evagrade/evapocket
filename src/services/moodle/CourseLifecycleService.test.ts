import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { MoodleAssignment } from '../../types/moodle';
import {
  buildCourseReviewAttachment,
  classifyCourseLifecycle,
  getCourseLifecycleSnapshot,
  invalidateCourseLifecycleCache,
  type CourseSectionSummary,
} from './CourseLifecycleService';

const NOW_MS = Date.UTC(2026, 10, 15, 10, 0, 0); // 15 Nov 2026
const NOW_SEC = Math.floor(NOW_MS / 1000);
const DAY_SEC = 24 * 60 * 60;

function makeAssignment(overrides: Partial<MoodleAssignment> = {}): MoodleAssignment {
  return {
    id: 1,
    cmid: 10,
    course: 385143,
    name: 'Tarea 1',
    nosubmissions: 0,
    duedate: NOW_SEC + 5 * DAY_SEC,
    cutoffdate: 0,
    gradingduedate: 0,
    ...overrides,
  };
}

describe('CourseLifecycleService', () => {
  beforeEach(() => {
    invalidateCourseLifecycleCache();
  });

  it('clasifica como empty un curso con solo el foro de Avisos y secciones vacías', () => {
    const sections: CourseSectionSummary[] = [
      {
        section: 0,
        name: 'General',
        visible: true,
        modules: [{ id: 1, name: 'Avisos', modname: 'forum' }],
      },
      { section: 1, name: 'Tema 1', visible: true, modules: [] },
      { section: 2, name: 'Tema 2', visible: true, modules: [] },
    ];

    const res = classifyCourseLifecycle(sections, [], NOW_MS);
    expect(res.stage).toBe('empty');
    expect(res.contentModuleCount).toBe(0);
    expect(res.assignmentCount).toBe(0);
  });

  it('clasifica como planning un curso con páginas/recursos ya creados pero sin tareas todavía', () => {
    const sections: CourseSectionSummary[] = [
      {
        section: 0,
        name: 'General',
        visible: true,
        modules: [
          { id: 1, name: 'Novetats', modname: 'forum' },
          { id: 2, name: 'Guía didáctica', modname: 'page' },
        ],
      },
      {
        section: 1,
        name: 'Unidad 1',
        visible: true,
        modules: [{ id: 3, name: 'Presentación', modname: 'resource' }],
      },
    ];

    const res = classifyCourseLifecycle(sections, [], NOW_MS);
    expect(res.stage).toBe('planning');
    expect(res.contentModuleCount).toBe(2);
    expect(res.assignmentCount).toBe(0);
  });

  it('clasifica como planning en cuanto todas las tareas tienen el plazo cerrado (aunque fuera ayer)', () => {
    const sections: CourseSectionSummary[] = [
      {
        section: 1,
        name: 'Tema 1',
        visible: true,
        modules: [{ id: 10, name: 'Tarea cerrada ayer', modname: 'assign' }],
      },
    ];
    const assignments = [makeAssignment({ duedate: NOW_SEC - DAY_SEC })];

    const res = classifyCourseLifecycle(sections, assignments, NOW_MS);
    expect(res.stage).toBe('planning');
    expect(res.assignmentCount).toBe(1);
    expect(res.activeAssignmentCount).toBe(0);
    expect(res.upcomingAssignmentCount).toBe(0);
  });

  it('clasifica como active un curso con tareas próximas o recientes', () => {
    const sections: CourseSectionSummary[] = [
      {
        section: 1,
        name: 'Tema 1',
        visible: true,
        modules: [{ id: 10, name: 'Tarea activa', modname: 'assign' }],
      },
    ];
    const assignments = [makeAssignment({ duedate: NOW_SEC + 3 * DAY_SEC })];

    const res = classifyCourseLifecycle(sections, assignments, NOW_MS);
    expect(res.stage).toBe('active');
    expect(res.activeAssignmentCount).toBe(1);
    expect(res.upcomingAssignmentCount).toBe(1);
  });

  it('cachea las consultas por perfil y curso y permite invalidar la caché', async () => {
    const client = {
      getCourseSections: vi.fn().mockResolvedValue([
        { section: 0, name: 'General', visible: true, modules: [] },
      ]),
      getAssignments: vi.fn().mockResolvedValue([]),
    };

    const first = await getCourseLifecycleSnapshot(client, 'prof-1', 100, { nowMs: NOW_MS });
    const second = await getCourseLifecycleSnapshot(client, 'prof-1', 100, { nowMs: NOW_MS + 1000 });

    expect(first.stage).toBe('empty');
    expect(second.stage).toBe('empty');
    expect(client.getCourseSections).toHaveBeenCalledTimes(1);
    expect(client.getAssignments).toHaveBeenCalledTimes(1);

    invalidateCourseLifecycleCache('prof-1', 100);
    client.getAssignments.mockResolvedValue([makeAssignment()]);
    const third = await getCourseLifecycleSnapshot(client, 'prof-1', 100, { nowMs: NOW_MS + 2000 });
    expect(third.stage).toBe('active');
    expect(client.getAssignments).toHaveBeenCalledTimes(2);
  });

  it('devuelve unknown de forma segura si falla la petición a Moodle', async () => {
    const client = {
      getCourseSections: vi.fn().mockRejectedValue(new Error('Network error')),
      getAssignments: vi.fn().mockResolvedValue([]),
    };

    const res = await getCourseLifecycleSnapshot(client, 'prof-1', 200, { nowMs: NOW_MS });
    expect(res.stage).toBe('unknown');
  });

  it('en buildCourseReviewAttachment sugiere seguir planificando cuando todas las tareas han cerrado plazo', () => {
    const lifecycle = classifyCourseLifecycle(
      [{ section: 1, name: 'Tema 1', visible: true, modules: [{ id: 10, name: 'Act 1', modname: 'assign' }] }],
      [makeAssignment({ duedate: NOW_SEC - DAY_SEC })],
      NOW_MS
    );

    const withPending = buildCourseReviewAttachment({
      courseId: 385143,
      courseName: '3º ESO PIAR',
      lifecycle,
      pendingTasksCount: 1,
      pendingSubmissionsCount: 4,
      upcoming14dCount: 0,
      draftsCount: 0,
    });
    expect(withPending.actions[0].id).toBe('review_pending_tasks');
    expect(withPending.actions[0].emphasis).toBe('primary');
    expect(withPending.actions.map((a) => a.id)).toContain('review_next_task');
    expect(withPending.actions.map((a) => a.id)).toContain('review_plan_unit');

    const allGraded = buildCourseReviewAttachment({
      courseId: 385143,
      courseName: '3º ESO PIAR',
      lifecycle,
      pendingTasksCount: 0,
      pendingSubmissionsCount: 0,
      upcoming14dCount: 0,
      draftsCount: 0,
    });
    expect(allGraded.actions[0].id).toBe('review_next_task');
    expect(allGraded.actions[0].emphasis).toBe('primary');
    expect(allGraded.actions[1].id).toBe('review_plan_unit');
  });

  it('sugiere planificar y diseñar la siguiente tarea cuando el último plazo abierto cierra en <= 7 días', () => {
    const lifecycle = classifyCourseLifecycle(
      [{ section: 1, name: 'Tema 1', visible: true, modules: [{ id: 10, name: 'Act 1', modname: 'assign' }] }],
      [makeAssignment({ duedate: NOW_SEC + 3 * DAY_SEC })],
      NOW_MS
    );

    expect(lifecycle.stage).toBe('active');
    expect(lifecycle.needsNextTaskSoon).toBe(true);

    const review = buildCourseReviewAttachment({
      courseId: 385143,
      courseName: '3º ESO PIAR',
      lifecycle,
      pendingTasksCount: 0,
      pendingSubmissionsCount: 0,
      upcoming14dCount: 1,
      draftsCount: 0,
    });

    expect(review.headline).toContain('cierra pronto');
    expect(review.actions[0].id).toBe('review_next_task');
    expect(review.actions[0].emphasis).toBe('primary');
    expect(review.actions[1].id).toBe('review_plan_unit');
  });
});
