import type { OpenAiMessage } from '../../types/ai';
import type { OpenAiClient } from '../ai/OpenAiClient';
import type { MoodleClient } from '../moodle/MoodleClient';
import { tr } from '../../i18n';

/**
 * Constantes de sincronización 100% compatibles con EvaGrade (v2):
 * Almacena las rúbricas en un evento personal del usuario en Moodle (año 2099)
 * preservando drafts y course_settings que puedan existir desde EvaGrade.
 */
export const SYNC_EVENT_NAME = '[EvaGrade_Rubrics_Sync]';
export const SYNC_EVENT_TIMESTAMP = 4070908800; // 2099-01-01 00:00:00 UTC
export const SYNC_WINDOW_SECONDS = 86400;

const STORAGE_KEY = 'evapocket_rubrics_v1';
const GRADING_HISTORY_KEY = 'evapocket_grading_history_v1';
const SYNC_CACHE_TTL_MS = 60_000;

export interface RubricCriterion {
  name: string;
  description: string;
  weight: number;
  max_points?: number;
  extra?: boolean;
}

export interface RubricAnalysis {
  tipo_tarea?: string;
  desglose_puntos_detectado?: string;
  estrategia_pesos?: string;
}

export interface RubricSchema {
  analisis_previo?: RubricAnalysis;
  criteria: RubricCriterion[];
}

export interface StoredRubric {
  task_id: number;
  task_title: string;
  schema: RubricSchema;
  status: 'draft' | 'approved' | 'active';
  timestamp: number; // segundos Unix (compatible con Python time.time())
}

export interface TaskGradingRecord {
  model: string;
  publishedAt: number; // segundos Unix
  count: number;
}

interface RemoteSyncPayload {
  version?: number;
  last_synced?: number;
  schemas?: Record<string, StoredRubric>;
  drafts?: Record<string, unknown>;
  course_settings?: Record<string, unknown>;
  grading_history?: Record<string, TaskGradingRecord>;
}

export interface RubricSyncResult {
  synced: boolean;
  downloaded: number;
  uploaded: number;
  totalLocal: number;
  remoteEventFound: boolean;
  error?: string;
}

let activeProfileId: string | null = null;
let memoryStore: Record<string, StoredRubric> = {};
let memoryGradingHistory: Record<string, TaskGradingRecord> = {};
let lastSyncAt = 0;

function getRubricsKey(): string {
  return activeProfileId ? `${STORAGE_KEY}:${activeProfileId}` : STORAGE_KEY;
}

function getHistoryKey(): string {
  return activeProfileId ? `${GRADING_HISTORY_KEY}:${activeProfileId}` : GRADING_HISTORY_KEY;
}

function readGradingHistory(): Record<string, TaskGradingRecord> {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(getHistoryKey());
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, TaskGradingRecord>;
        if (parsed && typeof parsed === 'object') {
          memoryGradingHistory = parsed;
          return parsed;
        }
      }
      memoryGradingHistory = {};
      return {};
    }
  } catch {
    // fallback a memoria
  }
  return memoryGradingHistory;
}

function writeGradingHistory(data: Record<string, TaskGradingRecord>): void {
  memoryGradingHistory = data;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(getHistoryKey(), JSON.stringify(data));
    }
  } catch {
    // ignore quota errors
  }
}

function readStore(): Record<string, StoredRubric> {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(getRubricsKey());
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, StoredRubric>;
        if (parsed && typeof parsed === 'object') {
          memoryStore = parsed;
          return parsed;
        }
      }
      memoryStore = {};
      return {};
    }
  } catch {
    // fallback a memoria
  }
  return memoryStore;
}

function writeStore(data: Record<string, StoredRubric>): void {
  memoryStore = data;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(getRubricsKey(), JSON.stringify(data));
    }
  } catch {
    // ignore quota errors
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ');
}

export function parseSyncPayload(rawDescription?: string): RemoteSyncPayload {
  if (!rawDescription || !rawDescription.trim()) return {};
  try {
    return JSON.parse(rawDescription) as RemoteSyncPayload;
  } catch {
    // Algunos Moodle envuelven el texto en <p>...</p> o escapan entidades HTML
    const stripped = decodeHtmlEntities(rawDescription.replace(/<[^>]+>/g, '')).trim();
    const match = stripped.match(/\{[\s\S]*\}/);
    if (!match) return {};
    try {
      return JSON.parse(match[0]) as RemoteSyncPayload;
    } catch {
      return {};
    }
  }
}

function stripHtml(html?: string): string {
  return (html || '')
    .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeCriteria(rawCriteria: unknown): RubricCriterion[] {
  if (!Array.isArray(rawCriteria)) return [];
  const valid: RubricCriterion[] = [];
  for (const item of rawCriteria) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name || obj.nombre || '').trim();
    if (!name) continue;
    const description = String(obj.description || obj.descripcion || '').trim();
    const weight = Number(obj.weight ?? obj.peso ?? 0);
    valid.push({
      name,
      description,
      weight: Number.isNaN(weight) || weight < 0 ? 0 : Math.round(weight * 100) / 100,
      max_points: 100,
      extra: Boolean(obj.extra),
    });
  }
  return valid;
}

export function parseRubricJson(raw: string): RubricSchema {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('El modelo no devolvió un JSON válido de rúbrica.');
  }

  const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
  const rawCriteria =
    parsed.criteria ?? parsed.criterios ?? parsed.rubric ?? parsed.rubrica;
  const criteria = normalizeCriteria(rawCriteria);
  if (criteria.length === 0) {
    throw new Error('La rúbrica generada no contiene criterios válidos.');
  }

  const analisis =
    parsed.analisis_previo && typeof parsed.analisis_previo === 'object'
      ? (parsed.analisis_previo as RubricAnalysis)
      : undefined;

  return {
    ...(analisis ? { analisis_previo: analisis } : {}),
    criteria,
  };
}

export const RubricStore = {
  getRubric(taskId: number): StoredRubric | null {
    const store = readStore();
    return store[String(taskId)] ?? null;
  },

  getAllRubrics(): Record<string, StoredRubric> {
    return { ...readStore() };
  },

  hasRubric(taskId: number): boolean {
    return Boolean(readStore()[String(taskId)]);
  },

  saveRubric(input: {
    taskId: number;
    taskTitle: string;
    schema: RubricSchema;
    status?: 'draft' | 'approved' | 'active';
    timestamp?: number;
  }): StoredRubric {
    const store = readStore();
    const record: StoredRubric = {
      task_id: Number(input.taskId),
      task_title: input.taskTitle,
      schema: input.schema,
      status: input.status ?? 'approved',
      timestamp: input.timestamp ?? Math.floor(Date.now() / 1000),
    };
    store[String(input.taskId)] = record;
    writeStore(store);
    return record;
  },

  deleteRubric(taskId: number): void {
    const store = readStore();
    delete store[String(taskId)];
    writeStore(store);
  },

  getTaskGrading(taskId: number): TaskGradingRecord | null {
    return readGradingHistory()[String(taskId)] ?? null;
  },

  recordTaskGrading(
    taskId: number,
    input: { model: string; count: number; publishedAt?: number }
  ): TaskGradingRecord | null {
    const cleanModel = (input.model || '').trim();
    if (!cleanModel) return null;
    const history = readGradingHistory();
    const record: TaskGradingRecord = {
      model: cleanModel,
      count: Math.max(1, Math.round(input.count || 1)),
      publishedAt: input.publishedAt ?? Math.floor(Date.now() / 1000),
    };
    history[String(taskId)] = record;
    writeGradingHistory(history);
    return record;
  },

  clearAll(): void {
    memoryStore = {};
    memoryGradingHistory = {};
    lastSyncAt = 0;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(getRubricsKey());
        localStorage.removeItem(getHistoryKey());
      }
    } catch {
      // ignore
    }
  },

  /**
   * Aísla las rúbricas y el historial de correcciones por perfil/sitio de Moodle activo.
   */
  setActiveProfile(profileId: string | null): void {
    const next = profileId?.trim() || null;
    if (next !== activeProfileId) {
      activeProfileId = next;
      memoryStore = {};
      memoryGradingHistory = {};
      lastSyncAt = 0;
    }
  },

  /**
   * Formatea una rúbrica estructurada en texto claro para inyectar en el corrector por lotes.
   */
  formatRubricForPrompt(rubric: StoredRubric): string {
    const lines: string[] = [];
    if (rubric.schema.analisis_previo?.desglose_puntos_detectado) {
      lines.push(`Baremo detectado: ${rubric.schema.analisis_previo.desglose_puntos_detectado}`);
    }
    rubric.schema.criteria.forEach((c, idx) => {
      const extraTag = c.extra ? ' [BONUS/EXTRA]' : '';
      lines.push(`${idx + 1}. ${c.name} (${c.weight}%)${extraTag}: ${c.description}`);
    });
    return lines.join('\n');
  },

  /**
   * Sincroniza bidireccionalmente las rúbricas con el evento personal
   * `[EvaGrade_Rubrics_Sync]` del calendario de Moodle (año 2099),
   * preservando intactos los `drafts` y `course_settings` remotos.
   */
  async syncWithMoodle(
    client: MoodleClient,
    options: { force?: boolean; forceUpload?: boolean } = {}
  ): Promise<RubricSyncResult> {
    const nowMs = Date.now();
    if (!options.force && !options.forceUpload && nowMs - lastSyncAt < SYNC_CACHE_TTL_MS) {
      return {
        synced: false,
        downloaded: 0,
        uploaded: 0,
        totalLocal: Object.keys(readStore()).length,
        remoteEventFound: false,
      };
    }

    try {
      const events = await client.getCalendarEvents({
        userevents: 1,
        siteevents: 0,
        timestart: SYNC_EVENT_TIMESTAMP - SYNC_WINDOW_SECONDS,
        timeend: SYNC_EVENT_TIMESTAMP + SYNC_WINDOW_SECONDS,
      });

      const remoteEvent = events.find((e) => e.name === SYNC_EVENT_NAME);
      const remotePayload = remoteEvent ? parseSyncPayload(remoteEvent.description) : {};
      const remoteSchemas = remotePayload.schemas || {};
      const remoteHistory = remotePayload.grading_history || {};

      const localSchemas = readStore();
      const localHistory = readGradingHistory();
      let downloaded = 0;
      let historyDownloaded = 0;
      let needsUpload = Boolean(options.forceUpload);

      // 1. Descargar o actualizar desde remoto si el timestamp remoto es más reciente
      for (const [taskIdKey, rInfo] of Object.entries(remoteSchemas)) {
        if (!rInfo || !rInfo.schema || !Array.isArray(rInfo.schema.criteria)) continue;
        const rTs = Number(rInfo.timestamp || 0);
        const local = localSchemas[taskIdKey];
        if (!local) {
          localSchemas[taskIdKey] = {
            task_id: Number(rInfo.task_id || taskIdKey),
            task_title: rInfo.task_title || `Tarea ${taskIdKey}`,
            schema: rInfo.schema,
            status: rInfo.status || 'approved',
            timestamp: rTs,
          };
          downloaded++;
        } else {
          const lTs = Number(local.timestamp || 0);
          if (rTs > lTs) {
            localSchemas[taskIdKey] = {
              task_id: Number(rInfo.task_id || taskIdKey),
              task_title: rInfo.task_title || local.task_title,
              schema: rInfo.schema,
              status: rInfo.status || 'approved',
              timestamp: rTs,
            };
            downloaded++;
          } else if (lTs > rTs) {
            needsUpload = true;
          }
        }
      }

      // 2. Comprobar si hay rúbricas locales que faltan en remoto
      for (const taskIdKey of Object.keys(localSchemas)) {
        if (!remoteSchemas[taskIdKey]) {
          needsUpload = true;
          break;
        }
      }

      if (downloaded > 0) {
        writeStore(localSchemas);
      }

      // 2b. Sincronizar historial ligero de modelos por tarea (sin PII)
      for (const [taskIdKey, rHist] of Object.entries(remoteHistory)) {
        if (!rHist || !rHist.model) continue;
        const rTs = Number(rHist.publishedAt || 0);
        const local = localHistory[taskIdKey];
        if (!local || rTs > Number(local.publishedAt || 0)) {
          localHistory[taskIdKey] = {
            model: String(rHist.model),
            publishedAt: rTs,
            count: Number(rHist.count || 1),
          };
          historyDownloaded++;
        } else if (Number(local.publishedAt || 0) > rTs) {
          needsUpload = true;
        }
      }
      for (const taskIdKey of Object.keys(localHistory)) {
        if (!remoteHistory[taskIdKey]) {
          needsUpload = true;
          break;
        }
      }
      if (historyDownloaded > 0) {
        writeGradingHistory(localHistory);
      }

      // 3. Subir evento unificado si hay cambios locales
      let uploaded = 0;
      if (needsUpload && (Object.keys(localSchemas).length > 0 || Object.keys(localHistory).length > 0)) {
        if (remoteEvent?.id) {
          try {
            await client.deleteCalendarEvents([{ eventid: remoteEvent.id, repeat: 0 }]);
          } catch {
            // continuar intentando crear el evento actualizado
          }
        }

        const nextPayload: RemoteSyncPayload = {
          version: 2,
          last_synced: Math.floor(Date.now() / 1000),
          schemas: localSchemas,
          drafts: remotePayload.drafts || {},
          course_settings: remotePayload.course_settings || {},
          grading_history: localHistory,
        };

        await client.createCalendarEvents([
          {
            name: SYNC_EVENT_NAME,
            description: JSON.stringify(nextPayload),
            format: 1,
            courseid: 0,
            eventtype: 'user',
            timestart: SYNC_EVENT_TIMESTAMP,
          },
        ]);
        uploaded = Object.keys(localSchemas).length;
      }

      lastSyncAt = Date.now();
      return {
        synced: true,
        downloaded,
        uploaded,
        totalLocal: Object.keys(localSchemas).length,
        remoteEventFound: Boolean(remoteEvent),
      };
    } catch (err) {
      return {
        synced: false,
        downloaded: 0,
        uploaded: 0,
        totalLocal: Object.keys(readStore()).length,
        remoteEventFound: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  /**
   * Genera una rúbrica estructurada a partir del enunciado de la tarea en Moodle,
   * la guarda en local y la sincroniza en el calendario de Moodle.
   */
  async generateRubricFromAssignment(
    moodleClient: MoodleClient,
    aiClient: OpenAiClient,
    params: {
      courseId: number;
      assignmentId: number;
      customInstructions?: string;
      onProgress?: (status: string) => void;
    }
  ): Promise<{ rubric: StoredRubric; sync: RubricSyncResult }> {
    params.onProgress?.(tr('progress.readingPrompt'));
    const assignments = await moodleClient.getAssignments([params.courseId]);
    const assignment = assignments.find((a) => a.id === params.assignmentId);
    const taskTitle = assignment?.name || `Tarea ${params.assignmentId}`;
    const maxGrade = assignment?.grade && assignment.grade > 0 ? assignment.grade : 10;
    const instructions = stripHtml(assignment?.intro).slice(0, 4000);

    params.onProgress?.(tr('progress.generatingRubric'));
    const customPart = params.customInstructions?.trim()
      ? `\nInstrucciones adicionales del docente:\n${params.customInstructions.trim()}\n`
      : '';

    const messages: OpenAiMessage[] = [
      {
        role: 'system',
        content: `Eres un diseñador pedagógico y evaluador educativo experto. Analiza el enunciado de la tarea y crea una rúbrica estructurada de criterios observables y matemáticamente coherentes.

REGLAS CLAVE:
1. Detecta el idioma principal del enunciado (Valencià/Català, Castellano o Inglés) y redacta los criterios en ese mismo idioma.
2. Si el enunciado especifica puntuaciones, porcentajes o niveles DUA (ej. "Nivell Base fins a 8p + Repte Hacker 2p"), los pesos ("weight") DEBEN respetar exactamente esas proporciones sobre la nota máxima (${maxGrade}).
3. Si está dividido en apartados/ejercicios sin puntos explícitos, crea un criterio por apartado relevante ponderado proporcionalmente.
4. Si es un proyecto abierto, diseña entre 3 y 5 criterios claros (requisitos funcionales, rigor técnico/metodología, presentación/formato).
5. La suma de "weight" de los criterios con "extra": false DEBE sumar exactamente 100. Si hay bonus opcional adicional al 100%, márcalo con "extra": true.${customPart}

Devuelve EXCLUSIVAMENTE un JSON válido con esta estructura exacta (sin texto fuera del JSON):
{
  "analisis_previo": {
    "tipo_tarea": "multinivel_dua | por_ejercicios | proyecto_abierto",
    "desglose_puntos_detectado": "Resumen de puntos/secciones detectados",
    "estrategia_pesos": "Cómo se reparten los pesos"
  },
  "criteria": [
    {
      "name": "Nombre breve del criterio",
      "description": "Qué debe cumplir la entrega para obtener el máximo en este criterio",
      "weight": 50,
      "max_points": 100,
      "extra": false
    }
  ]
}`,
      },
      {
        role: 'user',
        content: `TAREA: ${taskTitle}\nNOTA MÁXIMA: ${maxGrade}\nENUNCIADO:\n${instructions || '(Sin enunciado detallado en Moodle; diseña criterios estándar adecuados al título de la tarea.)'}`,
      },
    ];

    const completion = await aiClient.createChatCompletionStream({
      messages,
      temperature: 0.2,
      onRateLimitWait: (waitMs, attempt, maxAttempts) => {
        const secs = Math.max(1, Math.round(waitMs / 1000));
        params.onProgress?.(`⏳ Servidor IA saturado, reintentando en ${secs}s (${attempt}/${maxAttempts})…`);
      },
    });
    const rawContent = completion.choices?.[0]?.message?.content;
    const contentStr = typeof rawContent === 'string' ? rawContent : '';
    const schema = parseRubricJson(contentStr);

    const rubric = this.saveRubric({
      taskId: params.assignmentId,
      taskTitle,
      schema,
      status: 'draft',
    });

    params.onProgress?.(tr('progress.syncingRubric'));
    const sync = await this.syncWithMoodle(moodleClient, { forceUpload: true });

    return { rubric, sync };
  },
};
