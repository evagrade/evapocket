import type { DoubleCheckGradingMode, GradePublishMode, OpenAiTool } from '../../types/ai';
import { tr } from '../../i18n';
import type { MoodleClient } from '../moodle/MoodleClient';
import type { MoodleAssignGrade, MoodleGradeItem, MoodleProfile, MoodleSubmission } from '../../types/moodle';
import type {
  BulkReminderRecipient,
  PendingBulkReminder,
  PendingContentPublish,
  RubricAttachment,
  TaskListAttachment,
  TaskListCardItem,
} from '../../types/conversation';
import type {
  CourseBlueprintItem,
  CourseBlueprintSection,
  PendingCourseBlueprint,
} from '../../types/courseBlueprint';
import { computeWeeklyDueDate } from '../moodle/authoring/CourseBuilderService';
import { formatQuestionsToGift, type GiftQuestion } from '../moodle/authoring/GiftFormatter';
import { inspectMoodleQuizQuestions } from '../moodle/authoring/MoodleWebAuthoring';
import type { OpenAiClient } from './OpenAiClient';
import { analyzeCohortSimilarity, type SimilaritySubmission } from '../analyzer/SimilarityEngine';
import {
  GradingDraftStore,
  type PendingGradeApproval,
} from '../grading/GradingDraftStore';
import { RubricStore, normalizeCriteria } from '../grading/RubricStore';
import { runBatchGrading, runModelCalibration, type BatchGradingProgressInfo } from '../grading/BatchGrader';
import { assessTaskFeasibility } from '../analyzer/TaskFeasibilityChecker';

export interface ToolExecutionContext {
  aiClient?: OpenAiClient;
  onProgress?: (status: string) => void;
  onStudentProgress?: (info: BatchGradingProgressInfo) => void;
  signal?: AbortSignal;
  gradePublishMode?: GradePublishMode;
  includeRubricBreakdownInFeedback?: boolean;
  doubleCheckGradingMode?: DoubleCheckGradingMode;
  enabledCourseIds?: number[];
  activeCourseId?: number | null;
  moodleProfile?: MoodleProfile;
}

function checkCourseAllowed(courseId: number, context?: ToolExecutionContext): string | null {
  const allowed = context?.enabledCourseIds;
  if (allowed && allowed.length > 0 && !allowed.includes(courseId)) {
    return `Error: el curso ${courseId} no está habilitado para trabajar con la IA. Puedes activarlo en Ajustes → Moodle → Cursos.`;
  }
  return null;
}

function resolveCourseId(raw: unknown, context?: ToolExecutionContext): number {
  const parsed = Number(raw);
  if (parsed > 0 && !Number.isNaN(parsed)) return parsed;
  if (context?.activeCourseId && context.activeCourseId > 0) return context.activeCourseId;
  return 0;
}

export interface ToolExecutionResult {
  toolName: string;
  output: string;
  isError?: boolean;
  images?: Array<{ filename: string; dataUrl: string }>;
  pendingApproval?: PendingGradeApproval;
  pendingBulkReminder?: PendingBulkReminder;
  pendingContentPublish?: PendingContentPublish;
  pendingCourseBlueprint?: PendingCourseBlueprint;
  taskList?: TaskListAttachment;
  rubric?: RubricAttachment;
  /** Si se informa, AgentEngine devuelve este texto directamente sin una 2ª llamada al LLM (p. ej. bloqueo FeatureGate). */
  shortCircuitReply?: string;
}

export const MOODLE_TOOLS: OpenAiTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_courses',
      description: 'Obtiene la lista de cursos en los que el profesor está matriculado en Moodle, con sus IDs, nombres cortos y nombres completos.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_enrolled_users',
      description: 'Obtiene la lista de alumnos o usuarios matriculados en un curso específico, incluyendo sus nombres completos (fullname), nombre, apellidos e ID de usuario.',
      parameters: {
        type: 'object',
        properties: {
          course_id: {
            type: 'number',
            description: 'El ID numérico del curso en Moodle (ej: 385144)',
          },
        },
        required: ['course_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_course_assignments',
      description: 'Obtiene el listado de tareas (assignments), fechas límite y estado de corrección (entregadas, calificadas y pendientes por calificar) para un curso específico.',
      parameters: {
        type: 'object',
        properties: {
          course_id: {
            type: 'number',
            description: 'El ID numérico del curso en Moodle (ej: 385141)',
          },
        },
        required: ['course_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_assignment_submissions',
      description: 'Obtiene las entregas de una tarea y su estado (submitted, draft, new). Si se indica course_id, incluye los nombres completos de los alumnos.',
      parameters: {
        type: 'object',
        properties: {
          assignment_id: {
            type: 'number',
            description: 'El ID numérico de la tarea (assignment) en Moodle',
          },
          course_id: {
            type: 'number',
            description: 'El ID numérico del curso (opcional para resolver automáticamente los nombres de los alumnos)',
          },
        },
        required: ['assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_pending_students',
      description: 'Obtiene la lista de alumnos rezagados o con entregas pendientes para una tarea de un curso, con sus nombres completos, apellidos e IDs.',
      parameters: {
        type: 'object',
        properties: {
          course_id: {
            type: 'number',
            description: 'ID numérico del curso en Moodle',
          },
          assignment_id: {
            type: 'number',
            description: 'ID numérico de la tarea en Moodle',
          },
        },
        required: ['course_id', 'assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_instant_message',
      description: 'Envía un mensaje privado instantáneo a un estudiante o usuario a través de Moodle.',
      parameters: {
        type: 'object',
        properties: {
          user_id: {
            type: 'number',
            description: 'ID numérico del usuario destinatario en Moodle',
          },
          message: {
            type: 'string',
            description: 'Texto del mensaje a enviar',
          },
        },
        required: ['user_id', 'message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_student_submission_content',
      description: 'Descarga y analiza en profundidad la entrega de un alumno (documentos LibreOffice .odt, Word .docx, PDF, proyectos Scratch .sb3 descompilando bloques y sprites, imágenes de evidencia, código fuente Python/HTML o texto en línea). Permite evaluar y corregir.',
      parameters: {
        type: 'object',
        properties: {
          assignment_id: {
            type: 'number',
            description: 'ID numérico de la tarea en Moodle',
          },
          user_id: {
            type: 'number',
            description: 'ID numérico del alumno en Moodle',
          },
          course_id: {
            type: 'number',
            description: 'ID del curso para resolver el nombre del alumno (opcional pero recomendado)',
          },
        },
        required: ['assignment_id', 'user_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_student_grade',
      description: 'Publica la calificación numérica y el comentario/feedback formativo para un alumno en una tarea de Moodle.',
      parameters: {
        type: 'object',
        properties: {
          assignment_id: {
            type: 'number',
            description: 'ID numérico de la tarea en Moodle',
          },
          user_id: {
            type: 'number',
            description: 'ID numérico del alumno en Moodle',
          },
          grade: {
            type: 'number',
            description: 'Nota asignada (ej: 8.5 sobre 10)',
          },
          feedback: {
            type: 'string',
            description: 'Texto de retroalimentación pedagógica y formativa para el alumno',
          },
        },
        required: ['assignment_id', 'user_id', 'grade', 'feedback'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_course_gradebook',
      description: 'Obtiene el libro de calificaciones de un curso: notas de todos los alumnos por ítem (tareas, cuestionarios, total) con estadísticas por ítem (media, aprobados, suspensos).',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso en Moodle' },
        },
        required: ['course_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_student_grades',
      description: 'Obtiene todas las notas de un alumno concreto en un curso. Usa get_enrolled_users antes si solo conoces su nombre.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso en Moodle' },
          user_id: { type: 'number', description: 'ID numérico del alumno en Moodle' },
        },
        required: ['course_id', 'user_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_grading_summary',
      description: 'Resumen de calificación de una tarea: alumnos matriculados, entregas realizadas, calificadas, pendientes de calificar y sin entregar, con nombres.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso en Moodle' },
          assignment_id: { type: 'number', description: 'ID numérico de la tarea en Moodle' },
        },
        required: ['course_id', 'assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_task_similarity',
      description: 'Analiza las entregas enviadas de una tarea y detecta parejas de alumnos con alta similitud o sospecha de copia (soporta texto, documentos, código fuente y proyectos Scratch .sb3).',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso en Moodle' },
          assignment_id: { type: 'number', description: 'ID numérico de la tarea en Moodle' },
          threshold: {
            type: 'number',
            description: 'Umbral mínimo de similitud entre 0 y 1 (por defecto 0.80 = 80%)',
          },
        },
        required: ['course_id', 'assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grade_assignment_batch',
      description: 'Evalúa en lote las entregas pendientes de calificar de una tarea usando llamadas aisladas al LLM y guarda las notas y feedbacks como BORRADORES locales sin publicarlos todavía en Moodle. Devuelve una tabla resumen para que el profesor revise antes de publicar.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso en Moodle' },
          assignment_id: { type: 'number', description: 'ID numérico de la tarea en Moodle' },
          rubric: {
            type: 'string',
            description: 'Criterios de evaluación o rúbrica opcionales del docente (si se omite, se usa el enunciado de Moodle)',
          },
          student_ids: {
            type: 'array',
            items: { type: 'number' },
            description: 'Lista opcional de IDs de alumnos concretos a evaluar',
          },
          limit: {
            type: 'number',
            description: 'Máximo de entregas a evaluar en este lote (por defecto 15, máximo 30)',
          },
          include_already_graded: {
            type: 'boolean',
            description: 'Si es true, reevalúa también entregas que ya tienen nota en Moodle (por defecto false)',
          },
        },
        required: ['course_id', 'assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calibrate_grading_model',
      description: 'Evalúa a ciegas una muestra de entregas YA calificadas por el profesor en Moodle (sin revelar la nota real al modelo ni modificar Moodle ni borradores) para medir la fiabilidad, desviación media y sesgo del modelo activo frente al criterio del docente.',
      parameters: {
        type: 'object',
        properties: {
          course_id: {
            type: 'number',
            description: 'ID numérico del curso',
          },
          assignment_id: {
            type: 'number',
            description: 'ID numérico de la tarea que ya tiene entregas calificadas por el profesor',
          },
          sample_size: {
            type: 'number',
            description: 'Número de entregas ya calificadas a comparar (por defecto 3, máximo 5)',
          },
          rubric: {
            type: 'string',
            description: 'Rúbrica opcional; si se omite usa automáticamente la rúbrica guardada para la tarea',
          },
        },
        required: ['course_id', 'assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_grading_drafts',
      description: 'Lista los borradores de calificación guardados localmente (para una tarea concreta o el resumen de todas las tareas con borradores).',
      parameters: {
        type: 'object',
        properties: {
          assignment_id: {
            type: 'number',
            description: 'ID numérico de la tarea (opcional; si se omite, lista las tareas que tienen borradores)',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_grading_draft',
      description: 'Modifica la nota o el feedback de un borrador local antes de publicarlo en Moodle.',
      parameters: {
        type: 'object',
        properties: {
          assignment_id: { type: 'number', description: 'ID numérico de la tarea' },
          user_id: { type: 'number', description: 'ID numérico del alumno' },
          grade: { type: 'number', description: 'Nueva nota propuesta (opcional)' },
          feedback: { type: 'string', description: 'Nuevo texto de feedback (opcional)' },
        },
        required: ['assignment_id', 'user_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'publish_grading_drafts',
      description: 'Publica en Moodle los borradores locales de calificación de una tarea (todos los pendientes o solo los alumnos indicados). USAR SOLO TRAS CONFIRMACIÓN EXPLÍCITA DEL PROFESOR.',
      parameters: {
        type: 'object',
        properties: {
          assignment_id: { type: 'number', description: 'ID numérico de la tarea en Moodle' },
          user_ids: {
            type: 'array',
            items: { type: 'number' },
            description: 'Lista opcional de IDs de alumnos concretos a publicar (si se omite, publica todos los borradores en estado draft)',
          },
        },
        required: ['assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_task_rubric',
      description: 'Comprueba si ya existe una rúbrica guardada para una tarea (en caché local o sincronizada desde el evento [EvaGrade_Rubrics_Sync] del calendario de Moodle).',
      parameters: {
        type: 'object',
        properties: {
          assignment_id: { type: 'number', description: 'ID numérico de la tarea en Moodle' },
        },
        required: ['assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_task_rubric',
      description: 'Genera automáticamente una rúbrica estructurada a partir del enunciado de una tarea en Moodle (respetando baremos explícitos y niveles DUA), la guarda en local y la sincroniza en el calendario de Moodle ([EvaGrade_Rubrics_Sync]).',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso en Moodle' },
          assignment_id: { type: 'number', description: 'ID numérico de la tarea en Moodle' },
          custom_instructions: {
            type: 'string',
            description: 'Instrucciones adicionales opcionales del docente para ajustar criterios o pesos',
          },
        },
        required: ['course_id', 'assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_task_rubric',
      description: 'Guarda o actualiza la rúbrica de una tarea (por ejemplo tras ajustar pesos o criterios pedidos por el docente) y la sincroniza en el calendario de Moodle ([EvaGrade_Rubrics_Sync]).',
      parameters: {
        type: 'object',
        properties: {
          assignment_id: { type: 'number', description: 'ID numérico de la tarea en Moodle' },
          task_title: { type: 'string', description: 'Nombre de la tarea' },
          criteria: {
            type: 'array',
            description: 'Lista de criterios de evaluación (los pesos con extra=false deben sumar 100)',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                weight: { type: 'number' },
                extra: { type: 'boolean' },
              },
              required: ['name', 'description', 'weight'],
            },
          },
        },
        required: ['assignment_id', 'criteria'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_upcoming_tasks',
      description: 'Lista las tareas con fecha de entrega próxima dentro de un rango de días (en un curso concreto o en todos los cursos).',
      parameters: {
        type: 'object',
        properties: {
          course_id: {
            type: 'number',
            description: 'ID numérico del curso (opcional; si se omite, consulta todos los cursos del docente)',
          },
          days: {
            type: 'number',
            description: 'Número de días hacia adelante a consultar (por defecto 14)',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_task_details',
      description: 'Obtiene los detalles completos de una tarea: enunciado, fechas de apertura/entrega/límite/calificación y nota máxima.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso' },
          assignment_id: { type: 'number', description: 'ID numérico de la tarea' },
        },
        required: ['course_id', 'assignment_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_missing_submissions',
      description: 'Resume las entregas que faltan en todo un curso, agrupadas tanto por tarea como por alumno.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso' },
          include_open: {
            type: 'boolean',
            description: 'Si es true, incluye también tareas aún abiertas (por defecto false, solo vencidas)',
          },
        },
        required: ['course_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_quizzes',
      description: 'Lista los cuestionarios (quizzes) de un curso con sus fechas de apertura/cierre, tiempo límite y nota máxima.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso' },
        },
        required: ['course_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_quiz_attempts',
      description: 'Consulta los intentos y puntuaciones de los alumnos en un cuestionario, indicando también quiénes no han hecho ningún intento.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso' },
          quiz_id: { type: 'number', description: 'ID numérico del cuestionario' },
          user_id: { type: 'number', description: 'ID opcional de un alumno concreto para filtrar' },
        },
        required: ['course_id', 'quiz_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_quiz_review',
      description: 'Obtiene el desglose pregunta a pregunta y puntuación de un intento concreto de cuestionario.',
      parameters: {
        type: 'object',
        properties: {
          attempt_id: { type: 'number', description: 'ID numérico del intento de cuestionario' },
        },
        required: ['attempt_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_quiz_questions',
      description:
        'Comprueba si un cuestionario tiene preguntas cargadas y devuelve la lista de preguntas (slot, título, tipo y puntuación) directamente desde Moodle, incluso cuando todavía no hay ningún intento de alumnado.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso' },
          quiz_id: { type: 'number', description: 'ID numérico del cuestionario (el campo id de list_quizzes)' },
          cmid: { type: 'number', description: 'Opcional: ID del módulo del curso (coursemodule/cmid) si ya lo conoces' },
        },
        required: ['course_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_forums',
      description: 'Lista los foros de un curso con su tipo, descripción y número de debates.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID numérico del curso' },
        },
        required: ['course_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_forum_discussions',
      description: 'Lista los hilos/debates recientes de un foro concreto.',
      parameters: {
        type: 'object',
        properties: {
          forum_id: { type: 'number', description: 'ID numérico del foro' },
          limit: { type: 'number', description: 'Número máximo de debates a devolver (por defecto 20)' },
        },
        required: ['forum_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_discussion_posts',
      description: 'Lee los mensajes/respuestas de un hilo concreto de un foro.',
      parameters: {
        type: 'object',
        properties: {
          discussion_id: { type: 'number', description: 'ID numérico del debate/hilo' },
        },
        required: ['discussion_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_bulk_reminders',
      description:
        'Prepara un envío masivo de recordatorios por mensajería privada de Moodle con confirmación previa (human-in-the-loop). NUNCA envía los mensajes automáticamente: genera una tarjeta interactiva en el chat para que el docente revise los destinatarios (pudiendo desmarcar alumnos), edite el texto y pulse Confirmar envío.',
      parameters: {
        type: 'object',
        properties: {
          course_id: {
            type: 'number',
            description: 'ID numérico del curso en Moodle (opcional si hay curso activo)',
          },
          assignment_id: {
            type: 'number',
            description:
              'ID numérico de la tarea. Si se indica y no se pasa user_ids, selecciona automáticamente a los alumnos pendientes de entregar esa tarea.',
          },
          user_ids: {
            type: 'array',
            items: { type: 'number' },
            description: 'Lista explícita de IDs de usuarios destinatarios (opcional si se pasa assignment_id)',
          },
          exclude_user_ids: {
            type: 'array',
            items: { type: 'number' },
            description: 'Lista opcional de IDs de alumnos a excluir del recordatorio',
          },
          message: {
            type: 'string',
            description:
              'Texto del recordatorio a enviar. Puede incluir {nombre} para personalizar con el nombre de pila de cada alumno.',
          },
          title: {
            type: 'string',
            description: 'Título opcional del recordatorio o nombre de la tarea',
          },
        },
        required: ['message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_course_sections',
      description:
        'Obtiene las secciones/temas/semanas de un curso de Moodle (número de sección y título) para elegir dónde crear una tarea o página.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID del curso en Moodle' },
        },
        required: ['course_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_moodle_assignment',
      description:
        'Prepara un borrador interactivo de TAREA (mod_assign) con enunciado HTML limpio para que el docente lo revise, edite y publique en Moodle (oculta al alumnado por defecto). Nunca publica sin confirmación.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID del curso en Moodle' },
          section: { type: 'number', description: 'Número de sección/tema destino (0 = General)' },
          title: { type: 'string', description: 'Título de la tarea' },
          intro_html: {
            type: 'string',
            description:
              'Enunciado completo en HTML semántico limpio (párrafos, listas, tarjetas Bootstrap 5; sin <script>).',
          },
          due_date_iso: {
            type: 'string',
            description: 'Fecha de entrega opcional en formato YYYY-MM-DDTHH:mm (ej. 2026-12-25T23:59).',
          },
          max_grade: { type: 'number', description: 'Nota máxima (por defecto 10)' },
          grade_category: {
            type: 'string',
            description: 'Nombre o ID opcional de la categoría del libro de calificaciones donde ubicar la tarea.',
          },
          allow_file_submission: { type: 'boolean', description: 'Permitir archivos enviados (por defecto true)' },
          allow_online_text: { type: 'boolean', description: 'Permitir texto en línea (por defecto false)' },
          visible: { type: 'boolean', description: 'Visible al alumnado (por defecto false = oculto)' },
        },
        required: ['course_id', 'title', 'intro_html'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_moodle_page',
      description:
        'Prepara un borrador interactivo de PÁGINA (mod_page) con contenido HTML limpio para que el docente lo revise, edite y publique en Moodle (oculta al alumnado por defecto). Nunca publica sin confirmación.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID del curso en Moodle' },
          section: { type: 'number', description: 'Número de sección/tema destino (0 = General)' },
          title: { type: 'string', description: 'Título de la página' },
          intro_html: { type: 'string', description: 'Descripción breve opcional en HTML' },
          page_html: {
            type: 'string',
            description:
              'Contenido principal completo de la página en HTML semántico limpio (Bootstrap 5, listas, encabezados; sin <script>).',
          },
          visible: { type: 'boolean', description: 'Visible al alumnado (por defecto false = oculto)' },
        },
        required: ['course_id', 'title', 'page_html'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_moodle_section',
      description:
        'Prepara un borrador interactivo para CREAR una nueva sección/tema al final del curso (mode="create") o RENOMBRAR/EDITAR/MOSTRAR/OCULTAR una sección existente (mode="edit") en Moodle. Nunca modifica el curso sin confirmación.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID del curso en Moodle' },
          mode: {
            type: 'string',
            enum: ['create', 'edit'],
            description: '"create" para añadir una nueva sección al final del curso (por defecto), o "edit" para renombrar/actualizar/mostrar/ocultar una sección existente.',
          },
          section: {
            type: 'number',
            description: 'Número de sección existente a editar cuando mode="edit" (ej. 1, 2...). Ignorado si mode="create".',
          },
          title: {
            type: 'string',
            description: 'Título de la sección/tema/unidad (opcional si mode="edit" y keep_default_title=true).',
          },
          keep_default_title: {
            type: 'boolean',
            description: 'Si es true, conserva el título actual o el rango de fechas automático de Moodle (útil en formato semanal o para solo mostrar/ocultar la sección).',
          },
          summary_html: {
            type: 'string',
            description: 'Resumen o introducción opcional de la sección en HTML limpio (sin <script>).',
          },
          visible: { type: 'boolean', description: 'Visible al alumnado (por defecto false = oculto)' },
        },
        required: ['course_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_moodle_resource',
      description:
        'Prepara un borrador interactivo de ENLACE (kind="url"), FORO (kind="forum"), ETIQUETA (kind="label"), CUESTIONARIO GIFT (kind="quiz"), ARCHIVO/PLANTILLA DESCARGABLE (kind="file"), CATEGORÍA DEL LIBRO DE CALIFICACIONES (kind="grade_category") o AJUSTES DEL CURSO (kind="course_settings") en Moodle. Nunca publica sin confirmación.',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID del curso en Moodle' },
          kind: {
            type: 'string',
            enum: ['url', 'forum', 'label', 'quiz', 'file', 'grade_category', 'course_settings'],
            description: 'Tipo de recurso/acción a preparar.',
          },
          section: { type: 'number', description: 'Número de sección/tema destino (0 = General; ignorado en grade_category y course_settings)' },
          title: {
            type: 'string',
            description: 'Título del recurso, cuestionario, categoría o nombre completo del curso.',
          },
          external_url: {
            type: 'string',
            description: 'URL externa completa (https://...) — obligatoria cuando kind="url".',
          },
          forum_type: {
            type: 'string',
            enum: ['general', 'qanda', 'single', 'eachuser'],
            description: 'Tipo de foro cuando kind="forum" (por defecto "general").',
          },
          gift_text: {
            type: 'string',
            description: 'Preguntas en formato GIFT de Moodle cuando kind="quiz".',
          },
          target_quiz_cmid: {
            type: 'number',
            description:
              'Opcional (solo kind="quiz"): cmid de un cuestionario EXISTENTE al que añadir las preguntas GIFT en lugar de crear un cuestionario nuevo.',
          },
          target_quiz_id: {
            type: 'number',
            description:
              'Opcional (solo kind="quiz"): ID numérico (id de list_quizzes) de un cuestionario EXISTENTE al que añadir las preguntas GIFT en lugar de crear uno nuevo.',
          },
          file_name: {
            type: 'string',
            description: 'Nombre del archivo con extensión cuando kind="file" (ej. "plantilla_practica.py", "indice.html").',
          },
          file_content: {
            type: 'string',
            description: 'Contenido de texto completo del archivo/plantilla cuando kind="file".',
          },
          course_format: {
            type: 'string',
            enum: ['topics', 'weeks'],
            description: 'Formato del curso ("topics" o "weeks") cuando kind="course_settings".',
          },
          course_start_date_iso: {
            type: 'string',
            description: 'Fecha de inicio del curso (YYYY-MM-DDTHH:mm) cuando kind="course_settings".',
          },
          quiz_attempts: {
            type: 'number',
            description: 'Intentos permitidos en el cuestionario (0 = ilimitados, por defecto 0).',
          },
          max_grade: {
            type: 'number',
            description: 'Nota máxima del cuestionario (por defecto 10).',
          },
          grade_category: {
            type: 'string',
            description: 'Nombre o ID opcional de categoría del libro de calificaciones para ubicar el cuestionario.',
          },
          category_weight: {
            type: 'number',
            description: 'Peso porcentual (0-100) cuando kind="grade_category".',
          },
          due_date_iso: {
            type: 'string',
            description: 'Fecha de cierre opcional del cuestionario (YYYY-MM-DDTHH:mm).',
          },
          intro_html: {
            type: 'string',
            description: 'Descripción HTML opcional (para "label", es el contenido HTML principal; sin <script>).',
          },
          visible: { type: 'boolean', description: 'Visible al alumnado (por defecto false = oculto)' },
        },
        required: ['course_id', 'kind'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_course_blueprint',
      description:
        'Prepara un PLAN DE CURSO o UNIDAD MULTI-SECCIÓN interactivo (CoursePlanCard) para construir por lotes varias secciones/semanas y sus páginas, tareas, enlaces, foros o etiquetas en Moodle. Usa esta herramienta cuando el profesor pida planificar o crear varias secciones, varias semanas, un trimestre o un curso completo. Todo se propone oculto por defecto y NO se crea nada hasta que el profesor pulse "Construir en Moodle".',
      parameters: {
        type: 'object',
        properties: {
          course_id: { type: 'number', description: 'ID del curso en Moodle' },
          title: { type: 'string', description: 'Nombre del plan o unidad (ej. "2ª Evaluación: HTML5 y CSS3")' },
          course_format: {
            type: 'string',
            enum: ['topics', 'weeks'],
            description: 'Formato del curso: "topics" (temas) o "weeks" (semanal).',
          },
          course_start_iso: {
            type: 'string',
            description: 'Fecha inicio del curso YYYY-MM-DD (opcional, útil en formato weeks para calcular fechas límite automáticamente).',
          },
          sections: {
            type: 'array',
            description: 'Lista ordenada de secciones/semanas a crear o rellenar.',
            items: {
              type: 'object',
              properties: {
                mode: { type: 'string', enum: ['create', 'edit'], description: '"create" (nueva) o "edit" (sección existente)' },
                target_section: { type: 'number', description: 'Número de sección existente si mode="edit" (o número de semana 1-based)' },
                title: { type: 'string', description: 'Título de la sección/semana' },
                keep_default_title: { type: 'boolean', description: 'True para conservar el rango automático de fechas en formato weeks' },
                summary_html: { type: 'string', description: 'Resumen breve HTML opcional' },
                visible: { type: 'boolean', description: 'Visible al alumnado (por defecto false)' },
                items: {
                  type: 'array',
                  description: 'Actividades/recursos a crear dentro de esta sección.',
                  items: {
                    type: 'object',
                    properties: {
                      kind: { type: 'string', enum: ['page', 'assignment', 'url', 'forum', 'label', 'quiz', 'file'] },
                      title: { type: 'string' },
                      brief: { type: 'string', description: 'Instrucciones breves para generar el contenido HTML al construir' },
                      external_url: { type: 'string', description: 'URL externa (obligatoria si kind="url")' },
                      forum_type: { type: 'string', enum: ['general', 'qanda', 'single', 'eachuser'] },
                      due_date_iso: { type: 'string', description: 'Fecha límite opcional YYYY-MM-DDTHH:mm' },
                      max_grade: { type: 'number', description: 'Nota máxima para tareas (por defecto 10)' },
                      visible: { type: 'boolean', description: 'Visible al alumnado (por defecto false)' },
                    },
                    required: ['kind', 'title'],
                  },
                },
              },
              required: ['title', 'items'],
            },
          },
        },
        required: ['course_id', 'title', 'sections'],
      },
    },
  },
];

const PASS_RATIO = 0.5;

function toGradeRow(it: MoodleGradeItem) {
  return {
    item: it.itemname || (it.itemtype === 'course' ? 'TOTAL CURSO' : it.itemtype),
    type: it.itemmodule || it.itemtype,
    grade: it.graderaw,
    formatted: it.gradeformatted,
    max: it.grademax,
    percentage: it.percentageformatted,
  };
}

const iso = (ts?: number) => (ts ? new Date(ts * 1000).toISOString() : null);

function htmlToText(html: string | undefined, max = 1500): string {
  const text = (html || '')
    .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > max ? text.slice(0, max) + '…' : text;
}

export type ToolGroupId =
  | 'rubrics'
  | 'grading'
  | 'gradebook'
  | 'deadlines'
  | 'messaging'
  | 'quizzes'
  | 'forums'
  | 'authoring';

const CORE_TOOL_NAMES = [
  'get_courses',
  'get_course_assignments',
  'get_enrolled_users',
  'get_task_details',
];

export const NAMED_TOOL_GROUPS: Record<ToolGroupId, readonly string[]> = {
  rubrics: ['get_task_rubric', 'generate_task_rubric', 'save_task_rubric'],
  grading: [
    'get_assignment_submissions',
    'get_student_submission_content',
    'save_student_grade',
    'grade_assignment_batch',
    'calibrate_grading_model',
    'list_grading_drafts',
    'update_grading_draft',
    'publish_grading_drafts',
    'get_grading_summary',
    'check_task_similarity',
    'get_task_rubric',
  ],
  gradebook: ['get_course_gradebook', 'get_student_grades', 'get_grading_summary'],
  deadlines: [
    'get_pending_students',
    'list_upcoming_tasks',
    'list_missing_submissions',
    'get_assignment_submissions',
  ],
  messaging: ['send_instant_message', 'send_bulk_reminders', 'get_pending_students'],
  quizzes: ['list_quizzes', 'get_quiz_questions', 'get_quiz_attempts', 'get_quiz_review'],
  forums: ['list_forums', 'get_forum_discussions', 'get_discussion_posts'],
  authoring: [
    'list_course_sections',
    'draft_course_blueprint',
    'draft_moodle_section',
    'draft_moodle_assignment',
    'draft_moodle_page',
    'draft_moodle_resource',
  ],
};

export const ALL_TOOL_GROUP_IDS = Object.keys(NAMED_TOOL_GROUPS) as ToolGroupId[];

export const ENABLE_TOOL_GROUP_NAME = 'enable_tool_group';

export const ENABLE_TOOL_GROUP_TOOL: OpenAiTool = {
  type: 'function',
  function: {
    name: ENABLE_TOOL_GROUP_NAME,
    description:
      'Loads specialized Moodle tool groups on demand so you can call them in the next step (works in any language). Available groups: ' +
      'rubrics (create/read/save rubrics), grading (grade submissions, drafts, plagiarism, calibration), ' +
      'gradebook (course/student grades & stats), deadlines (upcoming/missing/pending submissions), ' +
      'messaging (instant messages & bulk reminders), quizzes (list quizzes, inspect quiz questions even with 0 attempts, review quiz attempts), ' +
      'forums (read forum discussions/posts), authoring (list sections, configure course settings, create/edit sections, pages, assignments, links, forums, labels, downloadable files, GIFT quizzes, gradebook categories, or multi-section course plans).',
    parameters: {
      type: 'object',
      properties: {
        groups: {
          type: 'array',
          items: {
            type: 'string',
            enum: ALL_TOOL_GROUP_IDS,
          },
          description: 'One or more tool group IDs to enable for this conversation.',
        },
      },
      required: ['groups'],
    },
  },
};

export class ToolRegistry {
  static getTools(): OpenAiTool[] {
    return MOODLE_TOOLS;
  }

  static isValidToolGroup(value: string): value is ToolGroupId {
    return Object.prototype.hasOwnProperty.call(NAMED_TOOL_GROUPS, value);
  }

  /**
   * Devuelve las herramientas activas para la conversación actual (100% independiente del idioma):
   * siempre las 4 herramientas base + los grupos habilitados bajo demanda + la meta-herramienta
   * `enable_tool_group` mientras quede algún grupo sin cargar.
   */
  static getToolsForGroups(activeGroups: Iterable<ToolGroupId>): OpenAiTool[] {
    const enabledSet = new Set<ToolGroupId>();
    const selectedNames = new Set<string>(CORE_TOOL_NAMES);

    for (const group of activeGroups) {
      if (this.isValidToolGroup(group)) {
        enabledSet.add(group);
        for (const toolName of NAMED_TOOL_GROUPS[group]) {
          selectedNames.add(toolName);
        }
      }
    }

    const activeTools = MOODLE_TOOLS.filter((tool) => selectedNames.has(tool.function.name));
    if (enabledSet.size < ALL_TOOL_GROUP_IDS.length) {
      return [...activeTools, ENABLE_TOOL_GROUP_TOOL];
    }
    return activeTools;
  }

  static async executeTool(
    name: string,
    argsJson: string,
    client: MoodleClient,
    context?: ToolExecutionContext
  ): Promise<ToolExecutionResult> {
    try {
      let args: Record<string, unknown> = {};
      if (argsJson && argsJson.trim()) {
        try {
          args = JSON.parse(argsJson);
        } catch {
          return {
            toolName: name,
            output: `Error: los argumentos no son un JSON válido: ${argsJson}`,
            isError: true,
          };
        }
      }

      switch (name) {
        case 'get_courses': {
          const allCourses = await client.getCourses();
          const allowed = context?.enabledCourseIds;
          const filtered =
            allowed && allowed.length > 0
              ? allCourses.filter((c) => allowed.includes(c.id))
              : allCourses;
          const simplified = filtered.map((c) => ({
            id: c.id,
            shortname: c.shortname,
            fullname: c.fullname,
            enrolledusercount: c.enrolledusercount,
            ...(context?.activeCourseId === c.id ? { active: true } : {}),
          }));
          return {
            toolName: name,
            output: JSON.stringify(simplified),
          };
        }

        case 'get_enrolled_users': {
          const courseId = resolveCourseId(args.course_id, context);
          if (!courseId) {
            return {
              toolName: name,
              output: 'Error: falta el parámetro requerido "course_id"',
              isError: true,
            };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };
          const users = await client.getEnrolledUsers(courseId);
          const simplified = users.map((u) => ({
            id: u.id,
            fullname: u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim(),
            username: u.username,
            email: u.email,
          }));
          return {
            toolName: name,
            output: JSON.stringify(simplified),
          };
        }

        case 'get_course_assignments': {
          const courseId = resolveCourseId(args.course_id, context);
          if (!courseId) {
            return {
              toolName: name,
              output: 'Error: falta el parámetro requerido "course_id"',
              isError: true,
            };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };
          const assignments = await client.getAssignments([courseId]);

          let subsMap: Record<number, MoodleSubmission[]> | null = null;
          let gradesMap: Record<number, MoodleAssignGrade[]> | null = null;
          if (assignments.length > 0) {
            const ids = assignments.map((a) => a.id);
            const [subsRes, gradesRes] = await Promise.all([
              client.getSubmissions(ids).catch(() => null),
              client.getAssignmentsGrades(ids).catch(() => null),
              RubricStore.syncWithMoodle(client).catch(() => null),
            ]);
            subsMap = subsRes;
            gradesMap = gradesRes;
          }

          const taskItems: TaskListCardItem[] = assignments.map((a) => {
            const dueDate = a.duedate ? new Date(a.duedate * 1000).toISOString() : null;
            const hasRubric = RubricStore.hasRubric(a.id);
            const lastGradedModel = RubricStore.getTaskGrading(a.id)?.model;
            if (!subsMap) {
              return {
                id: a.id,
                courseId: a.course,
                name: a.name,
                dueDate,
                hasRubric,
                ...(lastGradedModel ? { lastGradedModel } : {}),
              };
            }

            const submitted = (subsMap[a.id] || []).filter((s) => s.status === 'submitted');
            const submittedCount = submitted.length;

            if (!gradesMap) {
              return {
                id: a.id,
                courseId: a.course,
                name: a.name,
                dueDate,
                submittedCount,
                hasRubric,
                ...(lastGradedModel ? { lastGradedModel } : {}),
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
            const feasibility = assessTaskFeasibility(a, subsMap?.[a.id] || []);

            return {
              id: a.id,
              courseId: a.course,
              name: a.name,
              dueDate,
              submittedCount,
              gradedCount,
              pendingToGrade,
              hasRubric,
              ...(lastGradedModel ? { lastGradedModel } : {}),
              ...(feasibility.level !== 'supported'
                ? {
                    feasibilityLevel: feasibility.level,
                    ...(feasibility.warningMessage
                      ? { feasibilityWarning: feasibility.warningMessage }
                      : {}),
                  }
                : {}),
            };
          });

          const simplified = taskItems.map((t) => ({
            id: t.id,
            name: t.name,
            course_id: t.courseId,
            duedate: t.dueDate,
            has_rubric: Boolean(t.hasRubric),
            ...(t.lastGradedModel ? { last_graded_model: t.lastGradedModel } : {}),
            ...(t.submittedCount !== undefined ? { submitted_count: t.submittedCount } : {}),
            ...(t.gradedCount !== undefined ? { graded_count: t.gradedCount } : {}),
            ...(t.pendingToGrade !== undefined ? { pending_to_grade: t.pendingToGrade } : {}),
          }));

          return {
            toolName: name,
            output: JSON.stringify(simplified),
            ...(taskItems.length > 0
              ? {
                  taskList: {
                    courseId,
                    tasks: taskItems,
                  },
                }
              : {}),
          };
        }

        case 'get_assignment_submissions': {
          const assignmentId = Number(args.assignment_id);
          const courseId = args.course_id ? Number(args.course_id) : undefined;
          if (!assignmentId) {
            return {
              toolName: name,
              output: 'Error: falta el parámetro requerido "assignment_id"',
              isError: true,
            };
          }
          const submissionsMap = await client.getSubmissions([assignmentId]);
          const list = submissionsMap[assignmentId] || [];

          let nameMap = new Map<number, string>();
          if (courseId) {
            try {
              nameMap = await client.getUserNameMap(courseId);
            } catch {
              // si falla la resolución de nombres, continúa con IDs
            }
          }

          const simplified = list.map((s) => ({
            submission_id: s.id,
            user_id: s.userid,
            user_fullname: nameMap.get(s.userid) || undefined,
            status: s.status,
            time_modified: s.timemodified ? new Date(s.timemodified * 1000).toISOString() : null,
          }));
          return {
            toolName: name,
            output: JSON.stringify({
              assignment_id: assignmentId,
              total_submissions: simplified.length,
              submissions: simplified,
            }),
          };
        }

        case 'get_pending_students': {
          const courseId = resolveCourseId(args.course_id, context);
          const assignmentId = Number(args.assignment_id);
          if (!courseId || !assignmentId) {
            return {
              toolName: name,
              output: 'Error: se requieren "course_id" y "assignment_id"',
              isError: true,
            };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };

          const enrolledUsers = await client.getEnrolledUsers(courseId);
          const submissionsMap = await client.getSubmissions([assignmentId]);
          const submissions = submissionsMap[assignmentId] || [];

          // Alumnos que ya han entregado
          const submittedUserIds = new Set(
            submissions
              .filter((s) => s.status === 'submitted')
              .map((s) => s.userid)
          );

          // Filtrar los que faltan o están en borrador/new
          const pending = enrolledUsers
            .filter((u) => !submittedUserIds.has(u.id))
            .map((u) => {
              const sub = submissions.find((s) => s.userid === u.id);
              return {
                user_id: u.id,
                fullname: u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim(),
                status: sub ? sub.status : 'not_submitted',
              };
            });

          return {
            toolName: name,
            output: JSON.stringify({
              course_id: courseId,
              assignment_id: assignmentId,
              total_enrolled: enrolledUsers.length,
              pending_count: pending.length,
              pending_students: pending,
            }),
          };
        }

        case 'send_instant_message': {
          const userId = Number(args.user_id);
          const messageText = String(args.message || '');
          if (!userId || !messageText.trim()) {
            return {
              toolName: name,
              output: 'Error: se requieren "user_id" y "message"',
              isError: true,
            };
          }
          const result = await client.sendInstantMessage(userId, messageText);
          return {
            toolName: name,
            output: JSON.stringify({
              success: true,
              message_id: result.msgid,
            }),
          };
        }

        case 'send_bulk_reminders': {
          const messageText = String(args.message || '').trim();
          if (!messageText) {
            return {
              toolName: name,
              output: 'Error: falta el parámetro requerido "message"',
              isError: true,
            };
          }

          const courseId = resolveCourseId(args.course_id, context);
          const assignmentId = args.assignment_id ? Number(args.assignment_id) : 0;
          const explicitUserIds = Array.isArray(args.user_ids)
            ? args.user_ids.map((id) => Number(id)).filter((id) => id > 0 && !Number.isNaN(id))
            : [];
          const excludeSet = new Set(
            Array.isArray(args.exclude_user_ids)
              ? args.exclude_user_ids.map((id) => Number(id)).filter((id) => id > 0 && !Number.isNaN(id))
              : []
          );

          if (explicitUserIds.length === 0 && (!courseId || !assignmentId)) {
            return {
              toolName: name,
              output:
                'Error: debes indicar "user_ids" o bien "course_id" y "assignment_id" para obtener los alumnos pendientes.',
              isError: true,
            };
          }

          if (courseId) {
            const courseErr = checkCourseAllowed(courseId, context);
            if (courseErr) return { toolName: name, output: courseErr, isError: true };
          }

          let assignmentName =
            typeof args.title === 'string' && args.title.trim() ? args.title.trim() : undefined;
          const enrolledUsers = courseId ? await client.getEnrolledUsers(courseId) : [];
          const userMap = new Map(
            enrolledUsers.map((u) => [
              u.id,
              u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim() || `Alumno #${u.id}`,
            ])
          );

          let recipients: BulkReminderRecipient[] = [];

          if (explicitUserIds.length > 0) {
            const uniqueIds = [...new Set(explicitUserIds)].filter((id) => !excludeSet.has(id));
            recipients = uniqueIds.map((id) => ({
              userId: id,
              fullname: userMap.get(id) || `Alumno #${id}`,
            }));
          } else {
            const [submissionsMap, assignments] = await Promise.all([
              client.getSubmissions([assignmentId]),
              assignmentName ? Promise.resolve([]) : client.getAssignments([courseId]),
            ]);
            if (!assignmentName) {
              assignmentName = assignments.find((a) => a.id === assignmentId)?.name;
            }
            const submissions = submissionsMap[assignmentId] || [];
            const submittedIds = new Set(
              submissions.filter((s) => s.status === 'submitted').map((s) => s.userid)
            );
            recipients = enrolledUsers
              .filter((u) => !submittedIds.has(u.id) && !excludeSet.has(u.id))
              .map((u) => ({
                userId: u.id,
                fullname: userMap.get(u.id) || `Alumno #${u.id}`,
              }));
          }

          if (recipients.length === 0) {
            return {
              toolName: name,
              output: JSON.stringify({
                status: 'no_recipients',
                message: 'No hay destinatarios pendientes para enviar el recordatorio.',
              }),
            };
          }

          const reminder: PendingBulkReminder = {
            id: `reminder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            courseId: courseId || undefined,
            assignmentId: assignmentId || undefined,
            assignmentName,
            message: messageText,
            recipients,
            createdAt: new Date().toISOString(),
            status: 'pending',
          };

          return {
            toolName: name,
            output: JSON.stringify({
              status: 'awaiting_confirmation',
              recipients_count: recipients.length,
              assignment_name: assignmentName || null,
              recipients: recipients.map((r) => r.fullname),
              info: 'Tarjeta de confirmación generada en el chat. NO se ha enviado ningún mensaje aún; el docente revisará destinatarios y texto antes de confirmar.',
            }),
            pendingBulkReminder: reminder,
          };
        }

        case 'get_student_submission_content': {
          const assignmentId = Number(args.assignment_id);
          const userId = Number(args.user_id);
          const courseId = args.course_id ? Number(args.course_id) : undefined;

          if (!assignmentId || !userId) {
            return {
              toolName: name,
              output: 'Error: se requieren "assignment_id" y "user_id"',
              isError: true,
            };
          }

          let studentName = `Alumno ID ${userId}`;
          if (courseId) {
            try {
              const nameMap = await client.getUserNameMap(courseId);
              studentName = nameMap.get(userId) || studentName;
            } catch {
              // fallback
            }
          }

          const analysis = await client.getSubmissionAnalysis(assignmentId, userId);
          const images: Array<{ filename: string; dataUrl: string }> = [];

          const filesPayload = analysis.files.map((f) => {
            if (f.analysis && !f.analysis.isScratch) {
              const { imageDataUrl, spreadsheetAnalysis, codeAnalysis, ...rest } = f.analysis;
              if (imageDataUrl) {
                images.push({ filename: f.filename, dataUrl: imageDataUrl });
              }
              return {
                filename: f.filename,
                filesize: f.filesize,
                analysis: {
                  ...rest,
                  has_image_attached: Boolean(imageDataUrl),
                  code_diagnostics: codeAnalysis?.summaryText,
                  spreadsheet_metrics: spreadsheetAnalysis?.metrics,
                },
              };
            }
            return {
              filename: f.filename,
              filesize: f.filesize,
              analysis: f.analysis,
            };
          });

          return {
            toolName: name,
            output: JSON.stringify({
              assignment_id: assignmentId,
              user_id: userId,
              student_name: studentName,
              status: analysis.status,
              time_modified: analysis.timeModified,
              online_text: analysis.onlineText || null,
              files: filesPayload,
            }),
            images: images.length > 0 ? images : undefined,
          };
        }

        case 'save_student_grade': {
          const assignmentId = Number(args.assignment_id);
          const userId = Number(args.user_id);
          const grade = Number(args.grade);
          const feedback = String(args.feedback || '');
          const studentName =
            typeof args.student_name === 'string' && args.student_name.trim()
              ? args.student_name.trim()
              : GradingDraftStore.getDraft(assignmentId, userId)?.studentName || `Alumno ID ${userId}`;

          if (!assignmentId || !userId || isNaN(grade)) {
            return {
              toolName: name,
              output: 'Error: se requieren "assignment_id", "user_id" y "grade"',
              isError: true,
            };
          }

          const publishMode: GradePublishMode = context?.gradePublishMode ?? 'direct';

          if (publishMode === 'draft_only') {
            const draft = GradingDraftStore.saveDraft({
              assignmentId,
              userId,
              studentName,
              grade,
              maxGrade: 10,
              feedback,
              status: 'draft',
            });
            return {
              toolName: name,
              output: JSON.stringify({
                blocked_by_policy: true,
                mode: 'draft_only',
                saved_as_draft: true,
                draft,
                message:
                  'Modo "Solo borradores" activo: la calificación NO se ha subido a Moodle; se ha guardado como borrador local para revisión.',
              }),
            };
          }

          if (publishMode === 'confirm') {
            GradingDraftStore.saveDraft({
              assignmentId,
              userId,
              studentName,
              grade,
              maxGrade: 10,
              feedback,
              status: 'draft',
            });
            const approval: PendingGradeApproval = {
              id: `approval-${assignmentId}-${Date.now()}`,
              assignmentId,
              items: [
                {
                  assignmentId,
                  userId,
                  studentName,
                  grade,
                  maxGrade: 10,
                  feedback,
                },
              ],
              status: 'pending',
            };
            return {
              toolName: name,
              output: JSON.stringify({
                requires_user_confirmation: true,
                mode: 'confirm',
                items_count: 1,
                message:
                  'Modo "Revisión obligatoria" activo: se ha mostrado una tarjeta de verificación al profesor en el chat. La nota NO se subirá a Moodle hasta que el profesor pulse "Publicar en Moodle".',
              }),
              pendingApproval: approval,
            };
          }

          await client.saveGrade({
            assignmentId,
            userId,
            grade,
            feedbackText: feedback,
          });

          return {
            toolName: name,
            output: JSON.stringify({
              success: true,
              assignment_id: assignmentId,
              user_id: userId,
              grade,
              message: `Calificación de ${grade} y feedback publicados en Moodle exitosamente.`,
            }),
          };
        }

        case 'get_course_gradebook': {
          const courseId = Number(args.course_id);
          if (!courseId) {
            return { toolName: name, output: 'Error: falta el parámetro requerido "course_id"', isError: true };
          }
          const [usergrades, nameMap] = await Promise.all([
            client.getGradeItems(courseId),
            client.getUserNameMap(courseId).catch(() => new Map<number, string>()),
          ]);

          const stats = new Map<string, { item: string; max: number; values: number[] }>();
          const students = usergrades.map((ug) => {
            for (const it of ug.gradeitems) {
              if (it.graderaw === null || it.graderaw === undefined) continue;
              const key = String(it.id);
              const entry = stats.get(key) || { item: toGradeRow(it).item, max: it.grademax, values: [] };
              entry.values.push(it.graderaw);
              stats.set(key, entry);
            }
            return {
              user_id: ug.userid,
              fullname: ug.userfullname || nameMap.get(ug.userid),
              grades: ug.gradeitems.map(toGradeRow),
            };
          });

          const statistics = [...stats.values()].map((e) => {
            const passed = e.values.filter((v) => e.max > 0 && v / e.max >= PASS_RATIO).length;
            const avg = e.values.reduce((a, b) => a + b, 0) / e.values.length;
            return {
              item: e.item,
              graded: e.values.length,
              average: Math.round(avg * 100) / 100,
              max: e.max,
              passed,
              failed: e.values.length - passed,
            };
          });

          return {
            toolName: name,
            output: JSON.stringify({ course_id: courseId, total_students: students.length, statistics, students }),
          };
        }

        case 'get_student_grades': {
          const courseId = Number(args.course_id);
          const userId = Number(args.user_id);
          if (!courseId || !userId) {
            return { toolName: name, output: 'Error: se requieren "course_id" y "user_id"', isError: true };
          }
          const usergrades = await client.getGradeItems(courseId, userId);
          const ug = usergrades.find((u) => u.userid === userId) || usergrades[0];
          if (!ug) {
            return { toolName: name, output: 'Error: no se encontraron calificaciones para ese alumno', isError: true };
          }
          return {
            toolName: name,
            output: JSON.stringify({
              course_id: courseId,
              user_id: userId,
              fullname: ug.userfullname,
              grades: ug.gradeitems.map(toGradeRow),
            }),
          };
        }

        case 'get_grading_summary': {
          const courseId = Number(args.course_id);
          const assignmentId = Number(args.assignment_id);
          if (!courseId || !assignmentId) {
            return { toolName: name, output: 'Error: se requieren "course_id" y "assignment_id"', isError: true };
          }
          const [users, submissionsMap, grades] = await Promise.all([
            client.getEnrolledUsers(courseId),
            client.getSubmissions([assignmentId]),
            client.getAssignmentGrades(assignmentId),
          ]);
          const submissions = submissionsMap[assignmentId] || [];
          const submitted = new Set(submissions.filter((s) => s.status === 'submitted').map((s) => s.userid));
          const graded = new Set(grades.filter((g) => Number(g.grade) >= 0).map((g) => g.userid));
          const label = (u: (typeof users)[number]) => ({
            user_id: u.id,
            fullname: u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim(),
          });

          const toGrade = users.filter((u) => submitted.has(u.id) && !graded.has(u.id)).map(label);
          const notSubmitted = users.filter((u) => !submitted.has(u.id) && !graded.has(u.id)).map(label);

          return {
            toolName: name,
            output: JSON.stringify({
              course_id: courseId,
              assignment_id: assignmentId,
              total_enrolled: users.length,
              submitted_count: submitted.size,
              graded_count: graded.size,
              pending_to_grade_count: toGrade.length,
              not_submitted_count: notSubmitted.length,
              pending_to_grade: toGrade,
              not_submitted: notSubmitted,
            }),
          };
        }

        case 'list_upcoming_tasks': {
          const days = args.days ? Number(args.days) : 14;
          if (!(days > 0)) {
            return { toolName: name, output: 'Error: "days" debe ser un número positivo', isError: true };
          }
          let courseIds: number[];
          const courseNames = new Map<number, string>();
          if (args.course_id) {
            courseIds = [Number(args.course_id)];
          } else {
            const courses = await client.getCourses();
            courseIds = courses.map((c) => c.id);
            courses.forEach((c) => courseNames.set(c.id, c.shortname));
          }
          if (courseIds.length === 0) {
            return { toolName: name, output: JSON.stringify({ days, total: 0, tasks: [] }) };
          }
          const nowSec = Date.now() / 1000;
          const limit = nowSec + days * 86400;
          const assignments = await client.getAssignments(courseIds);
          const tasks = assignments
            .filter((a) => a.duedate > nowSec && a.duedate <= limit)
            .sort((a, b) => a.duedate - b.duedate)
            .map((a) => ({
              id: a.id,
              name: a.name,
              course_id: a.course,
              course: courseNames.get(a.course),
              duedate: iso(a.duedate),
            }));
          return { toolName: name, output: JSON.stringify({ days, total: tasks.length, tasks }) };
        }

        case 'get_task_details': {
          const courseId = Number(args.course_id);
          const assignmentId = Number(args.assignment_id);
          if (!courseId || !assignmentId) {
            return { toolName: name, output: 'Error: se requieren "course_id" y "assignment_id"', isError: true };
          }
          const assignments = await client.getAssignments([courseId]);
          const a = assignments.find((x) => x.id === assignmentId);
          if (!a) {
            return { toolName: name, output: `Error: la tarea ${assignmentId} no existe en el curso ${courseId}`, isError: true };
          }
          const feasibility = assessTaskFeasibility(a);
          return {
            toolName: name,
            output: JSON.stringify({
              id: a.id,
              cmid: a.cmid,
              course_id: a.course,
              name: a.name,
              description: htmlToText(a.intro),
              allow_submissions_from: iso(a.allowsubmissionsfromdate),
              duedate: iso(a.duedate),
              cutoffdate: iso(a.cutoffdate),
              grading_duedate: iso(a.gradingduedate),
              max_grade: a.grade,
              grading_feasibility: {
                level: feasibility.level,
                ...(feasibility.warningMessage ? { warning: feasibility.warningMessage } : {}),
                issues: feasibility.issues.map((i) => ({
                  code: i.code,
                  severity: i.severity,
                  message: i.message,
                  ...(i.formats ? { formats: i.formats } : {}),
                })),
              },
            }),
          };
        }

        case 'list_missing_submissions': {
          const courseId = Number(args.course_id);
          if (!courseId) {
            return { toolName: name, output: 'Error: falta el parámetro requerido "course_id"', isError: true };
          }
          const includeOpen = args.include_open === true;
          const nowSec = Date.now() / 1000;
          const assignments = (await client.getAssignments([courseId])).filter(
            (a) => includeOpen || (a.duedate > 0 && a.duedate < nowSec)
          );
          if (assignments.length === 0) {
            return { toolName: name, output: JSON.stringify({ course_id: courseId, by_assignment: [], by_student: [] }) };
          }
          const [users, submissionsMap] = await Promise.all([
            client.getEnrolledUsers(courseId),
            client.getSubmissions(assignments.map((a) => a.id)),
          ]);
          const fullName = (u: (typeof users)[number]) =>
            u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim();

          const perStudent = new Map<number, { user_id: number; fullname: string; missing: string[] }>();
          const byAssignment = assignments.map((a) => {
            const done = new Set(
              (submissionsMap[a.id] || []).filter((s) => s.status === 'submitted').map((s) => s.userid)
            );
            const missing = users.filter((u) => !done.has(u.id));
            for (const u of missing) {
              const e = perStudent.get(u.id) || { user_id: u.id, fullname: fullName(u), missing: [] };
              e.missing.push(a.name);
              perStudent.set(u.id, e);
            }
            return {
              assignment_id: a.id,
              name: a.name,
              duedate: iso(a.duedate),
              missing_count: missing.length,
              missing: missing.map((u) => ({ user_id: u.id, fullname: fullName(u) })),
            };
          });
          const byStudent = [...perStudent.values()]
            .map((e) => ({ ...e, missing_count: e.missing.length }))
            .sort((x, y) => y.missing_count - x.missing_count);

          return {
            toolName: name,
            output: JSON.stringify({ course_id: courseId, by_assignment: byAssignment, by_student: byStudent }),
          };
        }

        case 'list_quizzes': {
          const courseId = resolveCourseId(args.course_id, context);
          if (!courseId) {
            return { toolName: name, output: 'Error: falta el parámetro requerido "course_id"', isError: true };
          }
          const quizzes = await client.getQuizzes([courseId]);
          return {
            toolName: name,
            output: JSON.stringify(
              quizzes.map((q) => ({
                id: q.id,
                cmid: q.coursemodule,
                name: q.name,
                opens: iso(q.timeopen),
                closes: iso(q.timeclose),
                time_limit_minutes: q.timelimit ? Math.round(q.timelimit / 60) : null,
                max_grade: q.grade,
                sumgrades: q.sumgrades ?? 0,
                has_questions_hint: (q.sumgrades ?? 0) > 0,
                attempts_allowed: q.attempts || 'ilimitados',
              }))
            ),
          };
        }

        case 'get_quiz_questions': {
          const courseId = resolveCourseId(args.course_id, context);
          const quizId = args.quiz_id ? Number(args.quiz_id) : 0;
          let cmid = args.cmid ? Number(args.cmid) : 0;
          if (!courseId || (!quizId && !cmid)) {
            return {
              toolName: name,
              output: 'Error: se requieren "course_id" y "quiz_id" (o "cmid").',
              isError: true,
            };
          }
          const quizzes = await client.getQuizzes([courseId]);
          const quiz = quizzes.find((q) => (quizId && q.id === quizId) || (cmid && q.coursemodule === cmid));
          if (!cmid && quiz) {
            cmid = quiz.coursemodule;
          }
          if (!cmid) {
            return {
              toolName: name,
              output: `Error: el cuestionario ${quizId} no existe en el curso ${courseId}.`,
              isError: true,
            };
          }

          const profile = context?.moodleProfile;
          const hasWebAuth = Boolean(
            (profile?.credentials?.username && profile?.credentials?.password) ||
              profile?.credentials?.cookie
          );
          if (!profile || !hasWebAuth) {
            const sumgrades = quiz?.sumgrades ?? 0;
            return {
              toolName: name,
              output: JSON.stringify({
                quiz_id: quiz?.id ?? quizId,
                cmid,
                quiz_name: quiz?.name ?? null,
                sumgrades,
                has_questions_hint: sumgrades > 0,
                warning:
                  'Para inspeccionar el listado exacto de preguntas sin intentos, configura usuario y contraseña web en Ajustes → Moodle.',
              }),
            };
          }

          try {
            const inspection = await inspectMoodleQuizQuestions(profile, cmid);
            return {
              toolName: name,
              output: JSON.stringify({
                quiz_id: quiz?.id ?? quizId,
                cmid,
                quiz_name: quiz?.name ?? null,
                question_count: inspection.questionCount,
                is_empty: inspection.isEmpty,
                total_marks: inspection.totalMarks ?? (quiz?.sumgrades !== undefined ? String(quiz.sumgrades) : null),
                questions: inspection.questions,
                edit_url: inspection.editUrl,
              }),
            };
          } catch (err) {
            const sumgrades = quiz?.sumgrades ?? 0;
            return {
              toolName: name,
              output: JSON.stringify({
                quiz_id: quiz?.id ?? quizId,
                cmid,
                quiz_name: quiz?.name ?? null,
                sumgrades,
                has_questions_hint: sumgrades > 0,
                warning: `No se pudo leer /mod/quiz/edit.php (${err instanceof Error ? err.message : String(err)}).`,
              }),
            };
          }
        }

        case 'get_quiz_attempts': {
          const courseId = Number(args.course_id);
          const quizId = Number(args.quiz_id);
          const onlyUser = args.user_id ? Number(args.user_id) : undefined;
          if (!courseId || !quizId) {
            return { toolName: name, output: 'Error: se requieren "course_id" y "quiz_id"', isError: true };
          }
          const [quizzes, users] = await Promise.all([client.getQuizzes([courseId]), client.getEnrolledUsers(courseId)]);
          const quiz = quizzes.find((q) => q.id === quizId);
          if (!quiz) {
            return { toolName: name, output: `Error: el cuestionario ${quizId} no existe en el curso ${courseId}`, isError: true };
          }
          const scale = (sum: number | null) =>
            sum === null || sum === undefined || !quiz.sumgrades || quiz.grade === undefined
              ? null
              : Math.round((sum / quiz.sumgrades) * quiz.grade * 100) / 100;

          const targets = onlyUser ? users.filter((u) => u.id === onlyUser) : users;
          const fullName = (u: (typeof users)[number]) =>
            u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim();

          // Consultas por alumno en bloques para no saturar el servidor
          const results: Array<{ user: (typeof users)[number]; attempts: Awaited<ReturnType<typeof client.getQuizAttempts>> }> = [];
          for (let i = 0; i < targets.length; i += 5) {
            const chunk = targets.slice(i, i + 5);
            const done = await Promise.all(
              chunk.map(async (u) => ({ user: u, attempts: await client.getQuizAttempts(quizId, u.id) }))
            );
            results.push(...done);
          }

          const students = results
            .filter((r) => r.attempts.length > 0)
            .map((r) => {
              const sorted = [...r.attempts].sort((a, b) => a.attempt - b.attempt);
              const last = sorted[sorted.length - 1];
              const scores = sorted
                .filter((a) => a.state === 'finished')
                .map((a) => scale(a.sumgrades))
                .filter((x): x is number => x !== null);
              return {
                user_id: r.user.id,
                fullname: fullName(r.user),
                attempts_count: sorted.length,
                last_attempt_id: last.id,
                last_state: last.state,
                last_score: last.state === 'finished' ? scale(last.sumgrades) : null,
                best_score: scores.length ? Math.max(...scores) : null,
              };
            });
          const noAttempts = results.filter((r) => r.attempts.length === 0).map((r) => ({ user_id: r.user.id, fullname: fullName(r.user) }));

          return {
            toolName: name,
            output: JSON.stringify({
              quiz_id: quizId,
              quiz_name: quiz.name,
              max_grade: quiz.grade,
              students_with_attempts: students.length,
              students_without_attempts: noAttempts.length,
              students,
              no_attempts: noAttempts,
            }),
          };
        }

        case 'get_quiz_review': {
          const attemptId = Number(args.attempt_id);
          if (!attemptId) {
            return { toolName: name, output: 'Error: falta el parámetro requerido "attempt_id"', isError: true };
          }
          const review = await client.getQuizAttemptReview(attemptId);
          return {
            toolName: name,
            output: JSON.stringify({
              attempt_id: attemptId,
              user_id: review.attempt?.userid,
              state: review.attempt?.state,
              grade: review.grade === false ? null : review.grade,
              questions: (review.questions || []).map((q) => ({
                number: q.slot,
                type: q.type,
                state: q.state || q.status,
                mark: q.mark ?? null,
                max_mark: q.maxmark,
                text: htmlToText(q.html, 300),
              })),
            }),
          };
        }

        case 'list_forums': {
          const courseId = Number(args.course_id);
          if (!courseId) {
            return { toolName: name, output: 'Error: falta el parámetro requerido "course_id"', isError: true };
          }
          const forums = await client.getForums([courseId]);
          return {
            toolName: name,
            output: JSON.stringify(
              forums.map((f) => ({
                id: f.id,
                name: f.name,
                type: f.type,
                discussions: f.numdiscussions,
                description: htmlToText(f.intro, 200),
              }))
            ),
          };
        }

        case 'get_forum_discussions': {
          const forumId = Number(args.forum_id);
          const limit = args.limit ? Number(args.limit) : 20;
          if (!forumId) {
            return { toolName: name, output: 'Error: falta el parámetro requerido "forum_id"', isError: true };
          }
          if (!(limit > 0)) {
            return { toolName: name, output: 'Error: "limit" debe ser un número positivo', isError: true };
          }
          const discussions = await client.getForumDiscussions(forumId, limit);
          return {
            toolName: name,
            output: JSON.stringify(
              discussions.slice(0, limit).map((d) => ({
                discussion_id: d.discussion,
                subject: d.subject || d.name,
                author: d.userfullname,
                created: iso(d.created),
                last_modified: iso(d.modified),
                replies: d.numreplies ?? 0,
                preview: htmlToText(d.message, 200),
              }))
            ),
          };
        }

        case 'get_discussion_posts': {
          const discussionId = Number(args.discussion_id);
          if (!discussionId) {
            return { toolName: name, output: 'Error: falta el parámetro requerido "discussion_id"', isError: true };
          }
          const posts = await client.getDiscussionPosts(discussionId);
          return {
            toolName: name,
            output: JSON.stringify(
              posts.map((p) => ({
                post_id: p.id,
                reply_to: p.parentid || null,
                author: p.author?.fullname,
                created: iso(p.timecreated),
                subject: p.subject,
                text: htmlToText(p.message, 1000),
              }))
            ),
          };
        }

        case 'check_task_similarity': {
          const courseId = resolveCourseId(args.course_id, context);
          const assignmentId = Number(args.assignment_id);
          const threshold = args.threshold !== undefined ? Number(args.threshold) : 0.8;
          if (!courseId || !assignmentId) {
            return { toolName: name, output: 'Error: se requieren "course_id" y "assignment_id"', isError: true };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };
          if (Number.isNaN(threshold) || threshold <= 0 || threshold > 1) {
            return { toolName: name, output: 'Error: "threshold" debe estar entre 0 y 1', isError: true };
          }

          context?.onProgress?.(tr('progress.downloadingSimilarity'));
          const [submissionsMap, nameMap] = await Promise.all([
            client.getSubmissions([assignmentId]),
            client.getUserNameMap(courseId).catch(() => new Map<number, string>()),
          ]);

          const submitted = (submissionsMap[assignmentId] || []).filter((s) => s.status === 'submitted');
          const simItems: SimilaritySubmission[] = [];

          for (let i = 0; i < submitted.length; i += 4) {
            const chunk = submitted.slice(i, i + 4);
            const analyzed = await Promise.all(
              chunk.map(async (s) => {
                try {
                  const detail = await client.getSubmissionAnalysis(assignmentId, s.userid);
                  const studentName = nameMap.get(s.userid) || `Alumno ${s.userid}`;
                  const scratchFile = detail.files.find((f) => f.analysis?.isScratch);
                  const textParts: string[] = [];
                  if (detail.onlineText) textParts.push(detail.onlineText);
                  let primaryFilename: string | undefined;
                  for (const f of detail.files) {
                    if (!primaryFilename) primaryFilename = f.filename;
                    if (f.analysis && !f.analysis.isScratch) {
                      textParts.push(f.analysis.content);
                    }
                  }
                  return {
                    studentId: s.userid,
                    studentName,
                    filename: primaryFilename,
                    text: textParts.join('\n').trim(),
                    scratchAnalysis: scratchFile?.analysis?.isScratch ? scratchFile.analysis : undefined,
                  } as SimilaritySubmission;
                } catch {
                  return null;
                }
              })
            );
            for (const item of analyzed) {
              if (item && (item.text || item.scratchAnalysis)) {
                simItems.push(item);
              }
            }
          }

          const report = analyzeCohortSimilarity(simItems, threshold);
          return {
            toolName: name,
            output: JSON.stringify({
              course_id: courseId,
              assignment_id: assignmentId,
              ...report,
            }),
          };
        }

        case 'grade_assignment_batch': {
          const courseId = resolveCourseId(args.course_id, context);
          const assignmentId = Number(args.assignment_id);
          if (!courseId || !assignmentId) {
            return { toolName: name, output: 'Error: se requieren "course_id" y "assignment_id"', isError: true };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };
          if (!context?.aiClient) {
            return {
              toolName: name,
              output: 'Error: no hay cliente de IA disponible en el contexto para ejecutar la corrección por lotes.',
              isError: true,
            };
          }

          const studentIds = Array.isArray(args.student_ids)
            ? args.student_ids.map(Number).filter((n) => !Number.isNaN(n) && n > 0)
            : undefined;
          const limit = args.limit !== undefined ? Number(args.limit) : undefined;
          const explicitRubric = typeof args.rubric === 'string' && args.rubric.trim() ? args.rubric.trim() : undefined;
          const includeAlreadyGraded = args.include_already_graded === true;

          let effectiveRubric = explicitRubric;
          let rubricSource: 'custom' | 'stored' | 'none' = explicitRubric ? 'custom' : 'none';
          if (!effectiveRubric) {
            await RubricStore.syncWithMoodle(client).catch(() => null);
            const stored = RubricStore.getRubric(assignmentId);
            if (stored) {
              effectiveRubric = RubricStore.formatRubricForPrompt(stored);
              rubricSource = 'stored';
            }
          }

          const result = await runBatchGrading(client, context.aiClient, {
            courseId,
            assignmentId,
            rubric: effectiveRubric,
            studentIds,
            limit,
            includeAlreadyGraded,
            includeRubricBreakdownInFeedback: context?.includeRubricBreakdownInFeedback ?? true,
            doubleCheckGradingMode: context?.doubleCheckGradingMode ?? 'off',
            onProgress: context.onProgress,
            onStudentProgress: context.onStudentProgress,
            signal: context.signal,
          });

          const publishMode: GradePublishMode = context?.gradePublishMode ?? 'confirm';
          const pendingApproval: PendingGradeApproval | undefined =
            publishMode !== 'draft_only' && result.drafts.length > 0
              ? {
                  id: `approval-${result.assignmentId}-${Date.now()}`,
                  assignmentId: result.assignmentId,
                  ...(result.cmid ? { cmid: result.cmid } : {}),
                  assignmentName: result.assignmentName,
                  model: result.model,
                  ...(result.gradingWarning ? { gradingWarning: result.gradingWarning } : {}),
                  items: result.drafts.map((d) => ({
                    assignmentId: d.assignmentId,
                    userId: d.userId,
                    studentName: d.studentName,
                    grade: d.grade,
                    maxGrade: d.maxGrade,
                    feedback: d.feedback,
                    ...(d.summary ? { summary: d.summary } : {}),
                    confidence: d.confidence,
                    model: d.model,
                    ...(d.needsManualReview ? { needsManualReview: true } : {}),
                    ...(d.rubricFillings ? { rubricFillings: d.rubricFillings } : {}),
                    ...(d.criteriaBreakdown ? { criteriaBreakdown: d.criteriaBreakdown } : {}),
                    ...(d.validationWarnings?.length ? { validationWarnings: d.validationWarnings } : {}),
                  })),
                  status: 'pending',
                }
              : undefined;

          return {
            toolName: name,
            output: JSON.stringify({
              assignment_id: result.assignmentId,
              assignment_name: result.assignmentName,
              max_grade: result.maxGrade,
              model: result.model,
              rubric_used: rubricSource,
              evaluated_count: result.evaluatedCount,
              skipped_count: result.skippedCount,
              error_count: result.errorCount,
              ...(result.gradingWarning ? { grading_warning: result.gradingWarning } : {}),
              ...(result.feasibility
                ? {
                    feasibility: {
                      level: result.feasibility.level,
                      stats: result.feasibility.stats,
                      ...(result.feasibility.warningMessage
                        ? { warning: result.feasibility.warningMessage }
                        : {}),
                    },
                  }
                : {}),
              review_card_shown: Boolean(pendingApproval),
              drafts: result.drafts.map((d) => ({
                user_id: d.userId,
                student_name: d.studentName,
                grade: d.grade,
                max_grade: d.maxGrade,
                confidence: d.confidence,
                summary: d.summary,
                feedback_preview: d.feedback.slice(0, 180),
                status: d.status,
              })),
              errors: result.errors,
            }),
            ...(pendingApproval ? { pendingApproval } : {}),
          };
        }

        case 'calibrate_grading_model': {
          const courseId = resolveCourseId(args.course_id, context);
          const assignmentId = Number(args.assignment_id);
          if (!courseId || !assignmentId) {
            return { toolName: name, output: 'Error: se requieren "course_id" y "assignment_id"', isError: true };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };
          if (!context?.aiClient) {
            return {
              toolName: name,
              output: 'Error: no hay cliente de IA disponible en el contexto para calibrar el modelo.',
              isError: true,
            };
          }

          const sampleSize = args.sample_size !== undefined ? Number(args.sample_size) : 3;
          const explicitRubric = typeof args.rubric === 'string' && args.rubric.trim() ? args.rubric.trim() : undefined;
          let effectiveRubric = explicitRubric;
          if (!effectiveRubric) {
            await RubricStore.syncWithMoodle(client).catch(() => null);
            const stored = RubricStore.getRubric(assignmentId);
            if (stored) {
              effectiveRubric = RubricStore.formatRubricForPrompt(stored);
            }
          }

          const cal = await runModelCalibration(client, context.aiClient, {
            courseId,
            assignmentId,
            rubric: effectiveRubric,
            sampleSize,
            onProgress: context.onProgress,
          });

          return {
            toolName: name,
            output: JSON.stringify({
              assignment_id: cal.assignmentId,
              assignment_name: cal.assignmentName,
              max_grade: cal.maxGrade,
              model: cal.model,
              sample_count: cal.sampleCount,
              total_graded_available: cal.totalGradedAvailable,
              mean_absolute_error: cal.meanAbsoluteError,
              mean_bias: cal.meanBias,
              agreement_within_1pt_pct: cal.agreementWithinOnePointPct,
              verdict: cal.verdict,
              samples: cal.samples.map((s) => ({
                student_name: s.studentName,
                teacher_grade: s.teacherGrade,
                ai_grade: s.aiGrade,
                delta: s.delta,
                confidence: s.confidence,
                summary: s.summary,
              })),
              errors: cal.errors,
            }),
          };
        }

        case 'get_task_rubric': {
          const assignmentId = Number(args.assignment_id);
          if (!assignmentId) {
            return { toolName: name, output: 'Error: falta el parámetro requerido "assignment_id"', isError: true };
          }
          const sync = await RubricStore.syncWithMoodle(client).catch(() => null);
          const rubric = RubricStore.getRubric(assignmentId);
          if (!rubric) {
            return {
              toolName: name,
              output: JSON.stringify({
                found: false,
                assignment_id: assignmentId,
                synced_with_moodle: Boolean(sync?.synced),
                message: 'No hay ninguna rúbrica guardada para esta tarea. Puedes generarla automáticamente con "generate_task_rubric".',
              }),
            };
          }
          const rubricAttachment: RubricAttachment = {
            courseId: context?.activeCourseId ?? undefined,
            assignmentId: rubric.task_id,
            taskTitle: rubric.task_title,
            criteria: rubric.schema.criteria,
            status: rubric.status,
            syncedToMoodle: Boolean(sync?.synced),
          };
          return {
            toolName: name,
            output: JSON.stringify({
              found: true,
              assignment_id: rubric.task_id,
              task_title: rubric.task_title,
              status: rubric.status,
              analisis_previo: rubric.schema.analisis_previo,
              criteria: rubric.schema.criteria,
              synced_with_moodle: Boolean(sync?.synced),
              rubric_card_shown: true,
            }),
            rubric: rubricAttachment,
          };
        }

        case 'generate_task_rubric': {
          const courseId = resolveCourseId(args.course_id, context);
          const assignmentId = Number(args.assignment_id);
          if (!courseId || !assignmentId) {
            return { toolName: name, output: 'Error: se requieren "course_id" y "assignment_id"', isError: true };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };
          if (!context?.aiClient) {
            return {
              toolName: name,
              output: 'Error: no hay cliente de IA disponible en el contexto para generar la rúbrica.',
              isError: true,
            };
          }
          const customInstructions =
            typeof args.custom_instructions === 'string' ? args.custom_instructions : undefined;
          const { rubric, sync } = await RubricStore.generateRubricFromAssignment(
            client,
            context.aiClient,
            {
              courseId,
              assignmentId,
              customInstructions,
              onProgress: context.onProgress,
            }
          );
          const rubricAttachment: RubricAttachment = {
            courseId,
            assignmentId: rubric.task_id,
            taskTitle: rubric.task_title,
            criteria: rubric.schema.criteria,
            status: rubric.status,
            syncedToMoodle: sync.uploaded > 0,
          };
          return {
            toolName: name,
            output: JSON.stringify({
              generated: true,
              assignment_id: rubric.task_id,
              task_title: rubric.task_title,
              analisis_previo: rubric.schema.analisis_previo,
              criteria: rubric.schema.criteria,
              synced_to_moodle: sync.uploaded > 0,
              sync_error: sync.error,
              rubric_card_shown: true,
            }),
            rubric: rubricAttachment,
          };
        }

        case 'save_task_rubric': {
          const assignmentId = Number(args.assignment_id);
          const criteria = normalizeCriteria(args.criteria);
          if (!assignmentId || criteria.length === 0) {
            return {
              toolName: name,
              output: 'Error: se requieren "assignment_id" y una lista válida de "criteria"',
              isError: true,
            };
          }
          const existing = RubricStore.getRubric(assignmentId);
          const taskTitle =
            typeof args.task_title === 'string' && args.task_title.trim()
              ? args.task_title.trim()
              : existing?.task_title || `Tarea ${assignmentId}`;
          const saved = RubricStore.saveRubric({
            taskId: assignmentId,
            taskTitle,
            schema: {
              ...(existing?.schema.analisis_previo
                ? { analisis_previo: existing.schema.analisis_previo }
                : {}),
              criteria,
            },
            status: 'approved',
          });
          const sync = await RubricStore.syncWithMoodle(client, { forceUpload: true }).catch(
            (err) => ({
              synced: false,
              downloaded: 0,
              uploaded: 0,
              totalLocal: 0,
              remoteEventFound: false,
              error: err instanceof Error ? err.message : String(err),
            })
          );
          const rubricAttachment: RubricAttachment = {
            courseId: context?.activeCourseId ?? undefined,
            assignmentId: saved.task_id,
            taskTitle: saved.task_title,
            criteria: saved.schema.criteria,
            status: saved.status,
            syncedToMoodle: sync.uploaded > 0,
          };
          return {
            toolName: name,
            output: JSON.stringify({
              saved: true,
              assignment_id: saved.task_id,
              task_title: saved.task_title,
              criteria: saved.schema.criteria,
              synced_to_moodle: sync.uploaded > 0,
              sync_error: sync.error,
              rubric_card_shown: true,
            }),
            rubric: rubricAttachment,
          };
        }

        case 'list_grading_drafts': {
          const assignmentId = args.assignment_id ? Number(args.assignment_id) : undefined;
          if (assignmentId) {
            const drafts = GradingDraftStore.getDrafts(assignmentId);
            return {
              toolName: name,
              output: JSON.stringify({
                assignment_id: assignmentId,
                total: drafts.length,
                drafts,
              }),
            };
          }
          const summary = GradingDraftStore.listDraftAssignments();
          return {
            toolName: name,
            output: JSON.stringify({
              assignments_with_drafts: summary,
            }),
          };
        }

        case 'update_grading_draft': {
          const assignmentId = Number(args.assignment_id);
          const userId = Number(args.user_id);
          if (!assignmentId || !userId) {
            return { toolName: name, output: 'Error: se requieren "assignment_id" y "user_id"', isError: true };
          }
          const patch: { grade?: number; feedback?: string; status?: 'draft' } = {};
          if (args.grade !== undefined) {
            const g = Number(args.grade);
            if (Number.isNaN(g) || g < 0) {
              return { toolName: name, output: 'Error: "grade" debe ser un número válido >= 0', isError: true };
            }
            patch.grade = g;
          }
          if (typeof args.feedback === 'string') {
            patch.feedback = args.feedback;
          }
          patch.status = 'draft';

          const updated = GradingDraftStore.updateDraft(assignmentId, userId, patch);
          if (!updated) {
            return {
              toolName: name,
              output: `Error: no existe un borrador para el alumno ${userId} en la tarea ${assignmentId}`,
              isError: true,
            };
          }
          return {
            toolName: name,
            output: JSON.stringify({ success: true, draft: updated }),
          };
        }

        case 'publish_grading_drafts': {
          const assignmentId = Number(args.assignment_id);
          if (!assignmentId) {
            return { toolName: name, output: 'Error: falta el parámetro requerido "assignment_id"', isError: true };
          }
          const onlyUserIds = Array.isArray(args.user_ids)
            ? new Set(args.user_ids.map(Number).filter((n) => !Number.isNaN(n)))
            : null;

          const allDrafts = GradingDraftStore.getDrafts(assignmentId);
          const toPublish = allDrafts.filter(
            (d) => d.status === 'draft' && (!onlyUserIds || onlyUserIds.has(d.userId))
          );

          if (toPublish.length === 0) {
            return {
              toolName: name,
              output: JSON.stringify({
                assignment_id: assignmentId,
                published_count: 0,
                error_count: 0,
                message: 'No hay borradores pendientes de publicar para esta tarea.',
              }),
            };
          }

          const publishMode: GradePublishMode = context?.gradePublishMode ?? 'direct';

          if (publishMode === 'draft_only') {
            return {
              toolName: name,
              output: JSON.stringify({
                blocked_by_policy: true,
                mode: 'draft_only',
                assignment_id: assignmentId,
                pending_drafts_count: toPublish.length,
                message:
                  'Modo "Solo borradores" activo: la subida a Moodle está bloqueada. Cambia el modo en la barra superior del chat a "Revisar" o "Directo" para poder publicar.',
              }),
            };
          }

          if (publishMode === 'confirm') {
            const approval: PendingGradeApproval = {
              id: `approval-${assignmentId}-${Date.now()}`,
              assignmentId,
              ...(toPublish[0]?.cmid ? { cmid: toPublish[0].cmid } : {}),
              assignmentName: toPublish[0]?.assignmentName,
              model: toPublish[0]?.model,
              items: toPublish.map((d) => ({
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
              status: 'pending',
            };
            return {
              toolName: name,
              output: JSON.stringify({
                requires_user_confirmation: true,
                mode: 'confirm',
                assignment_id: assignmentId,
                items_count: toPublish.length,
                message: `Modo "Revisión obligatoria" activo: se ha mostrado una tarjeta con ${toPublish.length} calificación(es) en el chat. Nada se subirá a Moodle hasta que el profesor pulse "Publicar en Moodle".`,
              }),
              pendingApproval: approval,
            };
          }

          const published: Array<{ user_id: number; student_name: string; grade: number }> = [];
          const errors: Array<{ user_id: number; student_name: string; error: string }> = [];

          for (let i = 0; i < toPublish.length; i++) {
            const d = toPublish[i];
            context?.onProgress?.(
              tr('progress.publishingGrade', {
                current: i + 1,
                total: toPublish.length,
                name: d.studentName,
              })
            );
            try {
              await client.saveGrade({
                assignmentId: d.assignmentId,
                userId: d.userId,
                grade: d.grade,
                feedbackText: d.feedback,
                rubricFillings: d.rubricFillings,
              });
              GradingDraftStore.updateDraft(d.assignmentId, d.userId, {
                status: 'published',
                errorMessage: undefined,
              });
              published.push({ user_id: d.userId, student_name: d.studentName, grade: d.grade });
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              GradingDraftStore.updateDraft(d.assignmentId, d.userId, {
                status: 'error',
                errorMessage: errMsg,
              });
              errors.push({ user_id: d.userId, student_name: d.studentName, error: errMsg });
            }
          }

          const publishedModel = toPublish.find((d) => d.model)?.model;
          if (published.length > 0 && publishedModel) {
            RubricStore.recordTaskGrading(assignmentId, {
              model: publishedModel,
              count: published.length,
            });
            void RubricStore.syncWithMoodle(client, { forceUpload: true }).catch(() => null);
          }

          return {
            toolName: name,
            output: JSON.stringify({
              assignment_id: assignmentId,
              published_count: published.length,
              error_count: errors.length,
              published,
              errors,
            }),
          };
        }

        case 'list_course_sections': {
          const courseId = resolveCourseId(args.course_id, context);
          if (!courseId) {
            return { toolName: name, output: 'Error: se requiere "course_id"', isError: true };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };

          const sections = await client.getCourseSections(courseId);
          return {
            toolName: name,
            output: JSON.stringify({
              course_id: courseId,
              total_sections: sections.length,
              sections: sections.map((s) => ({
                section: s.section,
                name: s.name,
                visible: s.visible,
                modules_count: s.modules.length,
              })),
            }),
          };
        }

        case 'draft_course_blueprint': {
          const courseId = resolveCourseId(args.course_id, context);
          const title = typeof args.title === 'string' ? args.title.trim() : '';
          const rawSections = Array.isArray(args.sections) ? args.sections : [];
          if (!courseId || !title || rawSections.length === 0) {
            return {
              toolName: name,
              output: 'Error: se requieren "course_id", "title" y al menos una sección en "sections"',
              isError: true,
            };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };

          const courseFormat: 'topics' | 'weeks' =
            args.course_format === 'weeks' ? 'weeks' : 'topics';
          const courseStartIso =
            typeof args.course_start_iso === 'string' ? args.course_start_iso.trim() : '';

          const validKinds = new Set(['page', 'assignment', 'url', 'forum', 'label', 'quiz', 'file']);
          const sections: CourseBlueprintSection[] = rawSections
            .slice(0, 40)
            .map((rawSec, sIdx) => {
              const secObj = (rawSec && typeof rawSec === 'object' ? rawSec : {}) as Record<string, unknown>;
              const secTitle =
                typeof secObj.title === 'string' && secObj.title.trim()
                  ? secObj.title.trim()
                  : `${courseFormat === 'weeks' ? 'Semana' : 'Sección'} ${sIdx + 1}`;
              const mode: 'create' | 'edit' = secObj.mode === 'edit' ? 'edit' : 'create';
              const targetSectionNumber =
                typeof secObj.target_section === 'number' && !Number.isNaN(secObj.target_section)
                  ? Math.max(0, Math.floor(secObj.target_section))
                  : undefined;

              const rawItems = Array.isArray(secObj.items) ? secObj.items : [];
              const items: CourseBlueprintItem[] = rawItems
                .slice(0, 20)
                .map((rawIt, iIdx) => {
                  const itObj = (rawIt && typeof rawIt === 'object' ? rawIt : {}) as Record<string, unknown>;
                  const kind = (
                    typeof itObj.kind === 'string' && validKinds.has(itObj.kind)
                      ? itObj.kind
                      : 'page'
                  ) as CourseBlueprintItem['kind'];
                  const itTitle =
                    typeof itObj.title === 'string' && itObj.title.trim()
                      ? itObj.title.trim()
                      : `Elemento ${iIdx + 1}`;
                  const brief = typeof itObj.brief === 'string' ? itObj.brief.trim() : '';

                  let dueDateIso =
                    typeof itObj.due_date_iso === 'string' && itObj.due_date_iso.trim()
                      ? itObj.due_date_iso.trim().slice(0, 16)
                      : null;
                  if (
                    kind === 'assignment' &&
                    !dueDateIso &&
                    courseFormat === 'weeks' &&
                    courseStartIso
                  ) {
                    const weekNum =
                      targetSectionNumber && targetSectionNumber > 0
                        ? targetSectionNumber
                        : sIdx + 1;
                    dueDateIso = computeWeeklyDueDate(courseStartIso, weekNum);
                  }

                  return {
                    tempId: `s${sIdx + 1}-i${iIdx + 1}`,
                    kind,
                    title: itTitle,
                    brief,
                    ...(kind === 'url' && typeof itObj.external_url === 'string'
                      ? { externalUrl: itObj.external_url.trim() }
                      : {}),
                    ...(kind === 'forum'
                      ? {
                          forumType:
                            itObj.forum_type === 'qanda' ||
                            itObj.forum_type === 'single' ||
                            itObj.forum_type === 'eachuser'
                              ? itObj.forum_type
                              : 'general',
                        }
                      : {}),
                    ...(kind === 'assignment'
                      ? {
                          dueDateIso,
                          maxGrade:
                            typeof itObj.max_grade === 'number' && !Number.isNaN(itObj.max_grade)
                              ? Math.max(0, itObj.max_grade)
                              : 10,
                        }
                      : {}),
                    visible: itObj.visible === true,
                    enabled: true,
                  };
                });

              return {
                tempId: `s${sIdx + 1}`,
                mode,
                ...(targetSectionNumber !== undefined ? { targetSectionNumber } : {}),
                title: secTitle,
                ...(secObj.keep_default_title === true ? { keepDefaultTitle: true } : {}),
                ...(typeof secObj.summary_html === 'string' && secObj.summary_html.trim()
                  ? { summaryHtml: secObj.summary_html.trim() }
                  : {}),
                visible: secObj.visible === true,
                enabled: true,
                items,
              };
            });

          const totalItems = sections.reduce((sum, s) => sum + s.items.length, 0);
          const blueprint: PendingCourseBlueprint = {
            id: `blueprint-${courseId}-${Date.now()}`,
            courseId,
            title,
            courseFormat,
            defaultVisible: false,
            sections,
            status: 'pending',
          };

          return {
            toolName: name,
            output: JSON.stringify({
              blueprint_ready: true,
              blueprint_card_shown: true,
              course_id: courseId,
              title,
              sections_count: sections.length,
              items_count: totalItems,
              message:
                'Se ha mostrado la tarjeta interactiva del Plan de Curso en el chat. El profesor puede marcar/desmarcar semanas o elementos, editar títulos y pulsar "Construir en Moodle". No se creará nada hasta su confirmación.',
            }),
            pendingCourseBlueprint: blueprint,
          };
        }

        case 'draft_moodle_section': {
          const courseId = resolveCourseId(args.course_id, context);
          const mode: 'create' | 'edit' = args.mode === 'edit' ? 'edit' : 'create';
          const keepDefaultTitle = args.keep_default_title === true;
          const rawTitle = typeof args.title === 'string' ? args.title.trim() : '';
          if (!courseId || (!rawTitle && !keepDefaultTitle)) {
            return {
              toolName: name,
              output: 'Error: se requieren "course_id" y "title" (o keep_default_title=true)',
              isError: true,
            };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };

          const sections = await client.getCourseSections(courseId).catch(() => []);
          const lastSectionNum =
            sections.length > 0 ? Math.max(...sections.map((s) => s.section)) : 0;
          const targetSection =
            mode === 'edit' &&
            typeof args.section === 'number' &&
            !Number.isNaN(args.section) &&
            args.section >= 0
              ? Math.floor(args.section)
              : mode === 'edit'
                ? sections[sections.length - 1]?.section ?? 1
                : lastSectionNum + 1;

          const existingSectionName = sections.find((s) => s.section === targetSection)?.name;
          const title = rawTitle || existingSectionName || `Sección ${targetSection}`;
          const summaryHtml =
            typeof args.summary_html === 'string' ? args.summary_html.trim() : '';

          const draft: PendingContentPublish = {
            id: `content-section-${courseId}-${Date.now()}`,
            kind: 'section',
            courseId,
            section: targetSection,
            sectionMode: mode,
            ...(keepDefaultTitle ? { keepDefaultTitle: true } : {}),
            availableSections: sections.map((s) => ({ section: s.section, name: s.name })),
            title,
            introHtml: summaryHtml,
            visible: args.visible === true,
            status: 'pending',
          };

          return {
            toolName: name,
            output: JSON.stringify({
              draft_ready: true,
              content_card_shown: true,
              kind: draft.kind,
              mode: draft.sectionMode,
              course_id: draft.courseId,
              section: draft.section,
              title: draft.title,
              visible: draft.visible,
              message:
                'Se ha mostrado una tarjeta interactiva para revisar la sección en el chat. No se creará ni modificará en Moodle hasta que el profesor pulse el botón de confirmación.',
            }),
            pendingContentPublish: draft,
          };
        }

        case 'draft_moodle_resource': {
          const courseId = resolveCourseId(args.course_id, context);
          const kind =
            args.kind === 'url' ||
            args.kind === 'forum' ||
            args.kind === 'label' ||
            args.kind === 'quiz' ||
            args.kind === 'file' ||
            args.kind === 'grade_category' ||
            args.kind === 'course_settings'
              ? args.kind
              : null;
          if (!courseId || !kind) {
            return {
              toolName: name,
              output:
                'Error: se requieren "course_id" y "kind" ("url" | "forum" | "label" | "quiz" | "file" | "grade_category" | "course_settings")',
              isError: true,
            };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };

          const title = typeof args.title === 'string' ? args.title.trim() : '';
          const introHtml = typeof args.intro_html === 'string' ? args.intro_html.trim() : '';
          const externalUrl = typeof args.external_url === 'string' ? args.external_url.trim() : '';
          const fileName = typeof args.file_name === 'string' ? args.file_name.trim() : '';
          const fileContent = typeof args.file_content === 'string' ? args.file_content : '';
          const forumType =
            args.forum_type === 'qanda' ||
            args.forum_type === 'single' ||
            args.forum_type === 'eachuser'
              ? args.forum_type
              : 'general';
          let giftText = typeof args.gift_text === 'string' ? args.gift_text.trim() : '';
          if (!giftText && Array.isArray(args.questions) && args.questions.length > 0) {
            giftText = formatQuestionsToGift(args.questions as GiftQuestion[], title || undefined);
          }

          let targetQuizCmid: number | undefined;
          let resolvedQuizTitle = title;
          if (kind === 'quiz') {
            const rawTargetCmid = args.target_quiz_cmid ? Number(args.target_quiz_cmid) : 0;
            const rawTargetQuizId = args.target_quiz_id ? Number(args.target_quiz_id) : 0;
            if (rawTargetCmid > 0) {
              targetQuizCmid = Math.floor(rawTargetCmid);
            } else if (rawTargetQuizId > 0) {
              const quizzes = await client.getQuizzes([courseId]).catch(() => []);
              const matchedQuiz = quizzes.find((q) => q.id === rawTargetQuizId);
              if (!matchedQuiz?.coursemodule) {
                return {
                  toolName: name,
                  output: `Error: no se encontró el cuestionario ${rawTargetQuizId} en el curso ${courseId}`,
                  isError: true,
                };
              }
              targetQuizCmid = matchedQuiz.coursemodule;
              if (!resolvedQuizTitle) {
                resolvedQuizTitle = matchedQuiz.name;
              }
            }
            if (targetQuizCmid && !giftText) {
              return {
                toolName: name,
                output:
                  'Error: para añadir preguntas a un cuestionario existente se requiere "gift_text" (o "questions")',
                isError: true,
              };
            }
          }

          if (kind === 'url' && (!title || !/^https?:\/\//i.test(externalUrl))) {
            return {
              toolName: name,
              output: 'Error: para kind="url" se requieren "title" y "external_url" (http:// o https://)',
              isError: true,
            };
          }
          if (kind === 'file' && (!title || !fileContent.trim())) {
            return {
              toolName: name,
              output: 'Error: para kind="file" se requieren "title" y "file_content"',
              isError: true,
            };
          }
          if ((kind === 'forum' || kind === 'grade_category') && !title) {
            return {
              toolName: name,
              output: `Error: para kind="${kind}" se requiere "title"`,
              isError: true,
            };
          }
          if (kind === 'quiz' && !resolvedQuizTitle && !targetQuizCmid) {
            return {
              toolName: name,
              output: 'Error: para kind="quiz" se requiere "title" (o "target_quiz_id"/"target_quiz_cmid")',
              isError: true,
            };
          }
          if (kind === 'label' && !introHtml && !title) {
            return {
              toolName: name,
              output: 'Error: para kind="label" se requiere "intro_html" (o "title")',
              isError: true,
            };
          }

          const sections =
            kind === 'grade_category' || kind === 'course_settings'
              ? []
              : await client.getCourseSections(courseId).catch(() => []);
          const requestedSection =
            typeof args.section === 'number' && !Number.isNaN(args.section) && args.section >= 0
              ? Math.floor(args.section)
              : sections.length > 1
                ? sections[sections.length - 1].section
                : 0;

          const draft: PendingContentPublish = {
            id: `content-${kind}-${courseId}-${Date.now()}`,
            kind,
            courseId,
            section: requestedSection,
            availableSections: sections.map((s) => ({ section: s.section, name: s.name })),
            title: resolvedQuizTitle || (kind === 'label' ? 'Etiqueta' : targetQuizCmid ? `Cuestionario #${targetQuizCmid}` : ''),
            introHtml: introHtml || (kind === 'label' ? `<p>${title}</p>` : ''),
            ...(kind === 'url' ? { externalUrl } : {}),
            ...(kind === 'forum' ? { forumType } : {}),
            ...(kind === 'file'
              ? {
                  fileName: fileName || `${title.replace(/\s+/g, '_')}.txt`,
                  fileContent,
                }
              : {}),
            ...(kind === 'course_settings'
              ? {
                  ...(args.course_format === 'topics' || args.course_format === 'weeks'
                    ? { courseFormat: args.course_format }
                    : {}),
                  ...(typeof args.course_start_date_iso === 'string' && args.course_start_date_iso.trim()
                    ? { courseStartDateIso: args.course_start_date_iso.trim().slice(0, 16) }
                    : {}),
                }
              : {}),
            ...(kind === 'quiz'
              ? {
                  ...(giftText ? { giftText } : {}),
                  ...(targetQuizCmid ? { targetQuizCmid } : {}),
                  quizAttempts:
                    typeof args.quiz_attempts === 'number' && !Number.isNaN(args.quiz_attempts)
                      ? Math.max(0, Math.floor(args.quiz_attempts))
                      : 0,
                  maxGrade:
                    typeof args.max_grade === 'number' && !Number.isNaN(args.max_grade)
                      ? Math.max(0, args.max_grade)
                      : 10,
                  dueDateIso:
                    typeof args.due_date_iso === 'string' && args.due_date_iso.trim()
                      ? args.due_date_iso.trim().slice(0, 16)
                      : null,
                  ...(typeof args.grade_category === 'string' && args.grade_category.trim()
                    ? { gradeCategory: args.grade_category.trim() }
                    : {}),
                }
              : {}),
            ...(kind === 'grade_category' &&
            typeof args.category_weight === 'number' &&
            !Number.isNaN(args.category_weight)
              ? { categoryWeight: Math.max(0, Math.min(100, args.category_weight)) }
              : {}),
            visible: kind === 'course_settings' ? args.visible !== false : args.visible === true,
            status: 'pending',
          };

          return {
            toolName: name,
            output: JSON.stringify({
              draft_ready: true,
              content_card_shown: true,
              kind: draft.kind,
              course_id: draft.courseId,
              section: draft.section,
              title: draft.title,
              visible: draft.visible,
              message:
                'Se ha mostrado una tarjeta interactiva con vista previa editable en el chat. El contenido NO se creará en Moodle hasta que el profesor pulse "Crear en Moodle".',
            }),
            pendingContentPublish: draft,
          };
        }

        case 'draft_moodle_assignment':
        case 'draft_moodle_page': {
          const courseId = resolveCourseId(args.course_id, context);
          const title = typeof args.title === 'string' ? args.title.trim() : '';
          const isAssignment = name === 'draft_moodle_assignment';
          const introHtml = typeof args.intro_html === 'string' ? args.intro_html.trim() : '';
          const pageHtml = typeof args.page_html === 'string' ? args.page_html.trim() : '';

          if (!courseId || !title || (isAssignment ? !introHtml : !pageHtml)) {
            return {
              toolName: name,
              output: isAssignment
                ? 'Error: se requieren "course_id", "title" e "intro_html"'
                : 'Error: se requieren "course_id", "title" y "page_html"',
              isError: true,
            };
          }
          const courseErr = checkCourseAllowed(courseId, context);
          if (courseErr) return { toolName: name, output: courseErr, isError: true };

          const sections = await client.getCourseSections(courseId).catch(() => []);
          const requestedSection =
            typeof args.section === 'number' && !Number.isNaN(args.section) && args.section >= 0
              ? Math.floor(args.section)
              : sections.length > 1
                ? sections[sections.length - 1].section
                : 0;

          const draft: PendingContentPublish = {
            id: `content-${isAssignment ? 'assign' : 'page'}-${courseId}-${Date.now()}`,
            kind: isAssignment ? 'assignment' : 'page',
            courseId,
            section: requestedSection,
            availableSections: sections.map((s) => ({ section: s.section, name: s.name })),
            title,
            introHtml,
            ...(isAssignment
              ? {
                  dueDateIso:
                    typeof args.due_date_iso === 'string' && args.due_date_iso.trim()
                      ? args.due_date_iso.trim().slice(0, 16)
                      : null,
                  maxGrade:
                    typeof args.max_grade === 'number' && !Number.isNaN(args.max_grade) && args.max_grade >= 0
                      ? args.max_grade
                      : 10,
                  ...(typeof args.grade_category === 'string' && args.grade_category.trim()
                    ? { gradeCategory: args.grade_category.trim() }
                    : {}),
                  submissionTypes: {
                    file: args.allow_file_submission !== false,
                    onlineText: Boolean(args.allow_online_text),
                  },
                }
              : {
                  pageHtml,
                }),
            visible: args.visible === true,
            status: 'pending',
          };

          return {
            toolName: name,
            output: JSON.stringify({
              draft_ready: true,
              content_card_shown: true,
              kind: draft.kind,
              course_id: draft.courseId,
              section: draft.section,
              title: draft.title,
              visible: draft.visible,
              message:
                'Se ha mostrado una tarjeta interactiva con vista previa editable en el chat. El contenido NO se creará en Moodle hasta que el profesor pulse "Crear en Moodle".',
            }),
            pendingContentPublish: draft,
          };
        }

        default:
          return {
            toolName: name,
            output: `Error: herramienta desconocida "${name}"`,
            isError: true,
          };
      }
    } catch (err) {
      return {
        toolName: name,
        output: `Error al ejecutar ${name}: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      };
    }
  }
}
