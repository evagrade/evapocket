import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  formatCriteriaBreakdownForFeedback,
  parseLlmGradingJson,
  runBatchGrading,
  runModelCalibration,
} from './BatchGrader';
import { GradingDraftStore } from './GradingDraftStore';
import { MoodleClient } from '../moodle/MoodleClient';
import { OpenAiClient, RateLimitError } from '../ai/OpenAiClient';

describe('BatchGrader', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    GradingDraftStore.clearAll();
  });

  it('parsea JSON envuelto en bloques markdown y acota la nota al rango [0, maxGrade]', () => {
    const parsed = parseLlmGradingJson(
      '```json\n{"grade": 12.5, "feedback": "Muy bien", "confidence": "high", "summary": "Correcto"}\n```',
      10
    );
    expect(parsed.grade).toBe(10);
    expect(parsed.feedback).toBe('Muy bien');
    expect(parsed.confidence).toBe('high');
  });

  it('evalúa solo entregas pendientes sin calificar y guarda borradores sin publicar en Moodle', async () => {
    const moodleClient = new MoodleClient({
      id: 'test',
      name: 'Test',
      baseUrl: 'https://moodle.test',
      authType: 'token',
      credentials: { token: 'tok' },
    });
    const aiClient = new OpenAiClient({
      baseUrl: 'https://api.test/v1',
      apiKey: 'key',
      model: 'gemini-2.0-flash',
    });

    vi.spyOn(moodleClient, 'getAssignments').mockResolvedValue([
      {
        id: 100,
        cmid: 50,
        course: 10,
        name: 'Práctica 1',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
        grade: 10,
        intro: '<p>Haz una función en Python</p>',
      },
    ]);
    vi.spyOn(moodleClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 1, fullname: 'Ana López' },
      { id: 2, fullname: 'Luis Pérez' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissions').mockResolvedValue({
      100: [
        { id: 1, userid: 1, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
        { id: 2, userid: 2, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
      ],
    });
    // Alumno 1 ya está calificado -> debe omitirse
    vi.spyOn(moodleClient, 'getAssignmentGrades').mockResolvedValue([
      { id: 9, userid: 1, attemptnumber: 0, timemodified: 100, grade: '8.0' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissionAnalysis').mockResolvedValue({
      assignmentId: 100,
      userId: 2,
      status: 'submitted',
      timeModified: '2026-11-20T10:00:00.000Z',
      onlineText: 'def f(): return 1',
      files: [],
    });
    const saveGradeSpy = vi.spyOn(moodleClient, 'saveGrade');

    vi.spyOn(aiClient, 'createChatCompletionStream').mockResolvedValue({
      id: 'c1',
      object: 'chat.completion',
      created: 1,
      model: 'gemini-2.0-flash',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              grade: 8.5,
              feedback: 'Buen trabajo Luis, la función es clara.',
              confidence: 'high',
              summary: 'Cumple todos los requisitos.',
            }),
          },
        },
      ],
    });

    const result = await runBatchGrading(moodleClient, aiClient, {
      courseId: 10,
      assignmentId: 100,
      rubric: '5 pts función, 5 pts claridad',
    });

    expect(result.evaluatedCount).toBe(1);
    expect(result.model).toBe('gemini-2.0-flash');
    expect(result.drafts[0].userId).toBe(2);
    expect(result.drafts[0].grade).toBe(8.5);
    expect(result.drafts[0].model).toBe('gemini-2.0-flash');
    expect(result.drafts[0].status).toBe('draft');
    expect(saveGradeSpy).not.toHaveBeenCalled();
    expect(GradingDraftStore.getDraft(100, 2)?.grade).toBe(8.5);
  });

  it('runModelCalibration evalúa a ciegas entregas ya calificadas y calcula desviación y sesgo sin tocar Moodle ni borradores', async () => {
    const moodleClient = new MoodleClient({
      id: 'test',
      name: 'Test',
      baseUrl: 'https://moodle.test',
      authType: 'token',
      credentials: { token: 'tok' },
    });
    const aiClient = new OpenAiClient({
      baseUrl: 'https://api.test/v1',
      apiKey: 'key',
      model: 'qwen/qwen3.8-27b',
    });

    vi.spyOn(moodleClient, 'getAssignments').mockResolvedValue([
      {
        id: 200,
        cmid: 60,
        course: 10,
        name: 'Práctica 2',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
        grade: 10,
        intro: '<p>Crea una hoja de cálculo</p>',
      },
    ]);
    vi.spyOn(moodleClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 1, fullname: 'Ana López' },
      { id: 2, fullname: 'Luis Pérez' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissions').mockResolvedValue({
      200: [
        { id: 1, userid: 1, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
        { id: 2, userid: 2, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
      ],
    });
    vi.spyOn(moodleClient, 'getAssignmentGrades').mockResolvedValue([
      { id: 11, userid: 1, attemptnumber: 0, timemodified: 100, grade: '8.0' },
      { id: 12, userid: 2, attemptnumber: 0, timemodified: 100, grade: '6.0' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissionAnalysis').mockResolvedValue({
      assignmentId: 200,
      userId: 1,
      status: 'submitted',
      timeModified: '2026-12-01T10:00:00.000Z',
      onlineText: 'Respuesta del alumno',
      files: [],
    });
    const saveGradeSpy = vi.spyOn(moodleClient, 'saveGrade');

    const aiSpy = vi
      .spyOn(aiClient, 'createChatCompletionStream')
      .mockResolvedValueOnce({
        id: 'c1',
        object: 'chat.completion',
        created: 1,
        model: 'qwen/qwen3.8-27b',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: JSON.stringify({ grade: 8.5, feedback: 'Bien', confidence: 'high', summary: 'Correcto' }),
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        id: 'c2',
        object: 'chat.completion',
        created: 1,
        model: 'qwen/qwen3.8-27b',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: JSON.stringify({ grade: 5.5, feedback: 'Mejorable', confidence: 'medium', summary: 'Falta detalle' }),
            },
          },
        ],
      });

    const cal = await runModelCalibration(moodleClient, aiClient, {
      courseId: 10,
      assignmentId: 200,
      sampleSize: 2,
    });

    expect(aiSpy).toHaveBeenCalledTimes(2);
    expect(saveGradeSpy).not.toHaveBeenCalled();
    expect(GradingDraftStore.getDrafts(200)).toHaveLength(0);
    expect(cal.model).toBe('qwen/qwen3.8-27b');
    expect(cal.sampleCount).toBe(2);
    expect(cal.meanAbsoluteError).toBe(0.5);
    expect(cal.meanBias).toBe(0);
    expect(cal.agreementWithinOnePointPct).toBe(100);
    expect(cal.verdict).toContain('Alta fiabilidad');
  });

  it('runBatchGrading usa la rúbrica nativa de Moodle y guarda rubricFillings en el borrador', async () => {
    const moodleClient = new MoodleClient({
      id: 'test',
      name: 'Test',
      baseUrl: 'https://moodle.test',
      authType: 'token',
      credentials: { token: 'tok' },
    });
    const aiClient = new OpenAiClient({
      baseUrl: 'http://127.0.0.1:9191/v1',
      apiKey: 'sk-test',
      model: 'default',
    });

    vi.spyOn(moodleClient, 'getAssignments').mockResolvedValue([
      {
        id: 300,
        cmid: 999,
        course: 10,
        name: 'Memory poem',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
        grade: 10,
      },
    ]);
    vi.spyOn(moodleClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 50, fullname: 'Marta López' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissions').mockResolvedValue({
      300: [{ id: 1, userid: 50, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'submitted', groupid: 0 }],
    });
    vi.spyOn(moodleClient, 'getAssignmentGrades').mockResolvedValue([]);
    vi.spyOn(moodleClient, 'getRubricDefinition').mockResolvedValue({
      definitionId: 7,
      name: 'Rúbrica Memory poem',
      criteria: [
        {
          id: 10,
          description: 'Pronunciación',
          levels: [
            { id: 101, score: 0, definition: 'Baja' },
            { id: 102, score: 5, definition: 'Alta' },
          ],
        },
        {
          id: 20,
          description: 'Memorización',
          levels: [
            { id: 201, score: 0, definition: 'Lee' },
            { id: 202, score: 2.5, definition: 'Parcial' },
            { id: 203, score: 5, definition: 'Completa' },
          ],
        },
      ],
    });
    vi.spyOn(moodleClient, 'getSubmissionAnalysis').mockResolvedValue({
      onlineText: 'Roses are red...',
      files: [],
    });

    vi.spyOn(aiClient, 'createChatCompletionStream').mockResolvedValue({
      id: 'r1',
      object: 'chat.completion',
      created: 1,
      model: 'default',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              grade: 7.5,
              feedback: 'Muy buena pronunciación, repasa la última estrofa.',
              confidence: 'high',
              summary: 'Buena recitación',
              rubric_fillings: [
                { criterion_id: 10, level_id: 102, remark: 'Clara' },
                { criterion_id: 20, level_id: 202, remark: 'Pequeña duda' },
              ],
            }),
          },
        },
      ],
    });

    const result = await runBatchGrading(moodleClient, aiClient, {
      courseId: 10,
      assignmentId: 300,
    });

    expect(result.evaluatedCount).toBe(1);
    expect(result.drafts[0].grade).toBe(7.5);
    expect(result.drafts[0].rubricFillings).toEqual([
      { criterionId: 10, levelId: 102, remark: 'Clara' },
      { criterionId: 20, levelId: 202, remark: 'Pequeña duda' },
    ]);
  });

  it('evalúa entregas vacías a 0 tokens sin llamar al LLM y coloca el contexto común en system', async () => {
    const moodleClient = new MoodleClient({
      id: 'test',
      name: 'Test',
      baseUrl: 'https://moodle.test',
      authType: 'token',
      credentials: { token: 'tok' },
    });
    const aiClient = new OpenAiClient({
      baseUrl: 'http://127.0.0.1:9191/v1',
      apiKey: 'sk-test',
      model: 'default',
    });

    vi.spyOn(moodleClient, 'getAssignments').mockResolvedValue([
      {
        id: 301,
        cmid: 1000,
        course: 10,
        name: 'Práctica vacía',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
        grade: 10,
      },
    ]);
    vi.spyOn(moodleClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 60, fullname: 'Alumno Vacío' },
      { id: 61, fullname: 'Alumno Con Texto' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissions').mockResolvedValue({
      301: [
        { id: 1, userid: 60, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'submitted', groupid: 0 },
        { id: 2, userid: 61, attemptnumber: 0, timecreated: 1, timemodified: 1, status: 'submitted', groupid: 0 },
      ],
    });
    vi.spyOn(moodleClient, 'getAssignmentGrades').mockResolvedValue([]);
    vi.spyOn(moodleClient, 'getRubricDefinition').mockResolvedValue(null);
    vi.spyOn(moodleClient, 'getSubmissionAnalysis')
      .mockResolvedValueOnce({ onlineText: '   ', files: [] })
      .mockResolvedValueOnce({ onlineText: 'Mi respuesta completa', files: [] });

    const aiSpy = vi.spyOn(aiClient, 'createChatCompletionStream').mockResolvedValue({
      id: 'c-ok',
      object: 'chat.completion',
      created: 1,
      model: 'default',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({ grade: 9, feedback: 'Buen trabajo', confidence: 'high', summary: 'Bien' }),
          },
        },
      ],
    });

    const result = await runBatchGrading(moodleClient, aiClient, {
      courseId: 10,
      assignmentId: 301,
      rubric: 'Criterio 1: Claridad (100%)',
    });

    expect(result.evaluatedCount).toBe(2);
    // Solo 1 llamada al LLM (el alumno vacío se evaluó a 0 tokens)
    expect(aiSpy).toHaveBeenCalledTimes(1);
    const systemMsg = aiSpy.mock.calls[0][0].messages[0];
    expect(systemMsg.role).toBe('system');
    expect(String(systemMsg.content)).toContain('TAREA: Práctica vacía');
    expect(String(systemMsg.content)).toContain('Criterio 1: Claridad');

    expect(result.drafts[0]).toMatchObject({
      studentName: 'Alumno Vacío',
      grade: 0,
      model: '0-tokens',
    });
    expect(result.drafts[1]).toMatchObject({
      studentName: 'Alumno Con Texto',
      grade: 9,
    });
  });

  it('detiene el lote limpiamente ante cuota diaria (RPD) conservando los borradores ya evaluados', async () => {
    const moodleClient = new MoodleClient({
      id: 'test',
      name: 'Test',
      baseUrl: 'https://moodle.test',
      authType: 'token',
      credentials: { token: 'tok' },
    });
    const aiClient = new OpenAiClient({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'key',
      model: 'gemini-2.5-flash',
    });

    vi.spyOn(moodleClient, 'getAssignments').mockResolvedValue([
      {
        id: 400,
        cmid: 90,
        course: 10,
        name: 'Práctica RPD',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
        grade: 10,
        intro: '<p>Entrega</p>',
      },
    ]);
    vi.spyOn(moodleClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 1, fullname: 'Alumna 1' },
      { id: 2, fullname: 'Alumna 2' },
      { id: 3, fullname: 'Alumna 3' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissions').mockResolvedValue({
      400: [
        { id: 1, userid: 1, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
        { id: 2, userid: 2, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
        { id: 3, userid: 3, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
      ],
    });
    vi.spyOn(moodleClient, 'getAssignmentGrades').mockResolvedValue([]);
    vi.spyOn(moodleClient, 'getSubmissionAnalysis').mockImplementation(async (_aid, uid) => ({
      assignmentId: 400,
      userId: uid,
      status: 'submitted',
      timeModified: '2026-12-08T10:00:00.000Z',
      onlineText: `Respuesta del alumno ${uid}`,
      files: [],
    }));

    let call = 0;
    const aiSpy = vi.spyOn(aiClient, 'createChatCompletionStream').mockImplementation(async () => {
      call++;
      if (call === 1) {
        return {
          id: 'c1',
          object: 'chat.completion',
          created: 1,
          model: 'gemini-2.5-flash',
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: JSON.stringify({ grade: 9, feedback: 'Excelente', confidence: 'high' }),
              },
            },
          ],
        };
      }
      throw new RateLimitError('[LLM API Error 429] GenerateRequestsPerDay exceeded', {
        isDailyQuota: true,
      });
    });

    const result = await runBatchGrading(moodleClient, aiClient, {
      courseId: 10,
      assignmentId: 400,
      rubric: 'Criterio único (100%)',
    });

    // Solo llama 2 veces (alumno 1 OK, alumno 2 RPD -> detiene sin intentar alumno 3)
    expect(aiSpy).toHaveBeenCalledTimes(2);
    expect(result.evaluatedCount).toBe(1);
    expect(result.errorCount).toBe(1);
    expect(result.errors[0].error).toContain('Cuota diaria (RPD)');
  });

  it('no llama al LLM (0 tokens) cuando los archivos entregados son ilegibles (ej. .dwg) y devuelve aviso de viabilidad', async () => {
    const moodleClient = new MoodleClient({
      id: 'test',
      name: 'Test',
      baseUrl: 'https://moodle.test',
      authType: 'token',
      credentials: { token: 'tok' },
    });
    const aiClient = new OpenAiClient({
      baseUrl: 'https://api.test/v1',
      apiKey: 'key',
      model: 'gemini-2.5-flash',
    });

    vi.spyOn(moodleClient, 'getAssignments').mockResolvedValue([
      {
        id: 500,
        cmid: 95,
        course: 10,
        name: 'Plano AutoCAD',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
        grade: 10,
        configs: [
          { plugin: 'file', subtype: 'assignsubmission', name: 'enabled', value: '1' },
          { plugin: 'file', subtype: 'assignsubmission', name: 'filetypeslist', value: '.dwg' },
        ],
      },
    ]);
    vi.spyOn(moodleClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 1, fullname: 'Carlos Ruiz' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissions').mockResolvedValue({
      500: [
        {
          id: 1,
          userid: 1,
          attemptnumber: 0,
          timecreated: 0,
          timemodified: 100,
          status: 'submitted',
          groupid: 0,
          plugins: [
            {
              type: 'file',
              name: 'Archivos',
              fileareas: [
                {
                  area: 'submission_files',
                  files: [
                    {
                      filename: 'plano_vivienda.dwg',
                      filepath: '/',
                      filesize: 25000,
                      fileurl: 'https://moodle.test/plano_vivienda.dwg',
                      timemodified: 100,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    vi.spyOn(moodleClient, 'getAssignmentGrades').mockResolvedValue([]);
    vi.spyOn(moodleClient, 'getRubricDefinition').mockResolvedValue(null);
    vi.spyOn(moodleClient, 'getSubmissionAnalysis').mockResolvedValue({
      assignmentId: 500,
      userId: 1,
      status: 'submitted',
      timeModified: '2026-12-09T10:00:00.000Z',
      files: [
        {
          filename: 'plano_vivienda.dwg',
          filesize: 25000,
          analysis: {
            isScratch: false,
            fileName: 'plano_vivienda.dwg',
            fileType: 'dwg',
            content: '[Archivo binario no reconocido "plano_vivienda.dwg" (25000 bytes)].',
            lineCount: 1,
            readability: 'unreadable',
            readabilityWarning: 'Formato binario (.dwg) no soportado actualmente.',
          },
        },
      ],
    });
    const aiSpy = vi.spyOn(aiClient, 'createChatCompletionStream');

    const result = await runBatchGrading(moodleClient, aiClient, {
      courseId: 10,
      assignmentId: 500,
    });

    expect(aiSpy).not.toHaveBeenCalled();
    expect(result.evaluatedCount).toBe(1);
    expect(result.feasibility?.level).toBe('unsupported');
    expect(result.gradingWarning).toContain('.dwg');
    expect(result.drafts[0].confidence).toBe('low');
    expect(result.drafts[0].model).toBe('0-tokens');
    expect(result.drafts[0].summary).toContain('plano_vivienda.dwg');
  });

  it('parsea criteria_scores, guarda criteriaBreakdown en el borrador y añade el desglose al feedback', async () => {
    const parsed = parseLlmGradingJson(
      JSON.stringify({
        grade: 7.5,
        feedback: 'Buen trabajo general.',
        confidence: 'high',
        summary: 'Buena estructura, falta pulir ortografía.',
        criteria_scores: [
          { criterion: 'Estructura', points: 4, max_points: 4, reason: 'Clara y ordenada' },
          { criterion: 'Ortografía', points: 3.5, max_points: 6, reason: 'Dos tildes omitidas' },
        ],
      }),
      10
    );

    expect(parsed.criteriaBreakdown).toEqual([
      { criterion: 'Estructura', points: 4, maxPoints: 4, reason: 'Clara y ordenada' },
      { criterion: 'Ortografía', points: 3.5, maxPoints: 6, reason: 'Dos tildes omitidas' },
    ]);
    expect(formatCriteriaBreakdownForFeedback(parsed.criteriaBreakdown)).toContain(
      '• Estructura: 4/4 — Clara y ordenada'
    );

    const moodleClient = new MoodleClient({
      id: 'test-rubric',
      name: 'Test',
      baseUrl: 'https://moodle.test',
      authType: 'token',
      credentials: { token: 'tok' },
    });
    const aiClient = new OpenAiClient({
      baseUrl: 'https://api.test/v1',
      apiKey: 'key',
      model: 'gemini-2.5-flash',
    });

    vi.spyOn(moodleClient, 'getAssignments').mockResolvedValue([
      {
        id: 600,
        cmid: 60,
        course: 10,
        name: 'Poema',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
        grade: 10,
        intro: '<p>Escribe un poema</p>',
      },
    ]);
    vi.spyOn(moodleClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 7, fullname: 'Marta Ruiz' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissions').mockResolvedValue({
      600: [
        { id: 1, userid: 7, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
      ],
    });
    vi.spyOn(moodleClient, 'getAssignmentGrades').mockResolvedValue([]);
    vi.spyOn(moodleClient, 'getRubricDefinition').mockResolvedValue(null);
    vi.spyOn(moodleClient, 'getSubmissionAnalysis').mockResolvedValue({
      assignmentId: 600,
      userId: 7,
      status: 'submitted',
      timeModified: '2026-12-19T10:00:00.000Z',
      onlineText: 'Verde que te quiero verde...',
      files: [],
    });

    const aiSpy = vi.spyOn(aiClient, 'createChatCompletionStream').mockResolvedValue({
      id: 'c-rubric',
      object: 'chat.completion',
      created: 1,
      model: 'gemini-2.5-flash',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              grade: 8,
              feedback: 'Muy bonito poema, Marta.',
              confidence: 'high',
              summary: 'Buena métrica y vocabulario.',
              criteria_scores: [
                { criterion: 'Métrica', points: 4, max_points: 5, reason: 'Un verso hipermétrico' },
                { criterion: 'Originalidad', points: 4, max_points: 5, reason: 'Imágenes poéticas acertadas' },
              ],
            }),
          },
        },
      ],
    });

    const result = await runBatchGrading(moodleClient, aiClient, {
      courseId: 10,
      assignmentId: 600,
      rubric: 'Métrica (50%), Originalidad (50%)',
    });

    expect(aiSpy.mock.calls[0][0].messages[0].content).toContain('"criteria_scores"');
    expect(result.drafts[0].criteriaBreakdown).toHaveLength(2);
    expect(result.drafts[0].feedback).toContain('Muy bonito poema, Marta.');
    expect(result.drafts[0].feedback).toContain('• Métrica: 4/5 — Un verso hipermétrico');
    expect(result.drafts[0].feedback).toContain('• Originalidad: 4/5 — Imágenes poéticas acertadas');

    // Si includeRubricBreakdownInFeedback=false, conserva criteriaBreakdown para revisión docente pero no lo añade al feedback
    GradingDraftStore.clearAll();
    const resultWithoutFeedbackBreakdown = await runBatchGrading(moodleClient, aiClient, {
      courseId: 10,
      assignmentId: 600,
      rubric: 'Métrica (50%), Originalidad (50%)',
      includeRubricBreakdownInFeedback: false,
    });
    expect(resultWithoutFeedbackBreakdown.drafts[0].criteriaBreakdown).toHaveLength(2);
    expect(resultWithoutFeedbackBreakdown.drafts[0].feedback).toBe('Muy bonito poema, Marta.');
  });

  it('ejecuta doble corrección en modo always y marca needsManualReview si hay discrepancia', async () => {
    const moodleClient = new MoodleClient({
      id: 'test-double',
      name: 'Test',
      baseUrl: 'https://moodle.test',
      authType: 'token',
      credentials: { token: 'tok' },
    });
    const aiClient = new OpenAiClient({
      baseUrl: 'https://api.test/v1',
      apiKey: 'key',
      model: 'gemini-2.5-flash',
    });

    vi.spyOn(moodleClient, 'getAssignments').mockResolvedValue([
      {
        id: 700,
        cmid: 70,
        course: 10,
        name: 'Ensayo',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
        grade: 10,
        intro: '<p>Escribe un ensayo</p>',
      },
    ]);
    vi.spyOn(moodleClient, 'getEnrolledUsers').mockResolvedValue([
      { id: 11, fullname: 'Lucía Gómez' },
    ]);
    vi.spyOn(moodleClient, 'getSubmissions').mockResolvedValue({
      700: [
        { id: 1, userid: 11, attemptnumber: 0, timecreated: 0, timemodified: 100, status: 'submitted', groupid: 0 },
      ],
    });
    vi.spyOn(moodleClient, 'getAssignmentGrades').mockResolvedValue([]);
    vi.spyOn(moodleClient, 'getRubricDefinition').mockResolvedValue(null);
    vi.spyOn(moodleClient, 'getSubmissionAnalysis').mockResolvedValue({
      assignmentId: 700,
      userId: 11,
      status: 'submitted',
      timeModified: '2026-12-19T10:00:00.000Z',
      onlineText: 'Texto del ensayo de prueba.',
      files: [],
    });

    const aiSpy = vi
      .spyOn(aiClient, 'createChatCompletionStream')
      .mockResolvedValueOnce({
        id: 'pass-1',
        object: 'chat.completion',
        created: 1,
        model: 'gemini-2.5-flash',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: JSON.stringify({
                grade: 8.5,
                feedback: 'Muy buena argumentación.',
                confidence: 'high',
                summary: 'Sólido.',
              }),
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        id: 'pass-2',
        object: 'chat.completion',
        created: 2,
        model: 'gemini-2.5-flash',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: JSON.stringify({
                grade: 5.5,
                feedback: 'Argumentación incompleta.',
                confidence: 'medium',
                summary: 'Faltan ejemplos.',
              }),
            },
          },
        ],
      });

    const result = await runBatchGrading(moodleClient, aiClient, {
      courseId: 10,
      assignmentId: 700,
      doubleCheckGradingMode: 'always',
    });

    expect(aiSpy).toHaveBeenCalledTimes(2);
    expect(result.drafts[0].grade).toBe(7);
    expect(result.drafts[0].confidence).toBe('low');
    expect(result.drafts[0].needsManualReview).toBe(true);
    expect(result.drafts[0].validationWarnings?.some((w) => w.includes('8.5') && w.includes('5.5'))).toBe(
      true
    );
  });
});
