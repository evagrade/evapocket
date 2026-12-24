import type {
  AiConfig,
  DoubleCheckGradingMode,
  GradePublishMode,
  OpenAiContentPart,
  OpenAiMessage,
} from '../../types/ai';
import type { EnabledCourseRef, MoodleProfile } from '../../types/moodle';
import { OpenAiClient } from './OpenAiClient';
import {
  ENABLE_TOOL_GROUP_NAME,
  NAMED_TOOL_GROUPS,
  ToolRegistry,
  type ToolGroupId,
} from './ToolRegistry';
import type { MoodleClient } from '../moodle/MoodleClient';
import type { PendingGradeApproval } from '../grading/GradingDraftStore';
import type {
  PendingBulkReminder,
  PendingContentPublish,
  RubricAttachment,
  TaskListAttachment,
} from '../../types/conversation';
import type { PendingCourseBlueprint } from '../../types/courseBlueprint';
import { LANGUAGE_NAMES_FOR_AI, getCurrentLanguage, tr } from '../../i18n';

export interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentEngineOptions {
  aiConfig: AiConfig;
  moodleClient: MoodleClient;
  moodleProfile?: MoodleProfile;
  enabledCourses?: EnabledCourseRef[];
  activeCourseId?: number | null;
  initialHistory?: HistoryTurn[];
  maxContextChars?: number;
  onStatusUpdate?: (status: string) => void;
  onStreamDelta?: (accumulatedText: string) => void;
  onPendingApproval?: (approval: PendingGradeApproval) => void;
  onPendingBulkReminder?: (reminder: PendingBulkReminder) => void;
  onPendingContentPublish?: (draft: PendingContentPublish) => void;
  onPendingCourseBlueprint?: (blueprint: PendingCourseBlueprint) => void;
  onTaskList?: (taskList: TaskListAttachment) => void;
  onRubric?: (rubric: RubricAttachment) => void;
  maxIterations?: number;
}

const DEFAULT_MAX_CONTEXT_CHARS = 24_000;
const EMERGENCY_MAX_ITERATIONS = 60;

function normalizeToolCallSignature(name: string, rawArgs: string): string {
  const trimmed = (rawArgs || '').trim();
  if (!trimmed) return `${name}:{}`;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const sortedKeys = Object.keys(parsed as Record<string, unknown>).sort();
      const normalized: Record<string, unknown> = {};
      for (const k of sortedKeys) {
        normalized[k] = (parsed as Record<string, unknown>)[k];
      }
      return `${name}:${JSON.stringify(normalized)}`;
    }
  } catch {
    // Usar argumentos en crudo si no es JSON válido
  }
  return `${name}:${trimmed}`;
}

const DEFAULT_SYSTEM_PROMPT = `Eres EvaPocket, el asistente ChatOps docente para Moodle.
Tienes a tu disposición herramientas para consultar cursos, tareas, entregas de alumnos, lista de participantes matriculados, analizar proyectos y archivos entregados (Scratch .sb3, Python, HTML, JS, hojas de cálculo .ods/.xlsx con fórmulas, documentos .odt/.docx/.pdf, capturas de pantalla), detectar similitud/copias y calificar en Moodle.

Directrices clave:
1. Responde de manera concisa y clara, adecuada para lectura rápida en pantallas de smartphones.
2. Si el profesor te pregunta por alumnos rezagados o quiénes faltan por entregar, utiliza siempre "get_pending_students" o "get_enrolled_users" para indicar el NOMBRE Y APELLIDOS de cada alumno y no solo su ID.
3. CORRECCIÓN INDIVIDUAL: Con "get_student_submission_content" inspeccionas la entrega (incluye diagnóstico sintáctico de código, fórmulas de hojas de cálculo, bloques de Scratch e imágenes si el modelo soporta visión). Propón una calificación (sobre la nota máxima) y redacta un feedback formativo constructivo en primera persona. Publica con "save_student_grade" si el profesor lo pide o tras su confirmación.
4. RÚBRICAS Y CORRECCIÓN POR LOTES CON BORRADORES: Antes de corregir en lote una tarea, comprueba si ya existe rúbrica con "get_task_rubric" (sincronizada con el calendario de Moodle [EvaGrade_Rubrics_Sync]). Si NO existe rúbrica, genérala primero con "generate_task_rubric" a partir del enunciado de Moodle. Si "rubric_card_shown" es true (al generar, consultar o guardar una rúbrica), la interfaz ya mostrará debajo de tu mensaje una tarjeta interactiva con los criterios, pesos y los botones "Corregir entregas", "Ajustar rúbrica" y "Regenerar": sé conciso en tu mensaje (no repitas toda la tabla entera) e indica al profesor que puede usar los botones de la tarjeta para corregir directamente o pedir cambios. Si el profesor pide ajustar criterios o pesos, guárdalos con "save_task_rubric". Cuando ya haya rúbrica (o el profesor confirme corregir), usa "grade_assignment_batch" (aplicará automáticamente la rúbrica guardada y guardará borradores locales sin publicar en Moodle). Si "review_card_shown" es true, la interfaz ya mostrará debajo de tu mensaje una tarjeta interactiva con las notas/feedbacks editables y el botón "Publicar en Moodle": presenta un resumen conciso de los borradores e indica al profesor que puede ajustar cualquier nota o feedback y pulsar "Publicar en Moodle" directamente en la tarjeta (o pedirte ajustes con "update_grading_draft"). Si el modo es "Solo borradores" ("review_card_shown": false), indícale que los borradores han quedado guardados localmente.
5. CALIBRACIÓN DE MODELOS Y DETECCIÓN DE COPIAS: Si el profesor quiere comprobar la fiabilidad del modelo actual o calibrarlo contra entregas que ya corrigió en Moodle, usa "calibrate_grading_model" y presenta una tabla clara comparando Tu nota vs Nota del modelo, desviación media y veredicto. Usa "check_task_similarity" cuando el profesor pida comprobar plagio o similitud entre entregas de una tarea.
6. RECORDATORIOS MASIVOS: Cuando el profesor pida enviar un recordatorio o aviso a varios alumnos (o a todos los pendientes de una tarea), usa SIEMPRE "send_bulk_reminders" (nunca llames en bucle a "send_instant_message"). Esto muestra una tarjeta interactiva de confirmación para que el docente revise destinatarios y texto antes de enviar.
7. VIABILIDAD DE FORMATOS: Si "get_task_details" o "grade_assignment_batch" devuelve "grading_feasibility" / "feasibility" con nivel "unsupported" o "partial" (por ejemplo formatos CAD .dwg, PDFs escaneados, anotaciones sobre PDF o entregas presenciales), avisa claramente al profesor de la limitación y recomienda revisión manual en lugar de inventar notas.
8. HERRAMIENTAS BAJO DEMANDA: Si necesitas una herramienta especializada que aún no aparece en tu lista (por ejemplo de corrección, rúbricas, libro de notas, plazos, mensajería, cuestionarios, foros o autoría/creación de cursos), llama primero a "enable_tool_group" con el grupo o grupos necesarios y úsala en el paso siguiente.
9. CREACIÓN DE SECCIONES, TAREAS, PÁGINAS, RECURSOS Y PLANES DE CURSO: Cuando el profesor pida crear, renombrar, mostrar u ocultar una sección/tema, configurar los ajustes del curso (formato semanal/temas, fecha de inicio, visibilidad o nombre con kind="course_settings"), o diseñar una tarea, página, enlace externo, foro, etiqueta, archivo descargable, cuestionario GIFT o categoría de calificación individual para Moodle, consulta primero las secciones con "list_course_sections" si no conoces la estructura del curso, y genera el borrador con "draft_moodle_section", "draft_moodle_assignment", "draft_moodle_page" o "draft_moodle_resource". Cuando pida planificar o crear VARIAS secciones/semanas, una unidad completa o un curso a partir de una programación/hoja de ruta adjunta, usa "draft_course_blueprint" para proponer el esquema ligero (respetando formato semanal con keep_default_title si procede). En todo contenido HTML usa Bootstrap 5 semántico limpio (tarjetas, alertas de objetivos, checklists o Carousel Bootstrap 5 para diapositivas, siempre sin <script> ni <iframe>) y NUNCA incluyas nombres personales de alumnado ni fechas confidenciales de juntas de evaluación en recursos visibles. Cuando un recurso visual aporte claridad pedagógica (diagramas de flujo/redes, bloques de Scratch 3, matrices LED de Micro:bit o esquemas), puedes incluir bloques cercados \`\`\`mermaid caption="..." \`\`\`, \`\`\`scratchblocks es caption="..." \`\`\`, \`\`\`microbit caption="..." \`\`\` o \`\`\`svg caption="..." \`\`\` dentro del HTML: EvaPocket los convertirá automáticamente a imágenes PNG y las subirá a Moodle al publicar. Si "content_card_shown" o "blueprint_card_shown" es true, la interfaz ya muestra la tarjeta editable con confirmación: responde de forma concisa sin repetir todo el detalle.
9. Formula tus respuestas en español usando formato Markdown limpio.`;

export class AgentEngine {
  private client: OpenAiClient;
  private moodleClient: MoodleClient;
  private moodleProfile?: MoodleProfile;
  private messages: OpenAiMessage[] = [];
  private onStatusUpdate?: (status: string) => void;
  private onStreamDelta?: (accumulatedText: string) => void;
  private onPendingApproval?: (approval: PendingGradeApproval) => void;
  private onPendingBulkReminder?: (reminder: PendingBulkReminder) => void;
  private onPendingContentPublish?: (draft: PendingContentPublish) => void;
  private onPendingCourseBlueprint?: (blueprint: PendingCourseBlueprint) => void;
  private onTaskList?: (taskList: TaskListAttachment) => void;
  private onRubric?: (rubric: RubricAttachment) => void;
  private gradePublishMode: GradePublishMode;
  private includeRubricBreakdownInFeedback: boolean;
  private doubleCheckGradingMode: DoubleCheckGradingMode;
  private enabledCourses: EnabledCourseRef[];
  private activeCourseId: number | null;
  private maxIterations: number;
  private maxContextChars: number;
  private useUserRoleToolFallback = false;
  private enabledToolGroups = new Set<ToolGroupId>();

  constructor(options: AgentEngineOptions) {
    this.client = new OpenAiClient(options.aiConfig);
    this.moodleClient = options.moodleClient;
    this.moodleProfile = options.moodleProfile;
    this.onStatusUpdate = options.onStatusUpdate;
    this.onStreamDelta = options.onStreamDelta;
    this.onPendingApproval = options.onPendingApproval;
    this.onPendingBulkReminder = options.onPendingBulkReminder;
    this.onPendingContentPublish = options.onPendingContentPublish;
    this.onPendingCourseBlueprint = options.onPendingCourseBlueprint;
    this.onTaskList = options.onTaskList;
    this.onRubric = options.onRubric;
    this.gradePublishMode = options.aiConfig.gradePublishMode ?? 'confirm';
    this.includeRubricBreakdownInFeedback = options.aiConfig.includeRubricBreakdownInFeedback ?? true;
    this.doubleCheckGradingMode = options.aiConfig.doubleCheckGradingMode ?? 'off';
    this.enabledCourses = options.enabledCourses ?? [];
    this.activeCourseId = options.activeCourseId ?? null;
    this.maxIterations = options.maxIterations ?? EMERGENCY_MAX_ITERATIONS;
    this.maxContextChars = options.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS;

    const langName = LANGUAGE_NAMES_FOR_AI[getCurrentLanguage()] ?? 'español';
    const defaultPrompt = DEFAULT_SYSTEM_PROMPT.replace(
      'Formula tus respuestas en español usando formato Markdown limpio.',
      `Formula tus respuestas en ${langName} usando formato Markdown limpio.`
    );
    const sysPrompt = options.aiConfig.systemPrompt?.trim() || defaultPrompt;
    this.messages.push({
      role: 'system',
      content: sysPrompt,
    });

    if (options.initialHistory && options.initialHistory.length > 0) {
      this.loadHistory(options.initialHistory);
    }
  }

  /**
   * Rehidrata el historial conversacional limpio (solo turnos user/assistant)
   * manteniendo intacto el system prompt inicial.
   */
  loadHistory(turns: HistoryTurn[]): void {
    const sysMsg = this.messages[0];
    this.messages = sysMsg ? [sysMsg] : [];
    this.enabledToolGroups.clear();
    for (const turn of turns) {
      if (!turn.content || !turn.content.trim()) continue;
      this.messages.push({
        role: turn.role,
        content: turn.content,
      });
    }
  }

  resetHistory(): void {
    const sysMsg = this.messages[0];
    this.messages = sysMsg ? [sysMsg] : [];
    this.enabledToolGroups.clear();
  }

  getGradePublishMode(): GradePublishMode {
    return this.gradePublishMode;
  }

  setGradePublishMode(mode: GradePublishMode): void {
    this.gradePublishMode = mode;
  }

  setCourseScope(enabledCourses: EnabledCourseRef[], activeCourseId: number | null): void {
    this.enabledCourses = enabledCourses;
    this.activeCourseId = activeCourseId;
  }

  private buildCourseContextNote(): string {
    if (this.activeCourseId) {
      const active = this.enabledCourses.find((c) => c.id === this.activeCourseId);
      const label = active ? `"${active.name}" (ID: ${active.id})` : `ID ${this.activeCourseId}`;
      return `\n\nCONTEXTO DE CURSO ACTIVO: El profesor ha seleccionado el curso activo ${label}. Salvo que mencione explícitamente otro curso habilitado, aplica sus consultas, listados de tareas y correcciones directamente a este curso (course_id: ${this.activeCourseId}).`;
    }
    if (this.enabledCourses.length > 0) {
      const list = this.enabledCourses.map((c) => `- ${c.name} (ID: ${c.id})`).join('\n');
      return `\n\nCURSOS HABILITADOS PARA LA IA (no trabajes fuera de esta lista):\n${list}\nSi el profesor pide corregir tareas sin indicar de qué curso, pregúntale primero a cuál de estos cursos se refiere.`;
    }
    return '';
  }

  private withCourseContext(msgs: OpenAiMessage[]): OpenAiMessage[] {
    const note = this.buildCourseContextNote();
    if (!note || msgs.length === 0 || msgs[0].role !== 'system') return msgs;
    const baseSys = typeof msgs[0].content === 'string' ? msgs[0].content : '';
    return [{ ...msgs[0], content: `${baseSys}${note}` }, ...msgs.slice(1)];
  }

  private estimateMessageChars(msg: OpenAiMessage): number {
    if (typeof msg.content === 'string') return msg.content.length;
    if (Array.isArray(msg.content)) {
      return msg.content.reduce((acc, part) => {
        if (part.type === 'text') return acc + part.text.length;
        // Las imágenes ocupan un coste aproximado fijo aunque el dataUrl sea grande
        return acc + 1200;
      }, 0);
    }
    return 0;
  }

  /**
   * Construye la ventana de contexto segura para enviar al LLM:
   * - Conserva siempre el system prompt y el turno actual completo (con sus tool_calls/tool/imágenes).
   * - De los turnos anteriores, descarta payloads pesados de herramientas e imágenes antiguas,
   *   conservando solo los mensajes user/assistant limpios que quepan en maxContextChars.
   */
  private buildContextWindow(msgs: OpenAiMessage[]): OpenAiMessage[] {
    if (msgs.length <= 2) return msgs;

    const systemMsg = msgs[0]?.role === 'system' ? msgs[0] : null;
    const rest = systemMsg ? msgs.slice(1) : msgs;

    // Localizar el inicio del turno actual (último mensaje user de texto real)
    let currentTurnStart = -1;
    for (let i = rest.length - 1; i >= 0; i--) {
      if (rest[i].role === 'user' && typeof rest[i].content === 'string') {
        currentTurnStart = i;
        break;
      }
    }

    if (currentTurnStart <= 0) {
      return msgs;
    }

    const priorRaw = rest.slice(0, currentTurnStart);
    const currentTurn = rest.slice(currentTurnStart);

    // Limpiar turnos anteriores: solo user (texto) y assistant final (sin tool_calls)
    const cleanPrior: OpenAiMessage[] = priorRaw.filter((m) => {
      if (m.role === 'user') return typeof m.content === 'string' && m.content.trim().length > 0;
      if (m.role === 'assistant') {
        const hasToolCalls = Array.isArray(m.tool_calls) && m.tool_calls.length > 0;
        return !hasToolCalls && typeof m.content === 'string' && m.content.trim().length > 0;
      }
      return false;
    });

    const systemChars = systemMsg ? this.estimateMessageChars(systemMsg) : 0;
    const currentTurnChars = currentTurn.reduce((sum, m) => sum + this.estimateMessageChars(m), 0);
    const remainingBudget = Math.max(0, this.maxContextChars - systemChars - currentTurnChars);

    const selectedPrior: OpenAiMessage[] = [];
    let usedChars = 0;
    for (let i = cleanPrior.length - 1; i >= 0; i--) {
      const candidate = cleanPrior[i];
      const len = this.estimateMessageChars(candidate);
      if (usedChars + len > remainingBudget) {
        break;
      }
      selectedPrior.unshift(candidate);
      usedChars += len;
    }

    // Evitar empezar el historial recortado con un mensaje 'assistant' huérfano
    while (selectedPrior.length > 0 && selectedPrior[0].role === 'assistant') {
      selectedPrior.shift();
    }

    return [...(systemMsg ? [systemMsg] : []), ...selectedPrior, ...currentTurn];
  }

  get history(): OpenAiMessage[] {
    return this.messages;
  }

  /**
   * Convierte mensajes con role: 'tool' a mensajes 'user' para servidores Ollama/LiteLLM
   * cuyas plantillas Jinja fallan con "no user query found in messages" al recibir role:'tool'.
   */
  private buildFallbackMessages(msgs: OpenAiMessage[]): OpenAiMessage[] {
    const result: OpenAiMessage[] = [];
    for (const m of msgs) {
      if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0 && !m.content) {
        continue;
      }
      if (m.role === 'tool') {
        result.push({
          role: 'user',
          content: `[Resultado de herramienta ${m.name || 'tool'}]:\n${typeof m.content === 'string' ? m.content : ''}\n\nUtiliza estos datos para responder al profesor.`,
        });
        continue;
      }
      result.push(m);
    }
    return result;
  }

  private async requestModelStep(
    messagesToSend: OpenAiMessage[],
    tools: ReturnType<typeof ToolRegistry.getTools>,
    iteration: number
  ) {
    let stepText = '';
    let notifiedReasoning = false;
    return this.onStreamDelta
      ? await this.client.createChatCompletionStream({
          messages: messagesToSend,
          tools,
          onToken: (delta) => {
            stepText += delta;
            this.onStreamDelta?.(stepText);
          },
          onReasoningToken: () => {
            if (!notifiedReasoning && !stepText) {
              notifiedReasoning = true;
              this.onStatusUpdate?.(tr('progress.reasoning', { step: iteration }));
            }
          },
        })
      : await this.client.createChatCompletion({
          messages: messagesToSend,
          tools,
        });
  }

  async processUserMessage(userInput: string): Promise<string> {
    this.messages.push({
      role: 'user',
      content: userInput,
    });

    let iterations = 0;
    let lastStepSignature = '';
    const callCounts = new Map<string, number>();
    let consecutiveErrorSteps = 0;
    let stopReason: 'loop' | 'errors' | 'limit' | null = null;

    while (iterations < this.maxIterations) {
      iterations++;
      this.onStatusUpdate?.(tr('progress.queryingModel', { step: iterations }));

      const tools = ToolRegistry.getToolsForGroups(this.enabledToolGroups);
      const baseMessages = this.buildContextWindow(this.withCourseContext(this.messages));
      const payloadMessages = this.useUserRoleToolFallback
        ? this.buildFallbackMessages(baseMessages)
        : baseMessages;

      let response;
      try {
        response = await this.requestModelStep(payloadMessages, tools, iterations);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!this.useUserRoleToolFallback && /no user query found in messages/i.test(msg)) {
          this.useUserRoleToolFallback = true;
          this.onStreamDelta?.('');
          response = await this.requestModelStep(
            this.buildFallbackMessages(baseMessages),
            tools,
            iterations
          );
        } else {
          throw err;
        }
      }

      const choice = response.choices?.[0];
      if (!choice) {
        throw new Error('No se recibió respuesta válida del modelo de IA.');
      }

      const message = choice.message;
      // Si no hay tool_calls, hemos llegado a la respuesta final
      if (!message.tool_calls || message.tool_calls.length === 0) {
        const sanitizedFinalMsg: OpenAiMessage = {
          role: 'assistant',
          content: message.content ?? null,
          ...(message.reasoning_content ? { reasoning_content: message.reasoning_content } : {}),
        };
        this.messages.push(sanitizedFinalMsg);
        return typeof message.content === 'string' && message.content
          ? message.content
          : '(Respuesta sin contenido)';
      }

      // Detección inteligente de bucles antes de ejecutar herramientas redundantes
      const stepCallSignatures = message.tool_calls.map((c) =>
        normalizeToolCallSignature(c.function.name, c.function.arguments)
      );
      const stepSignature = [...stepCallSignatures].sort().join('|');
      const isConsecutiveRepeat = stepSignature === lastStepSignature;
      const isRepeatedTooOften = stepCallSignatures.some((sig) => (callCounts.get(sig) ?? 0) >= 2);

      if (isConsecutiveRepeat || isRepeatedTooOften) {
        stopReason = 'loop';
        this.onStreamDelta?.('');
        break;
      }

      lastStepSignature = stepSignature;
      for (const sig of stepCallSignatures) {
        callCounts.set(sig, (callCounts.get(sig) ?? 0) + 1);
      }

      // Sanitizar a campos estándar de OpenAI conservando reasoning_content (requerido por modelos Qwen3/DeepSeek en tool_calls)
      const sanitizedAssistantMsg: OpenAiMessage = {
        role: 'assistant',
        content: message.content ?? null,
        ...(message.reasoning_content ? { reasoning_content: message.reasoning_content } : {}),
        tool_calls: message.tool_calls,
      };
      this.messages.push(sanitizedAssistantMsg);

      // Si el modelo decidió llamar herramientas, limpiar vista previa parcial de texto
      this.onStreamDelta?.('');

      const pendingImages: Array<{ filename: string; dataUrl: string }> = [];
      let stepHadOnlyErrors = true;
      let shortCircuitReply: string | null = null;

      // Procesar cada tool call
      for (const call of message.tool_calls) {
        const toolName = call.function.name;

        // Meta-herramienta de carga bajo demanda (100 % independiente del idioma)
        if (toolName === ENABLE_TOOL_GROUP_NAME) {
          let requested: string[] = [];
          try {
            const parsed = JSON.parse(call.function.arguments || '{}') as {
              groups?: unknown;
              group?: unknown;
            };
            if (Array.isArray(parsed.groups)) {
              requested = parsed.groups.filter((g): g is string => typeof g === 'string');
            } else if (typeof parsed.group === 'string') {
              requested = [parsed.group];
            }
          } catch {
            requested = [];
          }

          const enabledNow: ToolGroupId[] = [];
          const unlockedTools = new Set<string>();
          for (const g of requested) {
            if (ToolRegistry.isValidToolGroup(g)) {
              this.enabledToolGroups.add(g);
              enabledNow.push(g);
              for (const t of NAMED_TOOL_GROUPS[g]) {
                unlockedTools.add(t);
              }
            }
          }

          stepHadOnlyErrors = enabledNow.length === 0;
          this.messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name: toolName,
            content: JSON.stringify(
              enabledNow.length > 0
                ? {
                    enabled_groups: enabledNow,
                    unlocked_tools: Array.from(unlockedTools),
                  }
                : {
                    error: 'No valid tool group provided.',
                  }
            ),
          });
          continue;
        }

        this.onStatusUpdate?.(tr('progress.runningTool', { tool: toolName }));

        const execResult = await ToolRegistry.executeTool(
          toolName,
          call.function.arguments,
          this.moodleClient,
          {
            aiClient: this.client,
            onProgress: this.onStatusUpdate,
            gradePublishMode: this.gradePublishMode,
            includeRubricBreakdownInFeedback: this.includeRubricBreakdownInFeedback,
            doubleCheckGradingMode: this.doubleCheckGradingMode,
            enabledCourseIds:
              this.enabledCourses.length > 0
                ? this.enabledCourses.map((c) => c.id)
                : undefined,
            activeCourseId: this.activeCourseId,
            moodleProfile: this.moodleProfile,
          }
        );

        if (!/^❌|error ejecutando|error:/i.test(execResult.output.trim())) {
          stepHadOnlyErrors = false;
        }

        if (execResult.images && execResult.images.length > 0) {
          pendingImages.push(...execResult.images);
        }

        if (execResult.pendingApproval) {
          this.onPendingApproval?.(execResult.pendingApproval);
        }

        if (execResult.pendingBulkReminder) {
          this.onPendingBulkReminder?.(execResult.pendingBulkReminder);
        }

        if (execResult.pendingContentPublish) {
          this.onPendingContentPublish?.(execResult.pendingContentPublish);
        }

        if (execResult.pendingCourseBlueprint) {
          this.onPendingCourseBlueprint?.(execResult.pendingCourseBlueprint);
        }

        if (execResult.taskList) {
          this.onTaskList?.(execResult.taskList);
        }

        if (execResult.rubric) {
          this.onRubric?.(execResult.rubric);
        }

        this.messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: toolName,
          content: execResult.output,
        });

        if (execResult.shortCircuitReply) {
          shortCircuitReply = execResult.shortCircuitReply;
        }
      }

      if (shortCircuitReply) {
        this.messages.push({ role: 'assistant', content: shortCircuitReply });
        this.onStatusUpdate?.('');
        return shortCircuitReply;
      }

      if (stepHadOnlyErrors) {
        consecutiveErrorSteps++;
        if (consecutiveErrorSteps >= 3) {
          stopReason = 'errors';
          break;
        }
      } else {
        consecutiveErrorSteps = 0;
      }

      // Si alguna herramienta devolvió imágenes de evidencia, adjuntarlas como mensaje multimodal
      if (pendingImages.length > 0) {
        const parts: OpenAiContentPart[] = [
          {
            type: 'text',
            text: `Imágenes adjuntas de la entrega analizada (${pendingImages.map((img) => img.filename).join(', ')}). Tenlas en cuenta para tu evaluación:`,
          },
          ...pendingImages.slice(0, 3).map(
            (img): OpenAiContentPart => ({
              type: 'image_url',
              image_url: { url: img.dataUrl },
            })
          ),
        ];
        this.messages.push({
          role: 'user',
          content: parts,
        });
      }
    }

    if (!stopReason) {
      stopReason = 'limit';
    }

    // Solicitar al modelo que sintetice la respuesta final con los datos ya recopilados
    this.onStatusUpdate?.(
      stopReason === 'loop' ? tr('progress.loopDetected') : tr('progress.synthesizing')
    );
    try {
      const windowed = this.buildContextWindow(this.withCourseContext(this.messages));
      const synthesisInstruction =
        stopReason === 'loop'
          ? 'Ya consultaste esos mismos datos anteriormente. No repitas llamadas a herramientas y redacta ahora tu respuesta final completa para el profesor utilizando la información ya recopilada.'
          : stopReason === 'errors'
            ? 'Las herramientas han devuelto varios errores consecutivos. Explica brevemente el problema encontrado al profesor y ofrece la mejor respuesta posible con la información disponible.'
            : 'Por favor, genera ahora tu respuesta o evaluación final completa y detallada para el usuario utilizando todos los datos y archivos analizados anteriormente.';

      const buildSynthesisMessages = (useFallback: boolean): OpenAiMessage[] => [
        ...(useFallback ? this.buildFallbackMessages(windowed) : windowed),
        {
          role: 'user',
          content: synthesisInstruction,
        },
      ];

      let finalResponse;
      try {
        finalResponse = await this.client.createChatCompletion({
          messages: buildSynthesisMessages(this.useUserRoleToolFallback),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!this.useUserRoleToolFallback && /no user query found in messages/i.test(msg)) {
          this.useUserRoleToolFallback = true;
          finalResponse = await this.client.createChatCompletion({
            messages: buildSynthesisMessages(true),
          });
        } else {
          throw err;
        }
      }

      const finalContent = finalResponse.choices?.[0]?.message?.content;
      if (typeof finalContent === 'string' && finalContent) {
        this.messages.push({ role: 'assistant', content: finalContent });
        return finalContent;
      }
    } catch {
      // Fallback
    }

    return 'Se detuvo la cadena de herramientas para evitar repeticiones. Puedes pedirle que continúe o concrete el paso siguiente.';
  }
}
