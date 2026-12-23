import { describe, it, expect, vi, beforeEach } from 'vitest';
import { detectDirectTaskQuery, runDirectTaskQuery } from './DirectQuickQueries';
import { MoodleClient } from './MoodleClient';
import { RubricStore } from '../grading/RubricStore';
import { GradingDraftStore } from '../grading/GradingDraftStore';
import { HiddenGradingTasksStore } from '../storage/hiddenGradingTasksStore';
import type { MoodleProfile } from '../../types/moodle';

describe('DirectQuickQueries', () => {
  let mockClient: MoodleClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    RubricStore.clearAll();
    GradingDraftStore.clearAll();
    const profile: MoodleProfile = {
      id: 'test',
      name: 'Test',
      baseUrl: 'https://test.edu',
      authType: 'token',
      credentials: { token: 'tok' },
    };
    mockClient = new MoodleClient(profile);
  });

  it('detecta todos los atajos deterministas sin LLM', () => {
    expect(
      detectDirectTaskQuery(
        'Lista las tareas de este curso e indica cuántas entregas faltan por calificar.',
        true
      )
    ).toEqual({ type: 'course_tasks' });

    expect(
      detectDirectTaskQuery(
        '¿Qué alumnos tienen entregas pendientes en las tareas de este curso?',
        true
      )
    ).toEqual({ type: 'course_missing_students' });

    expect(
      detectDirectTaskQuery(
        '¿Qué alumnos faltan por entregar la tarea "Actividad 2" (curso ID: 385143, tarea ID: 102)?',
        false
      )
    ).toEqual({
      type: 'task_missing_students',
      courseId: 385143,
      assignmentId: 102,
      taskName: 'Actividad 2',
    });

    expect(
      detectDirectTaskQuery(
        '¿Qué tareas vencen en los próximos 14 días en mis cursos habilitados?',
        false
      )
    ).toEqual({ type: 'upcoming_deadlines', days: 14 });

    expect(
      detectDirectTaskQuery('Lista los borradores de calificación guardados para revisar.', true)
    ).toEqual({ type: 'list_drafts' });

    expect(
      detectDirectTaskQuery(
        'Quiero revisar y publicar en Moodle los borradores de calificación pendientes.',
        true
      )
    ).toEqual({ type: 'publish_drafts' });

    expect(
      detectDirectTaskQuery('Hazme un resumen breve del estado de mis cursos habilitados.', false)
    ).toEqual({ type: 'courses_overview' });

    expect(
      detectDirectTaskQuery(
        'Muéstrame la rúbrica guardada de la tarea "Act 1" (curso ID: 10, tarea ID: 99) por si quiero ajustar algún criterio.',
        true
      )
    ).toEqual({ type: 'view_task_rubric', assignmentId: 99, taskName: 'Act 1' });

    expect(detectDirectTaskQuery('Explícame cómo va Juan en clase', true)).toBeNull();
  });

  it('resuelve Quién falta para una tarea concreta excluyendo profesorado', async () => {
    vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 1, fullname: 'Profe Rubén', roles: [{ roleid: 3, name: 'Teacher', shortname: 'editingteacher' }] },
      { id: 2, fullname: 'Ana García', roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] },
      { id: 3, fullname: 'Bruno López', roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] },
      { id: 4, fullname: 'Carla Ruiz', roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] },
    ]);
    vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
      102: [
        { id: 10, userid: 2, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'submitted', groupid: 0 },
        { id: 11, userid: 3, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'draft', groupid: 0 },
      ],
    });

    const res = await runDirectTaskQuery({
      query: { type: 'task_missing_students', courseId: 385143, assignmentId: 102, taskName: 'Act 2' },
      client: mockClient,
      activeCourseId: 385143,
      enabledCourses: [],
    });

    expect(res.text).toContain('Faltan **2** de 3 alumnos');
    expect(res.missingSubmissions?.students.map((s) => s.studentName)).toEqual([
      'Bruno López',
      'Carla Ruiz',
    ]);
    expect(res.missingSubmissions?.students[0].missingTasks[0].status).toBe('draft');
    expect(res.missingSubmissions?.students[1].missingTasks[0].status).toBe('not_submitted');
  });

  it('resuelve Quién falta en todo el curso agrupado por alumno', async () => {
    vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 2, fullname: 'Ana García', roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] },
      { id: 3, fullname: 'Bruno López', roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] },
    ]);
    vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([
      { id: 101, cmid: 1, course: 10, name: 'Act 1', nosubmissions: 0, duedate: 0, cutoffdate: 0, gradingduedate: 0 },
      { id: 102, cmid: 2, course: 10, name: 'Act 2', nosubmissions: 0, duedate: 0, cutoffdate: 0, gradingduedate: 0 },
    ]);
    vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
      101: [{ id: 1, userid: 2, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'submitted', groupid: 0 }],
      102: [{ id: 2, userid: 2, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'submitted', groupid: 0 }],
    });

    const res = await runDirectTaskQuery({
      query: { type: 'course_missing_students' },
      client: mockClient,
      activeCourseId: 10,
      enabledCourses: [{ id: 10, name: '2º ESO PIAR' }],
    });

    expect(res.text).toContain('**1** de 2 alumnos');
    expect(res.missingSubmissions?.students).toHaveLength(1);
    expect(res.missingSubmissions?.students[0].studentName).toBe('Bruno López');
    expect(res.missingSubmissions?.students[0].missingTasks.map((t) => t.name)).toEqual([
      'Act 1',
      'Act 2',
    ]);
  });

  it('resuelve Borradores y Revisar y publicar directamente con GradeApprovalCard', async () => {
    GradingDraftStore.saveDraft({
      assignmentId: 50,
      assignmentName: 'Práctica Scratch',
      userId: 7,
      studentName: 'Lucía Pérez',
      grade: 8.5,
      maxGrade: 10,
      feedback: 'Muy bien estructurado.',
      status: 'draft',
    });

    const listRes = await runDirectTaskQuery({
      query: { type: 'list_drafts' },
      client: mockClient,
      activeCourseId: null,
      enabledCourses: [],
    });
    expect(listRes.text).toContain('Práctica Scratch');
    expect(listRes.text).toContain('Lucía Pérez');

    const pubRes = await runDirectTaskQuery({
      query: { type: 'publish_drafts' },
      client: mockClient,
      activeCourseId: null,
      enabledCourses: [],
    });
    expect(pubRes.pendingApproval).toBeDefined();
    expect(pubRes.pendingApproval?.items).toHaveLength(1);
    expect(pubRes.pendingApproval?.items[0].studentName).toBe('Lucía Pérez');
  });

  it('muestra la rúbrica guardada directamente sin llamar al LLM', async () => {
    vi.spyOn(mockClient, 'getCalendarEvents').mockResolvedValue([]);
    RubricStore.saveRubric({
      taskId: 99,
      taskTitle: 'Act 1',
      schema: {
        criteria: [
          { name: 'Código', description: 'Funciona sin errores', weight: 70 },
          { name: 'Orden', description: 'Bien organizado', weight: 30 },
        ],
      },
    });

    const res = await runDirectTaskQuery({
      query: { type: 'view_task_rubric', assignmentId: 99, taskName: 'Act 1' },
      client: mockClient,
      activeCourseId: 10,
      enabledCourses: [],
    });

    expect(res.text).toContain('Rúbrica de Act 1');
    expect(res.rubric).toBeDefined();
    expect(res.rubric?.assignmentId).toBe(99);
    expect(res.rubric?.criteria).toHaveLength(2);
    expect(res.rubric?.criteria[0].name).toBe('Código');
    expect(res.rubric?.criteria[0].weight).toBe(70);
  });

  it('enruta directamente las acciones rápidas de corrección por lotes y por alumno sin LLM orquestador', () => {
    expect(
      detectDirectTaskQuery(
        'Evalúa en borrador las entregas pendientes de la tarea "Memory poem" (curso ID: 72, tarea ID: 146) aplicando su rúbrica guardada.',
        true
      )
    ).toEqual({
      type: 'grade_task_direct',
      courseId: 72,
      assignmentId: 146,
      taskName: 'Memory poem',
    });

    // Alumno individual también se enruta directamente sin LLM orquestador
    expect(
      detectDirectTaskQuery(
        'Evalúa en borrador la entrega de "Barbara Gardner" (alumno ID: 11) en la tarea "Memory poem" (curso ID: 72, tarea ID: 146).',
        true
      )
    ).toEqual({
      type: 'grade_task_direct',
      courseId: 72,
      assignmentId: 146,
      taskName: 'Memory poem',
      userId: 11,
      studentName: 'Barbara Gardner',
    });
    // Botón "Corregir entregas" de RubricCard ("Corrige en borrador... (ID X) del curso Y")
    expect(
      detectDirectTaskQuery(
        'Corrige en borrador las entregas pendientes de la tarea "Práctica Calc" (ID 42) del curso 385144 usando la rúbrica guardada.',
        true
      )
    ).toEqual({
      type: 'grade_task_direct',
      courseId: 385144,
      assignmentId: 42,
      taskName: 'Práctica Calc',
    });
  });

  it('calcula el resumen de calificaciones, medias y aprobados a 0 tokens', async () => {
    const detected = detectDirectTaskQuery(
      'Muéstrame el resumen de calificaciones, medias y aprobados de este curso.',
      true
    );
    expect(detected).toEqual({ type: 'grades_summary', scope: 'active' });

    vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 1, fullname: 'Ana López', roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] },
      { id: 2, fullname: 'Luis Pérez', roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] },
    ]);
    vi.spyOn(mockClient, 'getGradeItems').mockResolvedValue([
      {
        userid: 1,
        userfullname: 'Ana López',
        gradeitems: [
          { id: 10, itemname: 'Práctica 1', itemtype: 'mod', graderaw: 8, grademax: 10 },
        ],
      },
      {
        userid: 2,
        userfullname: 'Luis Pérez',
        gradeitems: [
          { id: 10, itemname: 'Práctica 1', itemtype: 'mod', graderaw: 4, grademax: 10 },
        ],
      },
    ]);

    const res = await runDirectTaskQuery({
      query: { type: 'grades_summary', scope: 'active' },
      client: mockClient,
      activeCourseId: 72,
      enabledCourses: [{ id: 72, name: '3º ESO PIAR' }],
    });

    expect(res.text).toContain('3º ESO PIAR');
    expect(res.text).toContain('6.0/10');
    expect(res.text).toContain('50%');
    expect(res.gradebookExplorer).toBeDefined();
    expect(res.gradebookExplorer?.categories[0].averageOn10).toBe(6);
    expect(res.gradebookExplorer?.categories[0].atRiskCount).toBe(1);
    expect(
      res.gradebookExplorer?.categories[0].students.some((s) => s.studentName === 'Luis Pérez')
    ).toBe(true);
  });

  it('detecta Quién falta y Similitud de última tarea en modo todos los cursos a 0 tokens', () => {
    expect(
      detectDirectTaskQuery(
        '¿Qué alumnos tienen entregas pendientes en las tareas de mis cursos habilitados?',
        false
      )
    ).toEqual({ type: 'all_courses_missing_students' });

    expect(
      detectDirectTaskQuery(
        'Comprueba si hay similitud o copias entre las entregas de la última tarea de mis cursos habilitados.',
        false
      )
    ).toEqual({ type: 'latest_task_similarity', scope: 'all' });
  });

  it('devuelve la ficha de alumnos pendientes de calificar a 0 tokens al pulsar X por corregir', async () => {
    const detected = detectDirectTaskQuery(
      '¿Qué alumnos faltan por corregir en la tarea "Memory poem" (curso ID: 72, tarea ID: 146)?',
      true
    );
    expect(detected).toEqual({
      type: 'task_pending_to_grade_students',
      courseId: 72,
      assignmentId: 146,
      taskName: 'Memory poem',
    });

    vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 11, fullname: 'Barbara Gardner' },
      { id: 12, fullname: 'Brian Franklin' },
      { id: 13, fullname: 'Joshua Knight' },
    ]);
    vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
      146: [
        { id: 1, userid: 11, attemptnumber: 0, timecreated: 1, timemodified: 1700000000, status: 'submitted', groupid: 0 },
        { id: 2, userid: 12, attemptnumber: 0, timecreated: 1, timemodified: 1700000100, status: 'submitted', groupid: 0 },
        { id: 3, userid: 13, attemptnumber: 0, timecreated: 1, timemodified: 1700000200, status: 'submitted', groupid: 0 },
      ],
    });
    vi.spyOn(mockClient, 'getAssignmentGrades').mockResolvedValue([
      { id: 9, userid: 13, grade: '8.50000', attemptnumber: 0, timecreated: 1, timemodified: 1, grader: 2 },
    ]);

    const res = await runDirectTaskQuery({
      query: {
        type: 'task_pending_to_grade_students',
        courseId: 72,
        assignmentId: 146,
        taskName: 'Memory poem',
      },
      client: mockClient,
      activeCourseId: 72,
      enabledCourses: [],
    });

    expect(res.pendingGradingList).toBeDefined();
    expect(res.pendingGradingList?.students.map((s) => s.studentName)).toEqual([
      'Barbara Gardner',
      'Brian Franklin',
    ]);
  });

  it('enruta Generar rúbrica y Calibrar modelo directamente sin LLM orquestador', () => {
    expect(
      detectDirectTaskQuery(
        'Genera la rúbrica de la tarea "Memory poem" (curso ID: 72, tarea ID: 146) a partir de su enunciado y muéstramela para revisarla.',
        true,
        true
      )
    ).toEqual({
      type: 'generate_rubric_direct',
      courseId: 72,
      assignmentId: 146,
      taskName: 'Memory poem',
    });

    expect(
      detectDirectTaskQuery(
        'Calibra el modelo de IA actual con entregas ya calificadas de la tarea "Memory poem" (curso ID: 72, tarea ID: 146) usando calibrate_grading_model.',
        true,
        true
      )
    ).toEqual({
      type: 'calibrate_model_direct',
      courseId: 72,
      assignmentId: 146,
      taskName: 'Memory poem',
    });
  });

  it('resuelve Revisar curso a 0 tokens devolviendo CourseReviewAttachment adaptado a curso vacío', async () => {
    expect(
      detectDirectTaskQuery('Revisa este curso y sugiéreme los siguientes pasos.', true)
    ).toEqual({ type: 'review_course' });

    const mockClient = {
      getCourseSections: vi.fn().mockResolvedValue([
        { section: 0, name: 'General', visible: true, modules: [{ id: 1, name: 'Avisos', modname: 'forum' }] },
      ]),
      getAssignments: vi.fn().mockResolvedValue([]),
    } as unknown as MoodleClient;

    const res = await runDirectTaskQuery({
      query: { type: 'review_course' },
      client: mockClient,
      activeCourseId: 385143,
      enabledCourses: [{ id: 385143, name: '3º ESO PIAR' }],
    });

    expect(res.courseReview).toBeDefined();
    expect(res.courseReview?.stage).toBe('empty');
    expect(res.courseReview?.actions.map((a) => a.id)).toEqual([
      'review_plan_course',
      'review_first_task',
      'review_configure_course',
    ]);
  });

  it('devuelve tarjeta compacta missingSubmissions en course_missing_students excluyendo tareas sin entrega y marcando restringidas', async () => {
    const mockClient = {
      getEnrolledUsers: vi.fn().mockResolvedValue([
        { id: 1, fullname: 'Ana López', roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] },
        { id: 2, fullname: 'Bruno Pérez', roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] },
      ]),
      getAssignments: vi.fn().mockResolvedValue([
        { id: 10, cmid: 1, course: 385143, name: 'Actividad 1', nosubmissions: 0, duedate: 0, cutoffdate: 0, gradingduedate: 0 },
        { id: 11, cmid: 2, course: 385143, name: 'Observación de aula', nosubmissions: 1, duedate: 0, cutoffdate: 0, gradingduedate: 0 },
        { id: 12, cmid: 3, course: 385143, name: 'Espai Scratch', nosubmissions: 0, duedate: 0, cutoffdate: 0, gradingduedate: 0 },
      ]),
      getCourseSections: vi.fn().mockResolvedValue([
        {
          section: 1,
          name: 'Tema 1',
          visible: true,
          modules: [
            { id: 1, name: 'Actividad 1', modname: 'assign' },
            { id: 3, name: 'Espai Scratch', modname: 'assign', hasRestriction: true },
          ],
        },
      ]),
      getSubmissions: vi.fn().mockResolvedValue({
        10: [{ id: 100, userid: 2, attemptnumber: 0, timecreated: 0, timemodified: 0, status: 'submitted', groupid: 0 }],
        12: [],
      }),
    } as unknown as MoodleClient;

    const res = await runDirectTaskQuery({
      query: { type: 'course_missing_students' },
      client: mockClient,
      activeCourseId: 385143,
      enabledCourses: [{ id: 385143, name: '3º ESO PIAR' }],
    });

    expect(res.missingSubmissions).toBeDefined();
    expect(res.missingSubmissions?.allTasks).toEqual([
      { id: 10, name: 'Actividad 1' },
      { id: 12, name: 'Espai Scratch', restricted: true },
    ]);
    // Espai Scratch está restringida -> auto-excluida del resumen (solo 1 alumno falta en Actividad 1)
    expect(res.text).toContain('**1** de 2 alumnos');
    expect(res.text).toContain('1 excluida');
    expect(res.text).not.toContain('Observación de aula');
  });

  it('omite el ID numérico "Curso 385143" cuando no hay nombre legible en enabledCourses', async () => {
    const mockClient = {
      getCourseSections: vi.fn().mockResolvedValue([]),
      getAssignments: vi.fn().mockResolvedValue([]),
    } as unknown as MoodleClient;

    const res = await runDirectTaskQuery({
      query: { type: 'review_course' },
      client: mockClient,
      activeCourseId: 385143,
      enabledCourses: [],
    });

    expect(res.text).not.toContain('385143');
    expect(res.text).not.toContain('Curso 385143');
    expect(res.courseReview?.courseName).toBe('');
  });

  it('descuenta las tareas ocultadas de Por corregir en Revisar curso', async () => {
    HiddenGradingTasksStore.reset();
    HiddenGradingTasksStore.setHidden(10, true);
    const mockClient = {
      getCourseSections: vi.fn().mockResolvedValue([
        { section: 1, name: 'Tema 1', visible: true, modules: [{ id: 1, name: 'Eval Inicial', modname: 'assign' }] },
      ]),
      getAssignments: vi.fn().mockResolvedValue([
        { id: 10, cmid: 1, course: 385143, name: 'Evaluación Inicial', nosubmissions: 0, duedate: 0, cutoffdate: 0, gradingduedate: 0 },
      ]),
      getSubmissions: vi.fn().mockResolvedValue({
        10: [{ id: 1, userid: 2, attemptnumber: 0, timecreated: 0, timemodified: 0, status: 'submitted', groupid: 0 }],
      }),
      getAssignmentsGrades: vi.fn().mockResolvedValue({ 10: [] }),
    } as unknown as MoodleClient;

    const res = await runDirectTaskQuery({
      query: { type: 'review_course' },
      client: mockClient,
      activeCourseId: 385143,
      enabledCourses: [{ id: 385143, name: '3º ESO PIAR' }],
    });

    expect(res.text).toContain('al día en correcciones');
    HiddenGradingTasksStore.reset();
  });

  it('audita el libro de calificaciones a 0 tokens devolviendo GradebookAuditAttachment', async () => {
    expect(
      detectDirectTaskQuery(
        'Audita el libro de calificaciones de este curso y revisa categorías, agregaciones y pesos.',
        true
      )
    ).toEqual({ type: 'gradebook_audit' });

    const mockClient = {
      getGradeItems: vi.fn().mockResolvedValue([
        {
          userid: 1,
          gradeitems: [
            { id: 1, itemname: 'Act 1', itemtype: 'mod', graderaw: 8, grademax: 10 },
            { id: 2, itemname: 'Act 2', itemtype: 'mod', graderaw: 7, grademax: 100 },
          ],
        },
      ]),
    } as unknown as MoodleClient;

    const res = await runDirectTaskQuery({
      query: { type: 'gradebook_audit' },
      client: mockClient,
      activeCourseId: 385143,
      enabledCourses: [{ id: 385143, name: '3º ESO PIAR' }],
    });

    expect(res.gradebookAudit).toBeDefined();
    expect(res.gradebookAudit?.healthy).toBe(false);
    expect(res.gradebookAudit?.issues.map((i) => i.id)).toEqual(['no_categories', 'mixed_scales']);
  });
});
