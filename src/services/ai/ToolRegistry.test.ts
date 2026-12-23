import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ToolRegistry } from './ToolRegistry';
import { MoodleClient } from '../moodle/MoodleClient';
import { OpenAiClient } from './OpenAiClient';
import { GradingDraftStore } from '../grading/GradingDraftStore';
import { RubricStore } from '../grading/RubricStore';
import type { MoodleProfile } from '../../types/moodle';

describe('ToolRegistry', () => {
  let mockClient: MoodleClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    RubricStore.clearAll();
    const profile: MoodleProfile = {
      id: 'test',
      name: 'Test',
      baseUrl: 'https://test.edu',
      authType: 'token',
      credentials: { token: 'tok' },
    };
    mockClient = new MoodleClient(profile);
  });

  it('devuelve la lista de herramientas con schemas OpenAPI correctos', () => {
    const tools = ToolRegistry.getTools();
    expect(tools.length).toBeGreaterThanOrEqual(4);

    const toolNames = tools.map((t) => t.function.name);
    expect(toolNames).toContain('get_courses');
    expect(toolNames).toContain('get_course_assignments');
    expect(toolNames).toContain('get_assignment_submissions');
    expect(toolNames).toContain('send_instant_message');
    expect(toolNames).toContain('list_upcoming_tasks');
    expect(toolNames).toContain('get_task_details');
    expect(toolNames).toContain('list_missing_submissions');
    expect(toolNames).toContain('list_quizzes');
    expect(toolNames).toContain('get_quiz_attempts');
    expect(toolNames).toContain('get_quiz_review');
    expect(toolNames).toContain('list_forums');
    expect(toolNames).toContain('get_forum_discussions');
    expect(toolNames).toContain('get_discussion_posts');
  });

  it('mantiene sincronizados 1 a 1 los schemas de MOODLE_TOOLS y los case de executeTool', () => {
    const declaredNames = ToolRegistry.getTools().map((t) => t.function.name);
    expect(new Set(declaredNames).size).toBe(declaredNames.length);

    const source = readFileSync(resolve(__dirname, 'ToolRegistry.ts'), 'utf8');
    const handledNames = [...source.matchAll(/^\s*case '([a-z0-9_]+)':/gm)].map((m) => m[1]);

    expect([...declaredNames].sort()).toEqual([...handledNames].sort());
  });

  it('ejecuta get_courses delegando en MoodleClient', async () => {
    vi.spyOn(mockClient, 'getCourses').mockResolvedValue([
      { id: 10, shortname: '1ESO', fullname: '1º ESO Tecnología', enrolledusercount: 24 },
    ]);

    const result = await ToolRegistry.executeTool('get_courses', '{}', mockClient);

    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.output);
    expect(parsed[0].id).toBe(10);
    expect(parsed[0].shortname).toBe('1ESO');
  });

  it('ejecuta get_course_assignments con validación de parámetros', async () => {
    vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([
      {
        id: 100,
        cmid: 50,
        course: 10,
        name: 'Práctica 1',
        nosubmissions: 0,
        duedate: 1774000000,
        cutoffdate: 0,
        gradingduedate: 0,
      },
    ]);

    // Error cuando falta course_id
    const errorResult = await ToolRegistry.executeTool('get_course_assignments', '{}', mockClient);
    expect(errorResult.isError).toBe(true);

    // Éxito con course_id (incluyendo conteos de entregas y taskList interactiva)
    vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
      100: [
        { id: 1, userid: 11, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'submitted', groupid: 0 },
        { id: 2, userid: 12, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'submitted', groupid: 0 },
        { id: 3, userid: 13, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'draft', groupid: 0 },
      ],
    });
    vi.spyOn(mockClient, 'getAssignmentsGrades').mockResolvedValue({
      100: [
        { id: 90, userid: 11, attemptnumber: 0, timemodified: 1, grade: '8.50000' },
        { id: 91, userid: 12, attemptnumber: 0, timemodified: 1, grade: '-1' },
      ],
    });

    const successResult = await ToolRegistry.executeTool(
      'get_course_assignments',
      JSON.stringify({ course_id: 10 }),
      mockClient
    );
    expect(successResult.isError).toBeFalsy();
    const parsed = JSON.parse(successResult.output);
    expect(parsed[0].name).toBe('Práctica 1');
    expect(parsed[0].submitted_count).toBe(2);
    expect(parsed[0].graded_count).toBe(1);
    expect(parsed[0].pending_to_grade).toBe(1);
    expect(successResult.taskList).toEqual({
      courseId: 10,
      tasks: [
        {
          id: 100,
          courseId: 10,
          name: 'Práctica 1',
          dueDate: new Date(1774000000 * 1000).toISOString(),
          submittedCount: 2,
          gradedCount: 1,
          pendingToGrade: 1,
          hasRubric: false,
        },
      ],
    });
  });

  it('ejecuta get_task_rubric y save_task_rubric sincronizando con el calendario de Moodle', async () => {
    vi.spyOn(mockClient, 'getCalendarEvents').mockResolvedValue([]);
    vi.spyOn(mockClient, 'createCalendarEvents').mockResolvedValue([
      { id: 500, name: '[EvaGrade_Rubrics_Sync]' },
    ]);

    const missing = await ToolRegistry.executeTool(
      'get_task_rubric',
      JSON.stringify({ assignment_id: 100 }),
      mockClient
    );
    expect(missing.isError).toBeFalsy();
    expect(JSON.parse(missing.output).found).toBe(false);

    const saved = await ToolRegistry.executeTool(
      'save_task_rubric',
      JSON.stringify({
        assignment_id: 100,
        task_title: 'Práctica 1',
        criteria: [
          { name: 'Funcionalidad', description: 'Cumple requisitos', weight: 60 },
          { name: 'Claridad', description: 'Código limpio', weight: 40 },
        ],
      }),
      mockClient
    );
    expect(saved.isError).toBeFalsy();
    const savedParsed = JSON.parse(saved.output);
    expect(savedParsed.saved).toBe(true);
    expect(savedParsed.synced_to_moodle).toBe(true);

    const found = await ToolRegistry.executeTool(
      'get_task_rubric',
      JSON.stringify({ assignment_id: 100 }),
      mockClient
    );
    const foundParsed = JSON.parse(found.output);
    expect(foundParsed.found).toBe(true);
    expect(foundParsed.criteria).toHaveLength(2);
  });

  it('ejecuta send_instant_message con éxito', async () => {
    vi.spyOn(mockClient, 'sendInstantMessage').mockResolvedValue({
      msgid: 9999,
    });

    const result = await ToolRegistry.executeTool(
      'send_instant_message',
      JSON.stringify({ user_id: 42, message: 'Hola alumno' }),
      mockClient
    );

    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.output);
    expect(parsed.success).toBe(true);
    expect(parsed.message_id).toBe(9999);
  });

  it('ejecuta get_enrolled_users con éxito', async () => {
    vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 351445, fullname: 'García Pérez, Lucía', username: 'lgarcia' },
    ]);

    const result = await ToolRegistry.executeTool(
      'get_enrolled_users',
      JSON.stringify({ course_id: 385144 }),
      mockClient
    );

    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.output);
    expect(parsed[0].fullname).toBe('García Pérez, Lucía');
    expect(parsed[0].id).toBe(351445);
  });

  it('ejecuta get_pending_students identificando rezagados por nombre', async () => {
    vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 101, fullname: 'Alumno Uno' },
      { id: 102, fullname: 'Alumno Dos' },
    ]);

    vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
      501: [
        {
          id: 1,
          userid: 101,
          status: 'submitted',
          attemptnumber: 1,
          timecreated: 1000,
          timemodified: 1000,
          groupid: 0,
        },
      ],
    });

    const result = await ToolRegistry.executeTool(
      'get_pending_students',
      JSON.stringify({ course_id: 385144, assignment_id: 501 }),
      mockClient
    );

    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.output);
    expect(parsed.pending_count).toBe(1);
    expect(parsed.pending_students[0].fullname).toBe('Alumno Dos');
    expect(parsed.pending_students[0].user_id).toBe(102);
  });

  it('ejecuta get_student_submission_content devolviendo análisis', async () => {
    vi.spyOn(mockClient, 'getSubmissionAnalysis').mockResolvedValue({
      assignmentId: 501,
      userId: 101,
      status: 'submitted',
      timeModified: '2026-10-01T12:00:00.000Z',
      onlineText: 'Enlace a proyecto',
      files: [],
    });

    const result = await ToolRegistry.executeTool(
      'get_student_submission_content',
      JSON.stringify({ assignment_id: 501, user_id: 101 }),
      mockClient
    );

    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.output);
    expect(parsed.assignment_id).toBe(501);
    expect(parsed.online_text).toBe('Enlace a proyecto');
  });

  it('ejecuta save_student_grade con éxito', async () => {
    vi.spyOn(mockClient, 'saveGrade').mockResolvedValue(true);

    const result = await ToolRegistry.executeTool(
      'save_student_grade',
      JSON.stringify({
        assignment_id: 501,
        user_id: 101,
        grade: 9.0,
        feedback: '¡Excelente trabajo con los bucles!',
      }),
      mockClient
    );

    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.output);
    expect(parsed.success).toBe(true);
    expect(parsed.grade).toBe(9.0);
  });
  describe('calificaciones', () => {
    const gradeItems = (graderaw: number | null) => [
      { id: 1, itemname: 'Práctica 1', itemtype: 'mod', itemmodule: 'assign', graderaw, grademax: 10 },
    ];

    it('get_course_gradebook devuelve notas y estadísticas', async () => {
      vi.spyOn(mockClient, 'getGradeItems').mockResolvedValue([
        { userid: 1, userfullname: 'Ana', gradeitems: gradeItems(8) },
        { userid: 2, userfullname: 'Luis', gradeitems: gradeItems(3) },
        { userid: 3, userfullname: 'Eva', gradeitems: gradeItems(null) },
      ]);
      vi.spyOn(mockClient, 'getUserNameMap').mockResolvedValue(new Map());

      const res = await ToolRegistry.executeTool('get_course_gradebook', '{"course_id":10}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(parsed.total_students).toBe(3);
      expect(parsed.statistics[0]).toMatchObject({ graded: 2, average: 5.5, passed: 1, failed: 1 });
    });

    it('get_course_gradebook valida course_id', async () => {
      const res = await ToolRegistry.executeTool('get_course_gradebook', '{}', mockClient);
      expect(res.isError).toBe(true);
    });

    it('get_student_grades devuelve las notas del alumno', async () => {
      const spy = vi.spyOn(mockClient, 'getGradeItems').mockResolvedValue([
        { userid: 5, userfullname: 'Ana', gradeitems: gradeItems(9) },
      ]);
      const res = await ToolRegistry.executeTool('get_student_grades', '{"course_id":10,"user_id":5}', mockClient);
      expect(spy).toHaveBeenCalledWith(10, 5);
      const parsed = JSON.parse(res.output);
      expect(parsed.fullname).toBe('Ana');
      expect(parsed.grades[0].grade).toBe(9);
    });

    it('get_student_grades da error si no hay datos o faltan parámetros', async () => {
      vi.spyOn(mockClient, 'getGradeItems').mockResolvedValue([]);
      expect((await ToolRegistry.executeTool('get_student_grades', '{"course_id":10}', mockClient)).isError).toBe(true);
      expect((await ToolRegistry.executeTool('get_student_grades', '{"course_id":10,"user_id":5}', mockClient)).isError).toBe(true);
    });

    it('get_grading_summary clasifica entregados, calificados y sin entregar', async () => {
      vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
        { id: 1, fullname: 'Ana' },
        { id: 2, fullname: 'Luis' },
        { id: 3, fullname: 'Eva' },
      ] as never);
      vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
        7: [
          { id: 1, userid: 1, status: 'submitted' },
          { id: 2, userid: 2, status: 'submitted' },
        ],
      } as never);
      vi.spyOn(mockClient, 'getAssignmentGrades').mockResolvedValue([
        { id: 1, userid: 1, attemptnumber: 0, timemodified: 1, grade: '8.00000' },
        { id: 2, userid: 2, attemptnumber: 0, timemodified: 1, grade: '-1.00000' },
      ]);

      const res = await ToolRegistry.executeTool('get_grading_summary', '{"course_id":10,"assignment_id":7}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(parsed).toMatchObject({
        total_enrolled: 3,
        submitted_count: 2,
        graded_count: 1,
        pending_to_grade_count: 1,
        not_submitted_count: 1,
      });
      expect(parsed.pending_to_grade[0].fullname).toBe('Luis');
      expect(parsed.not_submitted[0].fullname).toBe('Eva');
    });
  });
  describe('plazos y entregas', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const mk = (id: number, name: string, duedate: number) => ({
      id, cmid: id, course: 10, name, nosubmissions: 0, duedate, cutoffdate: 0, gradingduedate: 0,
    });

    it('list_upcoming_tasks filtra por ventana y ordena por fecha', async () => {
      vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([
        mk(1, 'Lejana', nowSec + 40 * 86400),
        mk(2, 'Pasada', nowSec - 86400),
        mk(3, 'Segunda', nowSec + 5 * 86400),
        mk(4, 'Primera', nowSec + 2 * 86400),
      ]);
      const res = await ToolRegistry.executeTool('list_upcoming_tasks', '{"course_id":10,"days":14}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(parsed.tasks.map((t: { name: string }) => t.name)).toEqual(['Primera', 'Segunda']);
    });

    it('list_upcoming_tasks sin course_id usa todos los cursos', async () => {
      vi.spyOn(mockClient, 'getCourses').mockResolvedValue([
        { id: 10, shortname: '1ESO', fullname: '1º', enrolledusercount: 1 },
      ]);
      const spy = vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([mk(3, 'T', nowSec + 86400)]);
      const res = await ToolRegistry.executeTool('list_upcoming_tasks', '{}', mockClient);
      expect(spy).toHaveBeenCalledWith([10]);
      expect(JSON.parse(res.output).tasks[0].course).toBe('1ESO');
    });

    it('list_upcoming_tasks valida days', async () => {
      const res = await ToolRegistry.executeTool('list_upcoming_tasks', '{"days":-1}', mockClient);
      expect(res.isError).toBe(true);
    });

    it('get_task_details devuelve el enunciado en texto plano', async () => {
      vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([
        { ...mk(7, 'Reto', nowSec + 86400), intro: '<p>Haz <b>esto</b></p><p>Y esto</p>', grade: 10 },
      ]);
      const res = await ToolRegistry.executeTool('get_task_details', '{"course_id":10,"assignment_id":7}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(parsed.description).toContain('Haz esto');
      expect(parsed.description).not.toContain('<');
      expect(parsed.max_grade).toBe(10);
    });

    it('get_task_details da error si la tarea no existe o faltan parámetros', async () => {
      vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([]);
      expect((await ToolRegistry.executeTool('get_task_details', '{"course_id":10,"assignment_id":7}', mockClient)).isError).toBe(true);
      expect((await ToolRegistry.executeTool('get_task_details', '{}', mockClient)).isError).toBe(true);
    });

    it('list_missing_submissions agrupa por tarea y por alumno solo con plazos vencidos', async () => {
      vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([
        mk(1, 'Vencida A', nowSec - 86400),
        mk(2, 'Vencida B', nowSec - 2 * 86400),
        mk(3, 'Abierta', nowSec + 86400),
      ]);
      vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
        { id: 1, fullname: 'Ana' },
        { id: 2, fullname: 'Luis' },
      ] as never);
      const subs = vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
        1: [{ id: 1, userid: 1, status: 'submitted' }],
        2: [],
      } as never);

      const res = await ToolRegistry.executeTool('list_missing_submissions', '{"course_id":10}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(subs).toHaveBeenCalledWith([1, 2]);
      expect(parsed.by_assignment).toHaveLength(2);
      expect(parsed.by_assignment[0].missing_count).toBe(1);
      expect(parsed.by_student[0]).toMatchObject({ fullname: 'Luis', missing_count: 2 });
      expect(parsed.by_student[1]).toMatchObject({ fullname: 'Ana', missing_count: 1 });
    });

    it('list_missing_submissions valida course_id', async () => {
      expect((await ToolRegistry.executeTool('list_missing_submissions', '{}', mockClient)).isError).toBe(true);
    });
  });
  describe('cuestionarios', () => {
    const quiz = { id: 5, course: 10, coursemodule: 1, name: 'Test 1', grade: 10, sumgrades: 20, timelimit: 1800, attempts: 2 };

    it('list_quizzes resume los cuestionarios del curso', async () => {
      vi.spyOn(mockClient, 'getQuizzes').mockResolvedValue([quiz]);
      const res = await ToolRegistry.executeTool('list_quizzes', '{"course_id":10}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(parsed[0]).toMatchObject({ id: 5, name: 'Test 1', time_limit_minutes: 30, max_grade: 10, attempts_allowed: 2 });
    });

    it('list_quizzes valida course_id', async () => {
      expect((await ToolRegistry.executeTool('list_quizzes', '{}', mockClient)).isError).toBe(true);
    });

    it('get_quiz_attempts escala las notas y separa a quien no ha intentado', async () => {
      vi.spyOn(mockClient, 'getQuizzes').mockResolvedValue([quiz]);
      vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
        { id: 1, fullname: 'Ana' },
        { id: 2, fullname: 'Luis' },
      ] as never);
      vi.spyOn(mockClient, 'getQuizAttempts').mockImplementation(async (_q, userId) =>
        userId === 1
          ? [
              { id: 11, quiz: 5, userid: 1, attempt: 1, state: 'finished', timestart: 1, timefinish: 2, sumgrades: 10 },
              { id: 12, quiz: 5, userid: 1, attempt: 2, state: 'finished', timestart: 3, timefinish: 4, sumgrades: 16 },
            ]
          : []
      );

      const res = await ToolRegistry.executeTool('get_quiz_attempts', '{"course_id":10,"quiz_id":5}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(parsed.students_with_attempts).toBe(1);
      expect(parsed.students[0]).toMatchObject({ fullname: 'Ana', attempts_count: 2, last_attempt_id: 12, last_score: 8, best_score: 8 });
      expect(parsed.no_attempts[0].fullname).toBe('Luis');
    });

    it('get_quiz_attempts con user_id solo consulta a ese alumno', async () => {
      vi.spyOn(mockClient, 'getQuizzes').mockResolvedValue([quiz]);
      vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
        { id: 1, fullname: 'Ana' },
        { id: 2, fullname: 'Luis' },
      ] as never);
      const spy = vi.spyOn(mockClient, 'getQuizAttempts').mockResolvedValue([]);
      await ToolRegistry.executeTool('get_quiz_attempts', '{"course_id":10,"quiz_id":5,"user_id":2}', mockClient);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(5, 2);
    });

    it('get_quiz_attempts da error si el cuestionario no existe o faltan parámetros', async () => {
      vi.spyOn(mockClient, 'getQuizzes').mockResolvedValue([]);
      vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([]);
      expect((await ToolRegistry.executeTool('get_quiz_attempts', '{"course_id":10,"quiz_id":5}', mockClient)).isError).toBe(true);
      expect((await ToolRegistry.executeTool('get_quiz_attempts', '{"course_id":10}', mockClient)).isError).toBe(true);
    });

    it('get_quiz_review devuelve las preguntas en texto plano', async () => {
      vi.spyOn(mockClient, 'getQuizAttemptReview').mockResolvedValue({
        grade: '8.00',
        attempt: { id: 12, quiz: 5, userid: 1, attempt: 2, state: 'finished', timestart: 1, timefinish: 2, sumgrades: 16 },
        questions: [{ slot: 1, type: 'multichoice', state: 'gradedright', mark: '1.00', maxmark: 1, html: '<div>¿Qué es <b>HTML</b>?</div>' }],
      });
      const res = await ToolRegistry.executeTool('get_quiz_review', '{"attempt_id":12}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(parsed.grade).toBe('8.00');
      expect(parsed.questions[0]).toMatchObject({ number: 1, state: 'gradedright', max_mark: 1 });
      expect(parsed.questions[0].text).toContain('¿Qué es HTML?');
      expect(parsed.questions[0].text).not.toContain('<');
    });

    it('get_quiz_review valida attempt_id', async () => {
      expect((await ToolRegistry.executeTool('get_quiz_review', '{}', mockClient)).isError).toBe(true);
    });

    it('get_quiz_questions devuelve pista sumgrades y aviso si faltan credenciales web', async () => {
      vi.spyOn(mockClient, 'getQuizzes').mockResolvedValue([
        { ...quiz, coursemodule: 9901, sumgrades: 10 },
      ]);
      const res = await ToolRegistry.executeTool(
        'get_quiz_questions',
        '{"course_id":10,"quiz_id":5}',
        mockClient
      );
      expect(res.isError).toBeFalsy();
      const parsed = JSON.parse(res.output);
      expect(parsed).toMatchObject({
        quiz_id: 5,
        cmid: 9901,
        sumgrades: 10,
        has_questions_hint: true,
      });
      expect(parsed.warning).toBeTruthy();
    });

    it('get_quiz_questions valida parámetros requeridos', async () => {
      expect((await ToolRegistry.executeTool('get_quiz_questions', '{"course_id":10}', mockClient)).isError).toBe(true);
    });
  });

  describe('foros', () => {
    it('list_forums lista los foros con descripción en texto plano', async () => {
      vi.spyOn(mockClient, 'getForums').mockResolvedValue([
        { id: 3, course: 10, name: 'Avisos', type: 'news', intro: '<p>Novedades</p>', numdiscussions: 4 },
      ]);
      const res = await ToolRegistry.executeTool('list_forums', '{"course_id":10}', mockClient);
      expect(JSON.parse(res.output)[0]).toMatchObject({ id: 3, name: 'Avisos', discussions: 4, description: 'Novedades' });
      expect((await ToolRegistry.executeTool('list_forums', '{}', mockClient)).isError).toBe(true);
    });

    it('get_forum_discussions devuelve los debates y respeta el límite', async () => {
      const spy = vi.spyOn(mockClient, 'getForumDiscussions').mockResolvedValue([
        { id: 1, discussion: 100, name: 'Duda', subject: 'Duda', userfullname: 'Ana', created: 1774000000, modified: 1774000100, numreplies: 2, message: '<p>¿Cómo se entrega?</p>' },
        { id: 2, discussion: 101, name: 'Otra', created: 1774000000, modified: 1774000000, message: 'x' },
      ]);
      const res = await ToolRegistry.executeTool('get_forum_discussions', '{"forum_id":3,"limit":1}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(spy).toHaveBeenCalledWith(3, 1);
      expect(parsed).toHaveLength(1);
      expect(parsed[0]).toMatchObject({ discussion_id: 100, author: 'Ana', replies: 2, preview: '¿Cómo se entrega?' });
    });

    it('get_forum_discussions valida parámetros', async () => {
      expect((await ToolRegistry.executeTool('get_forum_discussions', '{}', mockClient)).isError).toBe(true);
      expect((await ToolRegistry.executeTool('get_forum_discussions', '{"forum_id":3,"limit":-2}', mockClient)).isError).toBe(true);
    });

    it('get_discussion_posts devuelve los mensajes en texto plano', async () => {
      vi.spyOn(mockClient, 'getDiscussionPosts').mockResolvedValue([
        { id: 1, parentid: 0, subject: 'Duda', message: '<p>Hola</p>', timecreated: 1774000000, author: { fullname: 'Ana' } },
        { id: 2, parentid: 1, subject: 'Re: Duda', message: '<p>Respuesta</p>', timecreated: 1774000500, author: { fullname: 'Rubén' } },
      ]);
      const res = await ToolRegistry.executeTool('get_discussion_posts', '{"discussion_id":100}', mockClient);
      const parsed = JSON.parse(res.output);
      expect(parsed).toHaveLength(2);
      expect(parsed[1]).toMatchObject({ reply_to: 1, author: 'Rubén', text: 'Respuesta' });
      expect((await ToolRegistry.executeTool('get_discussion_posts', '{}', mockClient)).isError).toBe(true);
    });
  });

  describe('corrección avanzada (similitud, borradores y lotes)', () => {
    beforeEach(() => {
      GradingDraftStore.clearAll();
    });

    it('extrae imágenes de get_student_submission_content fuera del JSON para visión multimodal', async () => {
      vi.spyOn(mockClient, 'getSubmissionAnalysis').mockResolvedValue({
        assignmentId: 50,
        userId: 7,
        status: 'submitted',
        timeModified: '2026-11-20T10:00:00.000Z',
        files: [
          {
            filename: 'captura.png',
            filesize: 1200,
            analysis: {
              isScratch: false,
              fileName: 'captura.png',
              fileType: 'png',
              content: '[Imagen]',
              lineCount: 1,
              imageDataUrl: 'data:image/png;base64,AAAA',
            },
          },
        ],
      });

      const res = await ToolRegistry.executeTool(
        'get_student_submission_content',
        JSON.stringify({ assignment_id: 50, user_id: 7 }),
        mockClient
      );

      expect(res.isError).toBeFalsy();
      expect(res.images).toEqual([{ filename: 'captura.png', dataUrl: 'data:image/png;base64,AAAA' }]);
      expect(res.output).not.toContain('data:image/png;base64,AAAA');
      expect(JSON.parse(res.output).files[0].analysis.has_image_attached).toBe(true);
    });

    it('check_task_similarity detecta entregas copiadas', async () => {
      vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
        200: [
          { id: 1, userid: 1, attemptnumber: 0, timecreated: 0, timemodified: 10, status: 'submitted', groupid: 0 },
          { id: 2, userid: 2, attemptnumber: 0, timecreated: 0, timemodified: 10, status: 'submitted', groupid: 0 },
        ],
      });
      vi.spyOn(mockClient, 'getUserNameMap').mockResolvedValue(
        new Map([
          [1, 'Ana'],
          [2, 'Luis'],
        ])
      );
      vi.spyOn(mockClient, 'getSubmissionAnalysis').mockImplementation(async (_aid, uid) => ({
        assignmentId: 200,
        userId: uid,
        status: 'submitted',
        timeModified: null,
        files: [
          {
            filename: 'solucion.py',
            filesize: 80,
            analysis: {
              isScratch: false,
              fileName: 'solucion.py',
              fileType: 'py',
              content: `# autor ${uid}\ndef hola():\n    print("hola")\n`,
              lineCount: 3,
            },
          },
        ],
      }));

      const res = await ToolRegistry.executeTool(
        'check_task_similarity',
        JSON.stringify({ course_id: 10, assignment_id: 200 }),
        mockClient
      );
      expect(res.isError).toBeFalsy();
      const parsed = JSON.parse(res.output);
      expect(parsed.flaggedCount).toBe(1);
      expect(parsed.flaggedPairs[0].percentage).toBe(100);
    });

    it('gestiona el ciclo completo de borradores: listar, actualizar y publicar en Moodle', async () => {
      GradingDraftStore.saveDraft({
        assignmentId: 300,
        courseId: 10,
        assignmentName: 'Reto Calc',
        userId: 5,
        studentName: 'Sofía',
        grade: 7.5,
        maxGrade: 10,
        feedback: 'Bien, falta una fórmula.',
        status: 'draft',
      });

      const listRes = await ToolRegistry.executeTool(
        'list_grading_drafts',
        JSON.stringify({ assignment_id: 300 }),
        mockClient
      );
      expect(JSON.parse(listRes.output).total).toBe(1);

      const updRes = await ToolRegistry.executeTool(
        'update_grading_draft',
        JSON.stringify({ assignment_id: 300, user_id: 5, grade: 8.5, feedback: 'Revisado: muy bien.' }),
        mockClient
      );
      expect(JSON.parse(updRes.output).draft.grade).toBe(8.5);

      const saveSpy = vi.spyOn(mockClient, 'saveGrade').mockResolvedValue(true);
      const pubRes = await ToolRegistry.executeTool(
        'publish_grading_drafts',
        JSON.stringify({ assignment_id: 300 }),
        mockClient
      );
      const pubParsed = JSON.parse(pubRes.output);
      expect(pubParsed.published_count).toBe(1);
      expect(saveSpy).toHaveBeenCalledWith({
        assignmentId: 300,
        userId: 5,
        grade: 8.5,
        feedbackText: 'Revisado: muy bien.',
      });
      expect(GradingDraftStore.getDraft(300, 5)?.status).toBe('published');
    });

    it('grade_assignment_batch valida que exista aiClient en contexto', async () => {
      const errRes = await ToolRegistry.executeTool(
        'grade_assignment_batch',
        JSON.stringify({ course_id: 10, assignment_id: 100 }),
        mockClient
      );
      expect(errRes.isError).toBe(true);

      const aiClient = new OpenAiClient({
        baseUrl: 'https://api.test/v1',
        apiKey: 'k',
        model: 'm',
      });
      vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([]);
      vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([]);
      vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({ 100: [] });
      vi.spyOn(mockClient, 'getAssignmentGrades').mockResolvedValue([]);

      const okRes = await ToolRegistry.executeTool(
        'grade_assignment_batch',
        JSON.stringify({ course_id: 10, assignment_id: 100 }),
        mockClient,
        { aiClient }
      );
      expect(okRes.isError).toBeFalsy();
      expect(JSON.parse(okRes.output).evaluated_count).toBe(0);
      expect(okRes.pendingApproval).toBeUndefined();
    });

    it('grade_assignment_batch devuelve pendingApproval con botones para revisar y publicar salvo en draft_only', async () => {
      const aiClient = new OpenAiClient({
        baseUrl: 'https://api.test/v1',
        apiKey: 'k',
        model: 'm',
      });
      vi.spyOn(aiClient, 'createChatCompletionStream').mockResolvedValue({
        id: 'c1',
        object: 'chat.completion',
        created: 1,
        model: 'm',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: JSON.stringify({
                grade: 8.5,
                feedback: 'Buen trabajo general.',
                confidence: 'high',
                summary: 'Entrega completa',
              }),
            },
          },
        ],
      });
      vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([
        { id: 105, cmid: 55, course: 10, name: 'Práctica 1', nosubmissions: 0, duedate: 0, cutoffdate: 0, gradingduedate: 0, grade: 10, intro: '<p>Enunciado</p>' },
      ]);
      vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
        { id: 21, fullname: 'Marta Soler' },
      ]);
      vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
        105: [
          { id: 1, userid: 21, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
        ],
      });
      vi.spyOn(mockClient, 'getAssignmentGrades').mockResolvedValue([]);
      vi.spyOn(mockClient, 'getSubmissionAnalysis').mockResolvedValue({
        assignmentId: 105,
        userId: 21,
        status: 'submitted',
        timeModified: '2026-12-05T10:00:00.000Z',
        onlineText: 'Mi respuesta completa',
        files: [],
      });

      const confirmRes = await ToolRegistry.executeTool(
        'grade_assignment_batch',
        JSON.stringify({ course_id: 10, assignment_id: 105 }),
        mockClient,
        { aiClient, gradePublishMode: 'confirm' }
      );
      expect(confirmRes.isError).toBeFalsy();
      expect(JSON.parse(confirmRes.output).review_card_shown).toBe(true);
      expect(confirmRes.pendingApproval).toBeDefined();
      expect(confirmRes.pendingApproval?.assignmentName).toBe('Práctica 1');
      expect(confirmRes.pendingApproval?.items).toHaveLength(1);
      expect(confirmRes.pendingApproval?.items[0].studentName).toBe('Marta Soler');
      expect(confirmRes.pendingApproval?.items[0].grade).toBe(8.5);

      const draftOnlyRes = await ToolRegistry.executeTool(
        'grade_assignment_batch',
        JSON.stringify({ course_id: 10, assignment_id: 105, include_already_graded: true }),
        mockClient,
        { aiClient, gradePublishMode: 'draft_only' }
      );
      expect(draftOnlyRes.isError).toBeFalsy();
      expect(JSON.parse(draftOnlyRes.output).review_card_shown).toBe(false);
      expect(draftOnlyRes.pendingApproval).toBeUndefined();
    });

    it('en modo draft_only bloquea la subida en save_student_grade y publish_grading_drafts', async () => {
      const saveSpy = vi.spyOn(mockClient, 'saveGrade').mockResolvedValue(true);

      const singleRes = await ToolRegistry.executeTool(
        'save_student_grade',
        JSON.stringify({ assignment_id: 400, user_id: 9, grade: 8, feedback: 'Bien' }),
        mockClient,
        { gradePublishMode: 'draft_only' }
      );
      expect(saveSpy).not.toHaveBeenCalled();
      expect(JSON.parse(singleRes.output).blocked_by_policy).toBe(true);
      expect(GradingDraftStore.getDraft(400, 9)?.grade).toBe(8);

      const batchRes = await ToolRegistry.executeTool(
        'publish_grading_drafts',
        JSON.stringify({ assignment_id: 400 }),
        mockClient,
        { gradePublishMode: 'draft_only' }
      );
      expect(saveSpy).not.toHaveBeenCalled();
      expect(JSON.parse(batchRes.output).blocked_by_policy).toBe(true);
    });

    it('en modo confirm intercepta la subida y devuelve pendingApproval sin llamar a Moodle', async () => {
      const saveSpy = vi.spyOn(mockClient, 'saveGrade').mockResolvedValue(true);

      const singleRes = await ToolRegistry.executeTool(
        'save_student_grade',
        JSON.stringify({ assignment_id: 401, user_id: 12, grade: 9, feedback: 'Genial' }),
        mockClient,
        { gradePublishMode: 'confirm' }
      );
      expect(saveSpy).not.toHaveBeenCalled();
      expect(JSON.parse(singleRes.output).requires_user_confirmation).toBe(true);
      expect(singleRes.pendingApproval?.items).toHaveLength(1);
      expect(singleRes.pendingApproval?.items[0].grade).toBe(9);

      const batchRes = await ToolRegistry.executeTool(
        'publish_grading_drafts',
        JSON.stringify({ assignment_id: 401 }),
        mockClient,
        { gradePublishMode: 'confirm' }
      );
      expect(saveSpy).not.toHaveBeenCalled();
      expect(batchRes.pendingApproval?.items).toHaveLength(1);
    });

    it('filtra get_courses a enabledCourseIds, bloquea cursos no habilitados y usa activeCourseId por defecto', async () => {
      vi.spyOn(mockClient, 'getCourses').mockResolvedValue([
        { id: 385141, shortname: '1ESO', fullname: '1º ESO TRDR' },
        { id: 385142, shortname: '2ESO', fullname: '2º ESO PIAR' },
        { id: 999999, shortname: 'OLD', fullname: 'Curso antiguo' },
      ]);

      const coursesRes = await ToolRegistry.executeTool('get_courses', '{}', mockClient, {
        enabledCourseIds: [385141, 385142],
        activeCourseId: 385142,
      });
      const list = JSON.parse(coursesRes.output);
      expect(list).toHaveLength(2);
      expect(list.find((c: { id: number }) => c.id === 999999)).toBeUndefined();
      expect(list.find((c: { id: number }) => c.id === 385142).active).toBe(true);

      // Bloquear acceso a curso no habilitado
      const blockedRes = await ToolRegistry.executeTool(
        'get_course_assignments',
        JSON.stringify({ course_id: 999999 }),
        mockClient,
        { enabledCourseIds: [385141, 385142] }
      );
      expect(blockedRes.isError).toBe(true);
      expect(blockedRes.output).toContain('no está habilitado');

      // Usar activeCourseId si el LLM omite course_id
      const assignSpy = vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([]);
      const okRes = await ToolRegistry.executeTool('get_course_assignments', '{}', mockClient, {
        enabledCourseIds: [385141, 385142],
        activeCourseId: 385142,
      });
      expect(okRes.isError).toBeFalsy();
      expect(assignSpy).toHaveBeenCalledWith([385142]);
    });
  });

  describe('send_bulk_reminders (human-in-the-loop)', () => {
    it('prepara tarjeta con alumnos pendientes de una tarea aplicando exclude_user_ids sin enviar mensajes', async () => {
      const sendSpy = vi.spyOn(mockClient, 'sendInstantMessage');
      vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
        { id: 1, fullname: 'Ana López' },
        { id: 2, fullname: 'Sergio Franco' },
        { id: 3, fullname: 'Luis Pérez' },
      ]);
      vi.spyOn(mockClient, 'getSubmissions').mockResolvedValue({
        500: [{ id: 1, userid: 1, status: 'submitted', timemodified: 1000, groupid: 0 }],
      });
      vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([
        {
          id: 500,
          cmid: 50,
          course: 385142,
          name: 'Práctica Scratch',
          nosubmissions: 0,
          duedate: 0,
          cutoffdate: 0,
          gradingduedate: 0,
        },
      ]);

      const res = await ToolRegistry.executeTool(
        'send_bulk_reminders',
        JSON.stringify({
          course_id: 385142,
          assignment_id: 500,
          exclude_user_ids: [2],
          message: 'Hola {nombre}, recuerda entregar la práctica.',
        }),
        mockClient
      );

      expect(res.isError).toBeFalsy();
      expect(sendSpy).not.toHaveBeenCalled();
      expect(res.pendingBulkReminder).toBeDefined();
      expect(res.pendingBulkReminder?.assignmentName).toBe('Práctica Scratch');
      expect(res.pendingBulkReminder?.recipients).toEqual([{ userId: 3, fullname: 'Luis Pérez' }]);
    });

    it('soporta user_ids explícitos sin requerir assignment_id', async () => {
      vi.spyOn(mockClient, 'getEnrolledUsers').mockResolvedValue([
        { id: 10, fullname: 'Marta Ruiz' },
        { id: 11, fullname: 'Carlos Gil' },
      ]);

      const res = await ToolRegistry.executeTool(
        'send_bulk_reminders',
        JSON.stringify({
          course_id: 385142,
          user_ids: [10, 11],
          message: 'Recordatorio de examen mañana.',
          title: 'Aviso examen',
        }),
        mockClient
      );

      expect(res.isError).toBeFalsy();
      expect(res.pendingBulkReminder?.assignmentName).toBe('Aviso examen');
      expect(res.pendingBulkReminder?.recipients).toHaveLength(2);
    });
  });

  describe('getToolsForGroups (carga bajo demanda independiente del idioma)', () => {
    it('empieza solo con las 4 herramientas core + enable_tool_group para ahorrar tokens en cualquier idioma', () => {
      const initial = ToolRegistry.getToolsForGroups([]);
      const names = initial.map((t) => t.function.name);

      expect(initial).toHaveLength(5);
      expect(names).toContain('get_courses');
      expect(names).toContain('get_course_assignments');
      expect(names).toContain('enable_tool_group');
      expect(names).not.toContain('draft_course_blueprint');
      expect(names).not.toContain('list_forums');
    });

    it('añade las herramientas del grupo habilitado manteniendo enable_tool_group disponible para otros grupos', () => {
      const authoring = ToolRegistry.getToolsForGroups(['authoring']);
      const names = authoring.map((t) => t.function.name);

      expect(names).toContain('list_course_sections');
      expect(names).toContain('draft_course_blueprint');
      expect(names).toContain('draft_moodle_resource');
      expect(names).toContain('enable_tool_group');
      expect(names).not.toContain('list_forums');
    });

    it('oculta enable_tool_group cuando ya están todos los grupos cargados', () => {
      const all = ToolRegistry.getToolsForGroups([
        'rubrics',
        'grading',
        'gradebook',
        'deadlines',
        'messaging',
        'quizzes',
        'forums',
        'authoring',
      ]);
      expect(all.map((t) => t.function.name)).not.toContain('enable_tool_group');
      expect(all.length).toBe(ToolRegistry.getTools().length);
    });
  });

  describe('authoring de tareas y páginas (borradores Human-in-the-Loop)', () => {
    it('draft_moodle_assignment devuelve tarjeta editable oculta por defecto sin publicar en Moodle', async () => {
      const client = new MoodleClient({
        id: 'p1',
        name: 'Test',
        baseUrl: 'https://moodle.test',
        authType: 'token',
        credentials: { token: 'tok' },
      });
      vi.spyOn(client, 'getCourseSections').mockResolvedValue([
        { section: 0, name: 'General', visible: true, modules: [] },
        { section: 1, name: 'Tema 1', visible: true, modules: [] },
      ]);

      const res = await ToolRegistry.executeTool(
        'draft_moodle_assignment',
        JSON.stringify({
          course_id: 10,
          section: 1,
          title: 'Práctica Bucles',
          intro_html: '<p>Crea un bucle en Python.</p>',
          due_date_iso: '2026-12-30T23:59',
        }),
        client
      );

      expect(res.isError).toBeUndefined();
      expect(res.pendingContentPublish).toBeDefined();
      expect(res.pendingContentPublish?.kind).toBe('assignment');
      expect(res.pendingContentPublish?.visible).toBe(false);
      expect(res.pendingContentPublish?.availableSections).toHaveLength(2);
    });

    it('draft_moodle_section prepara borrador de nueva sección al final del curso oculta por defecto', async () => {
      const client = new MoodleClient({
        id: 'p1',
        name: 'Test',
        baseUrl: 'https://moodle.test',
        authType: 'token',
        credentials: { token: 'tok' },
      });
      vi.spyOn(client, 'getCourseSections').mockResolvedValue([
        { id: 10, section: 0, name: 'General', visible: true, modules: [] },
        { id: 11, section: 1, name: 'Tema 1', visible: true, modules: [] },
      ]);

      const res = await ToolRegistry.executeTool(
        'draft_moodle_section',
        JSON.stringify({
          course_id: 10,
          title: 'Unidad 2: HTML5',
          summary_html: '<p>Etiquetas semánticas</p>',
        }),
        client
      );

      expect(res.isError).toBeUndefined();
      expect(res.pendingContentPublish?.kind).toBe('section');
      expect(res.pendingContentPublish?.sectionMode).toBe('create');
      expect(res.pendingContentPublish?.section).toBe(2);
      expect(res.pendingContentPublish?.visible).toBe(false);
    });

    it('draft_moodle_resource prepara borradores de enlace (url), foro (forum) y etiqueta (label)', async () => {
      const client = new MoodleClient({
        id: 'p1',
        name: 'Test',
        baseUrl: 'https://moodle.test',
        authType: 'token',
        credentials: { token: 'tok' },
      });
      vi.spyOn(client, 'getCourseSections').mockResolvedValue([
        { id: 10, section: 0, name: 'General', visible: true, modules: [] },
        { id: 11, section: 1, name: 'Tema 1', visible: true, modules: [] },
      ]);

      const urlRes = await ToolRegistry.executeTool(
        'draft_moodle_resource',
        JSON.stringify({
          course_id: 10,
          kind: 'url',
          section: 1,
          title: 'MDN HTML5',
          external_url: 'https://developer.mozilla.org/',
        }),
        client
      );
      expect(urlRes.isError).toBeUndefined();
      expect(urlRes.pendingContentPublish?.kind).toBe('url');
      expect(urlRes.pendingContentPublish?.externalUrl).toBe('https://developer.mozilla.org/');

      const forumRes = await ToolRegistry.executeTool(
        'draft_moodle_resource',
        JSON.stringify({
          course_id: 10,
          kind: 'forum',
          section: 1,
          title: 'Foro de dudas',
          forum_type: 'qanda',
        }),
        client
      );
      expect(forumRes.isError).toBeUndefined();
      expect(forumRes.pendingContentPublish?.kind).toBe('forum');
      expect(forumRes.pendingContentPublish?.forumType).toBe('qanda');

      const labelRes = await ToolRegistry.executeTool(
        'draft_moodle_resource',
        JSON.stringify({
          course_id: 10,
          kind: 'label',
          section: 1,
          intro_html: '<h4>Objetivos</h4>',
        }),
        client
      );
      expect(labelRes.isError).toBeUndefined();
      expect(labelRes.pendingContentPublish?.kind).toBe('label');
      expect(labelRes.pendingContentPublish?.introHtml).toBe('<h4>Objetivos</h4>');

      vi.spyOn(client, 'getQuizzes').mockResolvedValue([
        { id: 229390, course: 10, coursemodule: 8812, name: 'Cuestionario HTML5', sumgrades: 0 },
      ]);
      const addQRes = await ToolRegistry.executeTool(
        'draft_moodle_resource',
        JSON.stringify({
          course_id: 10,
          kind: 'quiz',
          target_quiz_id: 229390,
          gift_text: '::P1:: HTML es un lenguaje de marcado {T}',
        }),
        client
      );
      expect(addQRes.isError).toBeUndefined();
      expect(addQRes.pendingContentPublish?.targetQuizCmid).toBe(8812);
      expect(addQRes.pendingContentPublish?.title).toBe('Cuestionario HTML5');
      expect(addQRes.pendingContentPublish?.giftText).toContain('::P1::');
    });

    it('draft_course_blueprint genera plan semanal con fechas límite calculadas automáticamente', async () => {
      const client = new MoodleClient({
        id: 'p1',
        name: 'Test',
        baseUrl: 'https://moodle.test',
        authType: 'token',
        credentials: { token: 'tok' },
      });

      const res = await ToolRegistry.executeTool(
        'draft_course_blueprint',
        JSON.stringify({
          course_id: 10,
          title: 'Bloque Web (2 semanas)',
          course_format: 'weeks',
          course_start_iso: '2026-09-07',
          sections: [
            {
              mode: 'edit',
              target_section: 1,
              title: 'Semana 1',
              keep_default_title: true,
              items: [
                { kind: 'page', title: 'Guía HTML5', brief: 'Etiquetas base' },
                { kind: 'assignment', title: 'Práctica 1', brief: 'Mi primera web' },
              ],
            },
          ],
        }),
        client
      );

      expect(res.isError).toBeUndefined();
      expect(res.pendingCourseBlueprint?.courseFormat).toBe('weeks');
      expect(res.pendingCourseBlueprint?.sections[0].keepDefaultTitle).toBe(true);
      expect(res.pendingCourseBlueprint?.sections[0].items[1].dueDateIso).toBe('2026-09-11T23:55');
    });
  });
});
