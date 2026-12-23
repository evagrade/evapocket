import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  RubricStore,
  SYNC_EVENT_NAME,
  SYNC_EVENT_TIMESTAMP,
  parseRubricJson,
  parseSyncPayload,
} from './RubricStore';
import { MoodleClient } from '../moodle/MoodleClient';
import { OpenAiClient } from '../ai/OpenAiClient';
import type { MoodleProfile } from '../../types/moodle';

describe('RubricStore', () => {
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

  it('parsea payload JSON del evento aunque Moodle lo envuelva en HTML', () => {
    const htmlWrapped = `<p>{&quot;version&quot;:2,&quot;schemas&quot;:{&quot;50&quot;:{&quot;task_id&quot;:50,&quot;task_title&quot;:&quot;Act 1&quot;,&quot;schema&quot;:{&quot;criteria&quot;:[]},&quot;status&quot;:&quot;approved&quot;,&quot;timestamp&quot;:1000}}}</p>`;
    const parsed = parseSyncPayload(htmlWrapped);
    expect(parsed.version).toBe(2);
    expect(parsed.schemas?.['50']?.task_title).toBe('Act 1');
  });

  it('descarga rúbricas remotas desde [EvaGrade_Rubrics_Sync] y conserva las más recientes', async () => {
    // Guardar una rúbrica local más antigua
    RubricStore.saveRubric({
      taskId: 100,
      taskTitle: 'Práctica 1 (vieja)',
      schema: { criteria: [{ name: 'Viejo', description: 'desc', weight: 100 }] },
      timestamp: 1000,
    });

    const remotePayload = {
      version: 2,
      schemas: {
        '100': {
          task_id: 100,
          task_title: 'Práctica 1 (PC)',
          schema: {
            criteria: [
              { name: 'Funcionalidad', description: 'Funciona', weight: 70, max_points: 100, extra: false },
              { name: 'Código limpio', description: 'Legible', weight: 30, max_points: 100, extra: false },
            ],
          },
          status: 'approved',
          timestamp: 2000,
        },
        '200': {
          task_id: 200,
          task_title: 'Práctica 2 (solo PC)',
          schema: {
            criteria: [{ name: 'Entrega', description: 'Completa', weight: 100, max_points: 100, extra: false }],
          },
          status: 'approved',
          timestamp: 1500,
        },
      },
      drafts: { '100_1': { grade: '8' } },
      course_settings: { '10': { strictness: 'estandar' } },
    };

    vi.spyOn(mockClient, 'getCalendarEvents').mockResolvedValue([
      {
        id: 777,
        name: SYNC_EVENT_NAME,
        description: JSON.stringify(remotePayload),
        timestart: SYNC_EVENT_TIMESTAMP,
      },
    ]);
    const createSpy = vi.spyOn(mockClient, 'createCalendarEvents').mockResolvedValue([]);

    const res = await RubricStore.syncWithMoodle(mockClient, { force: true });

    expect(res.synced).toBe(true);
    expect(res.downloaded).toBe(2);
    expect(res.uploaded).toBe(0);
    expect(createSpy).not.toHaveBeenCalled();
    expect(RubricStore.getRubric(100)?.task_title).toBe('Práctica 1 (PC)');
    expect(RubricStore.getRubric(200)?.task_title).toBe('Práctica 2 (solo PC)');
  });

  it('sube nuevas rúbricas locales preservando drafts y course_settings remotos', async () => {
    RubricStore.saveRubric({
      taskId: 300,
      taskTitle: 'Práctica 3 (móvil)',
      schema: {
        criteria: [{ name: 'Diseño', description: 'Bueno', weight: 100, max_points: 100, extra: false }],
      },
      timestamp: 5000,
    });

    vi.spyOn(mockClient, 'getCalendarEvents').mockResolvedValue([
      {
        id: 888,
        name: SYNC_EVENT_NAME,
        description: JSON.stringify({
          version: 2,
          schemas: {},
          drafts: { keep_me: { grade: '9' } },
          course_settings: { '385143': { strictness: 'laxo' } },
        }),
      },
    ]);
    const deleteSpy = vi.spyOn(mockClient, 'deleteCalendarEvents').mockResolvedValue(undefined);
    const createSpy = vi.spyOn(mockClient, 'createCalendarEvents').mockResolvedValue([
      { id: 889, name: SYNC_EVENT_NAME },
    ]);

    const res = await RubricStore.syncWithMoodle(mockClient, { force: true });

    expect(res.synced).toBe(true);
    expect(res.uploaded).toBe(1);
    expect(deleteSpy).toHaveBeenCalledWith([{ eventid: 888, repeat: 0 }]);
    expect(createSpy).toHaveBeenCalledTimes(1);

    const uploadedEvent = createSpy.mock.calls[0][0][0];
    expect(uploadedEvent.name).toBe(SYNC_EVENT_NAME);
    expect(uploadedEvent.timestart).toBe(SYNC_EVENT_TIMESTAMP);
    const uploadedPayload = JSON.parse(uploadedEvent.description);
    expect(uploadedPayload.schemas['300'].task_title).toBe('Práctica 3 (móvil)');
    expect(uploadedPayload.drafts).toEqual({ keep_me: { grade: '9' } });
    expect(uploadedPayload.course_settings).toEqual({ '385143': { strictness: 'laxo' } });
  });

  it('genera una rúbrica desde el enunciado de Moodle y la guarda/sincroniza', async () => {
    vi.spyOn(mockClient, 'getAssignments').mockResolvedValue([
      {
        id: 400,
        cmid: 50,
        course: 10,
        name: 'Reto Bucles',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
        grade: 10,
        intro: '<p>Nivel Base (8p): usa un bucle for. Reto Hacker (2p): añade validación.</p>',
      },
    ]);
    vi.spyOn(mockClient, 'getCalendarEvents').mockResolvedValue([]);
    vi.spyOn(mockClient, 'createCalendarEvents').mockResolvedValue([{ id: 901, name: SYNC_EVENT_NAME }]);

    const aiClient = new OpenAiClient({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini',
    });
    vi.spyOn(aiClient, 'createChatCompletionStream').mockResolvedValue({
      id: 'chat-1',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              analisis_previo: {
                tipo_tarea: 'multinivel_dua',
                desglose_puntos_detectado: 'Nivel Base 8p (80%) + Reto Hacker 2p (20%)',
                estrategia_pesos: '80% / 20%',
              },
              criteria: [
                { name: 'Nivel Base: Bucle for', description: 'Usa correctamente el bucle', weight: 80, max_points: 100, extra: false },
                { name: 'Reto Hacker: Validación', description: 'Valida entradas', weight: 20, max_points: 100, extra: false },
              ],
            }),
          },
        },
      ],
    });

    const { rubric, sync } = await RubricStore.generateRubricFromAssignment(mockClient, aiClient, {
      courseId: 10,
      assignmentId: 400,
    });

    expect(rubric.task_id).toBe(400);
    expect(rubric.schema.criteria).toHaveLength(2);
    expect(sync.uploaded).toBe(1);
    expect(RubricStore.hasRubric(400)).toBe(true);
    expect(RubricStore.formatRubricForPrompt(rubric)).toContain('Nivel Base: Bucle for (80%)');
  });

  it('parseRubricJson valida que existan criterios', () => {
    expect(() => parseRubricJson('{"criteria": []}')).toThrow(/criterios válidos/);
  });

  it('sincroniza bidireccionalmente grading_history (modelo por tarea sin PII) con el calendario de Moodle', async () => {
    RubricStore.recordTaskGrading(501, {
      model: 'qwen/qwen3.8-27b',
      count: 18,
      publishedAt: 2000,
    });

    vi.spyOn(mockClient, 'getCalendarEvents').mockResolvedValue([
      {
        id: 77,
        name: SYNC_EVENT_NAME,
        description: JSON.stringify({
          version: 2,
          schemas: {},
          grading_history: {
            '502': { model: 'gemini-2.5-flash', count: 12, publishedAt: 2500 },
          },
        }),
      } as never,
    ]);
    vi.spyOn(mockClient, 'deleteCalendarEvents').mockResolvedValue(true);
    const createSpy = vi.spyOn(mockClient, 'createCalendarEvents').mockResolvedValue(true);

    await RubricStore.syncWithMoodle(mockClient, { force: true });

    expect(RubricStore.getTaskGrading(502)?.model).toBe('gemini-2.5-flash');
    expect(RubricStore.getTaskGrading(501)?.model).toBe('qwen/qwen3.8-27b');
    expect(createSpy).toHaveBeenCalledTimes(1);
    const uploadedPayload = JSON.parse(createSpy.mock.calls[0][0][0].description);
    expect(uploadedPayload.grading_history['501'].model).toBe('qwen/qwen3.8-27b');
    expect(uploadedPayload.grading_history['502'].model).toBe('gemini-2.5-flash');
  });
});
