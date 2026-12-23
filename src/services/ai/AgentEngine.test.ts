import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AgentEngine } from './AgentEngine';
import { MoodleClient } from '../moodle/MoodleClient';
import type { AiConfig } from '../../types/ai';
import type { MoodleProfile } from '../../types/moodle';

describe('AgentEngine', () => {
  const mockAiConfig: AiConfig = {
    baseUrl: 'http://localhost:11434/v1',
    apiKey: '',
    model: 'qwen2.5:7b',
  };

  const mockProfile: MoodleProfile = {
    id: 'moodle-test',
    name: 'Moodle Test',
    baseUrl: 'https://moodle.test.edu',
    authType: 'token',
    credentials: { token: 'tok-123' },
  };

  let moodleClient: MoodleClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    moodleClient = new MoodleClient(mockProfile);
  });

  it('procesa una respuesta simple sin tools', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: '¡Hola! Estoy listo para ayudarte con Aules.',
              },
              finish_reason: 'stop',
            },
          ],
        }),
      })
    );

    const engine = new AgentEngine({
      aiConfig: mockAiConfig,
      moodleClient,
    });

    const reply = await engine.processUserMessage('Hola EvaPocket');

    expect(reply).toBe('¡Hola! Estoy listo para ayudarte con Aules.');
    expect(engine.history).toHaveLength(3); // system, user, assistant
  });

  it('ejecuta el ciclo de Function Calling completo', async () => {
    // 1. Simular la llamada inicial donde el LLM pide ejecutar get_courses
    // 2. Simular la segunda llamada donde el LLM recibe el output y responde al usuario
    let callCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return {
            ok: true,
            json: async () => ({
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    tool_calls: [
                      {
                        id: 'call_123',
                        type: 'function',
                        function: {
                          name: 'get_courses',
                          arguments: '{}',
                        },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            }),
          };
        } else {
          return {
            ok: true,
            json: async () => ({
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: 'Tienes 1 curso: 2º ESO Robótica.',
                  },
                  finish_reason: 'stop',
                },
              ],
            }),
          };
        }
      })
    );

    vi.spyOn(moodleClient, 'getCourses').mockResolvedValue([
      { id: 20, shortname: '2ESO', fullname: '2º ESO Robótica' },
    ]);

    const statusUpdates: string[] = [];
    const engine = new AgentEngine({
      aiConfig: mockAiConfig,
      moodleClient,
      onStatusUpdate: (st) => statusUpdates.push(st),
    });

    const reply = await engine.processUserMessage('¿Cuáles son mis cursos?');

    expect(reply).toBe('Tienes 1 curso: 2º ESO Robótica.');
    expect(moodleClient.getCourses).toHaveBeenCalledTimes(1);
    expect(callCount).toBe(2);
    expect(statusUpdates).toContain('Ejecutando herramienta: get_courses...');
  });

  it('elimina provider_specific_fields pero conserva reasoning_content para modelos de razonamiento', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: 'Respuesta limpia',
                reasoning_content: 'Pensamiento interno',
                provider_specific_fields: { reasoning: 'extra' },
              },
              finish_reason: 'stop',
            },
          ],
        }),
      })
    );

    const engine = new AgentEngine({ aiConfig: mockAiConfig, moodleClient });
    await engine.processUserMessage('Hola');

    const lastMsg = engine.history[engine.history.length - 1] as unknown as Record<string, unknown>;
    expect(lastMsg.content).toBe('Respuesta limpia');
    expect(lastMsg.reasoning_content).toBe('Pensamiento interno');
    expect(lastMsg.provider_specific_fields).toBeUndefined();
  });

  it('reintenta automáticamente convirtiendo tool a user si el servidor devuelve "no user query found in messages"', async () => {
    let callCount = 0;
    const seenPayloads: Array<Array<{ role: string }>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url, opts) => {
        callCount++;
        const body = JSON.parse(opts.body);
        seenPayloads.push(body.messages);

        if (callCount === 1) {
          return {
            ok: true,
            json: async () => ({
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_1',
                        type: 'function',
                        function: { name: 'get_courses', arguments: '{}' },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            }),
          };
        }
        if (callCount === 2) {
          return {
            ok: false,
            status: 500,
            statusText: 'Internal Server Error',
            json: async () => ({
              error: { message: 'OpenAIException - no user query found in messages' },
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Cursos: 1º ESO y 2º ESO.' },
                finish_reason: 'stop',
              },
            ],
          }),
        };
      })
    );

    vi.spyOn(moodleClient, 'getCourses').mockResolvedValue([
      { id: 1, shortname: '1ESO', fullname: '1º ESO' },
    ]);

    const engine = new AgentEngine({ aiConfig: mockAiConfig, moodleClient });
    const reply = await engine.processUserMessage('Listar mis cursos');

    expect(reply).toBe('Cursos: 1º ESO y 2º ESO.');
    expect(callCount).toBe(3);
    // El tercer intento (fallback) termina en role:'user' y no contiene role:'tool'
    const fallbackMsgs = seenPayloads[2];
    expect(fallbackMsgs[fallbackMsgs.length - 1].role).toBe('user');
    expect(fallbackMsgs.some((m) => m.role === 'tool')).toBe(false);
  });

  it('rehidrata historial limpio y aplica ventana deslizante descartando turnos antiguos y tools previos', async () => {
    const moodleClient = new MoodleClient(mockProfile);
    const seenPayloads: Array<Array<{ role: string; content?: unknown }>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        seenPayloads.push(body.messages);
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Respuesta actual.' },
                finish_reason: 'stop',
              },
            ],
          }),
        };
      })
    );

    const engine = new AgentEngine({
      aiConfig: { ...mockAiConfig, systemPrompt: 'SYS' },
      moodleClient,
      maxContextChars: 120,
      initialHistory: [
        { role: 'user', content: 'Mensaje muy antiguo que debe recortarse por límite de contexto' },
        { role: 'assistant', content: 'Respuesta antigua muy larga que también debe salir de ventana' },
        { role: 'user', content: 'Pregunta reciente' },
        { role: 'assistant', content: 'Respuesta reciente' },
      ],
    });

    const reply = await engine.processUserMessage('Nueva duda');
    expect(reply).toBe('Respuesta actual.');

    const sent = seenPayloads[0];
    expect(sent[0].role).toBe('system');
    expect(sent.some((m) => m.content === 'Pregunta reciente')).toBe(true);
    expect(sent.some((m) => m.content === 'Respuesta reciente')).toBe(true);
    expect(
      sent.some((m) => String(m.content).includes('Mensaje muy antiguo'))
    ).toBe(false);
    expect(sent[sent.length - 1]).toEqual({ role: 'user', content: 'Nueva duda' });

    engine.resetHistory();
    expect(engine.history).toHaveLength(1);
    expect(engine.history[0].role).toBe('system');
  });

  it('detecta bucles de llamadas repetidas a herramientas y sintetiza sin re-ejecutar', async () => {
    const moodleClient = new MoodleClient(mockProfile);
    const getCoursesSpy = vi
      .spyOn(moodleClient, 'getCourses')
      .mockResolvedValue([{ id: 1, shortname: '2ESO', fullname: '2º ESO PIAR' }]);

    let callIndex = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        callIndex++;
        if (callIndex <= 2) {
          // El modelo intenta llamar a get_courses dos veces seguidas con los mismos argumentos
          return {
            ok: true,
            json: async () => ({
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        id: `call_${callIndex}`,
                        type: 'function',
                        function: { name: 'get_courses', arguments: '{}' },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Tu curso activo es 2º ESO PIAR.' },
                finish_reason: 'stop',
              },
            ],
          }),
        };
      })
    );

    const engine = new AgentEngine({ aiConfig: mockAiConfig, moodleClient });
    const reply = await engine.processUserMessage('¿Qué cursos tengo?');

    expect(reply).toBe('Tu curso activo es 2º ESO PIAR.');
    // Solo se ejecutó get_courses una vez; la segunda fue interceptada como bucle
    expect(getCoursesSpy).toHaveBeenCalledTimes(1);
  });

  it('habilita grupos de herramientas bajo demanda vía enable_tool_group (independiente del idioma) y los mantiene en siguientes turnos', async () => {
    const moodleClient = new MoodleClient(mockProfile);
    vi.spyOn(moodleClient, 'getCourseSections').mockResolvedValue([
      { id: 1, section: 0, name: 'General', visible: true, modules: [] },
    ]);

    const sentToolNamesPerStep: string[][] = [];
    let step = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url, init) => {
        step++;
        const body = JSON.parse(String(init?.body || '{}')) as {
          tools?: Array<{ function: { name: string } }>;
        };
        sentToolNamesPerStep.push((body.tools || []).map((t) => t.function.name));

        if (step === 1) {
          return {
            ok: true,
            json: async () => ({
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_enable',
                        type: 'function',
                        function: {
                          name: 'enable_tool_group',
                          arguments: '{"groups":["authoring"]}',
                        },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            }),
          };
        }
        if (step === 2) {
          return {
            ok: true,
            json: async () => ({
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_sections',
                        type: 'function',
                        function: {
                          name: 'list_course_sections',
                          arguments: '{"course_id":10}',
                        },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Course sections ready.' },
                finish_reason: 'stop',
              },
            ],
          }),
        };
      })
    );

    const engine = new AgentEngine({ aiConfig: mockAiConfig, moodleClient });
    // Petición en francés/inglés sin ninguna palabra española
    const reply1 = await engine.processUserMessage('Configure ce cours en format hebdomadaire');
    expect(reply1).toBe('Course sections ready.');
    expect(sentToolNamesPerStep[0]).toHaveLength(5);
    expect(sentToolNamesPerStep[0]).toContain('enable_tool_group');
    expect(sentToolNamesPerStep[1]).toContain('list_course_sections');
    expect(sentToolNamesPerStep[1]).toContain('draft_course_blueprint');

    // En el siguiente turno, el grupo authoring ya sigue activo desde el primer paso
    await engine.processUserMessage('Continue please');
    expect(sentToolNamesPerStep[3]).toContain('draft_course_blueprint');
  });

  it('sintetiza la respuesta usando role user (sin system al final) cuando detecta repetición de herramientas', async () => {
    vi.spyOn(moodleClient, 'getAssignments').mockResolvedValue([
      {
        id: 1,
        cmid: 10,
        course: 385143,
        name: 'Actividad 1: Variables',
        nosubmissions: 0,
        duedate: 0,
        cutoffdate: 0,
        gradingduedate: 0,
      },
    ]);

    vi.spyOn(moodleClient, 'getSubmissions').mockResolvedValue({});
    vi.spyOn(moodleClient, 'getAssignmentsGrades').mockResolvedValue({});

    let step = 0;
    let synthesisMessages: Array<{ role: string; content?: unknown }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (String(url).includes('moodle.test.edu')) {
          return { ok: true, json: async () => ({}) };
        }
        step++;
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const msgs = (body.messages ?? []) as Array<{ role: string; content?: unknown }>;

        // Rechaza mensajes system fuera de la posición 0 (como Gemini / Anthropic / Qwen)
        const hasTrailingSystem = msgs.slice(1).some((m) => m.role === 'system');
        if (hasTrailingSystem) {
          return {
            ok: false,
            status: 400,
            text: async () => 'System message must be first',
          };
        }

        if (step === 1 || step === 2) {
          return {
            ok: true,
            json: async () => ({
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        id: `call_assign_${step}`,
                        type: 'function',
                        function: {
                          name: 'get_course_assignments',
                          arguments: '{"course_id":385143}',
                        },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            }),
          };
        }

        synthesisMessages = msgs;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: 'Te propongo la Actividad 2: Condicionales para continuar tras Variables.',
                },
                finish_reason: 'stop',
              },
            ],
          }),
        };
      })
    );

    const engine = new AgentEngine({
      aiConfig: mockAiConfig,
      moodleClient,
      activeCourseId: 385143,
    });

    const reply = await engine.processUserMessage(
      'Revisa las secciones y tareas actuales de este curso y propón la siguiente tarea.'
    );

    expect(reply).toContain('Actividad 2: Condicionales');
    expect(synthesisMessages.at(-1)?.role).toBe('user');
  });
});
