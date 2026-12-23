import type { MoodleProfile } from '../../../types/moodle';
import type { PendingContentPublish } from '../../../types/conversation';
import type {
  BlueprintItemKind,
  CourseBlueprintItem,
  CourseBlueprintProgress,
  CourseBlueprintResultItem,
  PendingCourseBlueprint,
} from '../../../types/courseBlueprint';
import type { MoodleClient } from '../MoodleClient';
import type { OpenAiClient } from '../../ai/OpenAiClient';
import { publishMoodleContentDraft } from './MoodleWebAuthoring';
import { createMoodleWebTransport, type MoodleWebTransport } from './MoodleWebTransport';

export interface BuildCourseBlueprintOptions {
  transport?: MoodleWebTransport;
  aiClient?: OpenAiClient;
  signal?: AbortSignal;
  onProgress?: (progress: CourseBlueprintProgress) => void;
}

export interface BuildCourseBlueprintResult {
  status: 'completed' | 'partial_error' | 'cancelled';
  results: CourseBlueprintResultItem[];
  createdCount: number;
  skippedCount: number;
  failedCount: number;
}

function normalizeLabel(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function kindToModName(kind: BlueprintItemKind): string {
  if (kind === 'assignment') return 'assign';
  if (kind === 'file') return 'resource';
  return kind;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function briefToFallbackHtml(item: CourseBlueprintItem): string {
  const trimmed = (item.html || item.brief || '').trim();
  if (!trimmed) {
    return `<p>${escapeHtml(item.title)}</p>`;
  }
  if (/<[a-z][\s\S]*>/i.test(trimmed)) {
    return trimmed;
  }
  return trimmed
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p.trim()).replace(/\n/g, '<br />')}</p>`)
    .join('\n');
}

async function resolveItemHtml(
  item: CourseBlueprintItem,
  sectionTitle: string,
  courseTitle: string,
  aiClient?: OpenAiClient
): Promise<string> {
  if (item.html && item.html.trim().length > 0) {
    return item.html.trim();
  }
  if (!aiClient || (item.kind !== 'page' && item.kind !== 'assignment')) {
    return briefToFallbackHtml(item);
  }

  try {
    const prompt =
      item.kind === 'assignment'
        ? `Redacta el enunciado completo en HTML semántico limpio (Bootstrap 5, sin <script> ni <html>/<body>) para una tarea de Moodle titulada "${item.title}" dentro de "${sectionTitle}" (${courseTitle}). Indicaciones: ${item.brief || item.title}. Incluye objetivos, pasos claros y criterios de entrega. Devuelve SOLO el HTML.`
        : `Redacta el contenido educativo en HTML semántico limpio (Bootstrap 5, sin <script> ni <html>/<body>) para una página de Moodle titulada "${item.title}" dentro de "${sectionTitle}" (${courseTitle}). Indicaciones: ${item.brief || item.title}. Incluye estructura clara con encabezados y ejemplos. Devuelve SOLO el HTML.`;

    const res = await aiClient.createChatCompletion({
      messages: [
        {
          role: 'system',
          content:
            'Eres un experto en diseño instruccional para Moodle. Devuelves únicamente HTML limpio y estructurado (sin bloques markdown ```html ni etiquetas <script>).',
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0.3,
    });
    const raw = res.choices?.[0]?.message?.content;
    if (typeof raw === 'string' && raw.trim().length > 10) {
      return raw
        .trim()
        .replace(/^```(?:html)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    }
  } catch {
    // Fallback determinista si falla el LLM en un ítem concreto
  }

  return briefToFallbackHtml(item);
}

/**
 * Calcula una fecha límite ISO (`YYYY-MM-DDTHH:mm`) para una semana concreta
 * de un curso en formato semanal (`weeks`).
 * @param courseStartIso Fecha de inicio del curso (ej. `2026-09-07`).
 * @param weekNumber Número de semana 1-based (`1, 2, 3...`).
 * @param dayOffset Días desde el inicio de esa semana (por defecto `4` = viernes si empieza lunes).
 */
export function computeWeeklyDueDate(
  courseStartIso: string,
  weekNumber: number,
  dayOffset = 4,
  time = '23:55'
): string | null {
  const m = courseStartIso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m || weekNumber < 1) return null;
  const base = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(base.getTime())) return null;
  const totalDays = (Math.floor(weekNumber) - 1) * 7 + dayOffset;
  base.setUTCDate(base.getUTCDate() + totalDays);
  const yyyy = base.getUTCFullYear();
  const mm = String(base.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(base.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${time}`;
}

/**
 * Construye en Moodle todas las secciones y actividades habilitadas de un `PendingCourseBlueprint`
 * con idempotencia estricta (consulta `core_course_get_contents` antes de crear para no duplicar),
 * progreso paso a paso y cancelación segura.
 */
export async function buildCourseBlueprintInMoodle(
  profile: MoodleProfile,
  moodleClient: MoodleClient,
  blueprint: PendingCourseBlueprint,
  options: BuildCourseBlueprintOptions = {}
): Promise<BuildCourseBlueprintResult> {
  const transport = options.transport ?? createMoodleWebTransport();
  const enabledSections = blueprint.sections.filter((s) => s.enabled);
  const totalSteps = enabledSections.reduce(
    (acc, sec) => acc + 1 + sec.items.filter((it) => it.enabled).length,
    0
  );

  const results: CourseBlueprintResultItem[] = [];
  let currentStep = 0;
  let cancelled = false;
  const baseUrl = profile.baseUrl.trim().replace(/\/+$/, '');

  for (const sec of enabledSections) {
    if (options.signal?.aborted) {
      cancelled = true;
      break;
    }

    currentStep++;
    options.onProgress?.({
      current: currentStep,
      total: totalSteps,
      currentLabel: `Sección: ${sec.title}`,
    });

    let resolvedSectionNumber: number | undefined;
    let existingSections = await moodleClient.getCourseSections(blueprint.courseId).catch(() => []);

    try {
      const normalizedSecTitle = normalizeLabel(sec.title);
      const existingByNumber =
        sec.mode === 'edit' && typeof sec.targetSectionNumber === 'number'
          ? existingSections.find((s) => s.section === sec.targetSectionNumber)
          : undefined;
      const existingByTitle =
        sec.mode === 'create'
          ? existingSections.find(
              (s) => s.section > 0 && normalizeLabel(s.name) === normalizedSecTitle
            )
          : undefined;

      if (sec.mode === 'create' && existingByTitle) {
        resolvedSectionNumber = existingByTitle.section;
        results.push({
          tempId: sec.tempId,
          kind: 'section',
          label: sec.title,
          status: 'skipped_existing',
          sectionNumber: resolvedSectionNumber,
          url: `${baseUrl}/course/view.php?id=${blueprint.courseId}#section-${resolvedSectionNumber}`,
        });
      } else if (
        sec.mode === 'edit' &&
        existingByNumber &&
        (sec.keepDefaultTitle || normalizeLabel(existingByNumber.name) === normalizedSecTitle) &&
        !sec.summaryHtml?.trim() &&
        (existingByNumber.section === 0 || existingByNumber.visible === sec.visible)
      ) {
        resolvedSectionNumber = existingByNumber.section;
        results.push({
          tempId: sec.tempId,
          kind: 'section',
          label: existingByNumber.name,
          status: 'skipped_existing',
          sectionNumber: resolvedSectionNumber,
          url: `${baseUrl}/course/view.php?id=${blueprint.courseId}#section-${resolvedSectionNumber}`,
        });
      } else {
        const secDraft: PendingContentPublish = {
          id: `${blueprint.id}-${sec.tempId}`,
          kind: 'section',
          sectionMode: sec.mode,
          ...(sec.keepDefaultTitle ? { keepDefaultTitle: true } : {}),
          courseId: blueprint.courseId,
          section: sec.targetSectionNumber ?? 0,
          title: sec.title,
          introHtml: sec.summaryHtml || '',
          visible: sec.visible,
          status: 'pending',
        };
        const secRes = await publishMoodleContentDraft(profile, moodleClient, secDraft, transport);
        resolvedSectionNumber = secRes.sectionNumber ?? sec.targetSectionNumber;
        results.push({
          tempId: sec.tempId,
          kind: 'section',
          label: sec.title,
          status: 'created',
          sectionNumber: resolvedSectionNumber,
          url: secRes.url,
        });
      }
    } catch (err) {
      results.push({
        tempId: sec.tempId,
        kind: 'section',
        label: sec.title,
        status: 'failed',
        error: err instanceof Error ? err.message : String(err),
      });
      // Si no pudimos resolver el número de sección, no podemos crear sus ítems hijos
      const childItems = sec.items.filter((it) => it.enabled);
      currentStep += childItems.length;
      for (const it of childItems) {
        results.push({
          tempId: it.tempId,
          kind: it.kind,
          label: it.title,
          status: 'failed',
          error: 'Omitido porque falló la creación de su sección padre.',
        });
      }
      continue;
    }

    if (typeof resolvedSectionNumber !== 'number') {
      continue;
    }

    // Refrescar módulos existentes en la sección destino para comprobar idempotencia
    existingSections = await moodleClient.getCourseSections(blueprint.courseId).catch(() => existingSections);
    const targetSecModules =
      existingSections.find((s) => s.section === resolvedSectionNumber)?.modules || [];

    for (const item of sec.items.filter((it) => it.enabled)) {
      if (options.signal?.aborted) {
        cancelled = true;
        break;
      }

      currentStep++;
      options.onProgress?.({
        current: currentStep,
        total: totalSteps,
        currentLabel: `${sec.title} · ${item.title}`,
      });

      const modName = kindToModName(item.kind);
      const normalizedTitle = normalizeLabel(item.title);
      const existingMod = targetSecModules.find(
        (m) =>
          m.modname === modName &&
          (modName === 'label'
            ? normalizeLabel(m.name).includes(normalizedTitle.slice(0, 24))
            : normalizeLabel(m.name) === normalizedTitle)
      );

      if (existingMod) {
        results.push({
          tempId: item.tempId,
          kind: item.kind,
          label: item.title,
          status: 'skipped_existing',
          sectionNumber: resolvedSectionNumber,
          url:
            existingMod.url ||
            `${baseUrl}/course/view.php?id=${blueprint.courseId}#section-${resolvedSectionNumber}`,
        });
        continue;
      }

      try {
        const htmlContent = await resolveItemHtml(
          item,
          sec.title,
          blueprint.courseName || blueprint.title,
          options.aiClient
        );

        const itemDraft: PendingContentPublish = {
          id: `${blueprint.id}-${item.tempId}`,
          kind: item.kind,
          courseId: blueprint.courseId,
          section: resolvedSectionNumber,
          title: item.title,
          introHtml: item.kind === 'page' ? '' : htmlContent,
          ...(item.kind === 'page' ? { pageHtml: htmlContent } : {}),
          ...(item.kind === 'assignment'
            ? {
                dueDateIso: item.dueDateIso ?? null,
                maxGrade: item.maxGrade ?? 10,
                ...(item.gradeCategory ? { gradeCategory: item.gradeCategory } : {}),
                submissionTypes: { file: true, onlineText: false },
              }
            : {}),
          ...(item.kind === 'quiz'
            ? {
                dueDateIso: item.dueDateIso ?? null,
                maxGrade: item.maxGrade ?? 10,
                quizAttempts: item.quizAttempts ?? 0,
                ...(item.gradeCategory ? { gradeCategory: item.gradeCategory } : {}),
                ...(item.giftText ? { giftText: item.giftText } : {}),
              }
            : {}),
          ...(item.kind === 'url' ? { externalUrl: item.externalUrl || '' } : {}),
          ...(item.kind === 'forum' ? { forumType: item.forumType || 'general' } : {}),
          ...(item.kind === 'file'
            ? {
                fileName: item.fileName || `${item.title.replace(/\s+/g, '_')}.txt`,
                fileContent: item.fileContent || item.brief,
              }
            : {}),
          visible: item.visible,
          status: 'pending',
        };

        const itemRes = await publishMoodleContentDraft(profile, moodleClient, itemDraft, transport);
        results.push({
          tempId: item.tempId,
          kind: item.kind,
          label: item.title,
          status: 'created',
          sectionNumber: resolvedSectionNumber,
          url: itemRes.url,
        });
      } catch (err) {
        results.push({
          tempId: item.tempId,
          kind: item.kind,
          label: item.title,
          status: 'failed',
          sectionNumber: resolvedSectionNumber,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (cancelled) break;
  }

  const createdCount = results.filter((r) => r.status === 'created').length;
  const skippedCount = results.filter((r) => r.status === 'skipped_existing').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;

  const status: BuildCourseBlueprintResult['status'] = cancelled
    ? 'cancelled'
    : failedCount > 0
      ? 'partial_error'
      : 'completed';

  return {
    status,
    results,
    createdCount,
    skippedCount,
    failedCount,
  };
}
