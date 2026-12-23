import type { DoubleCheckGradingMode, OpenAiContentPart, OpenAiMessage } from '../../types/ai';
import type { MoodleNativeRubric, MoodleRubricFilling } from '../../types/moodle';
import { isDailyQuotaError, type OpenAiClient } from '../ai/OpenAiClient';
import { recordDiagnostic } from '../diagnostics/DiagnosticsStore';
import { tr } from '../../i18n';
import type { MoodleClient } from '../moodle/MoodleClient';
import type { AnalyzedSubmission } from '../analyzer/SubmissionAnalyzer';
import {
  assessTaskFeasibility,
  type TaskFeasibilityReport,
} from '../analyzer/TaskFeasibilityChecker';
import {
  GradingDraftStore,
  type GradingConfidence,
  type GradingDraft,
  type RubricCriterionScore,
} from './GradingDraftStore';
import {
  estimateRubricCriteriaCount,
  reconcileDoubleGrading,
  validateGradingResult,
} from './GradingValidation';
import { modelSupportsVision } from '../../utils/modelCapabilities';
import {
  formatMoodleRubricForPrompt,
  resolveRubricFillings,
  calculateRubricGrade,
  getAssignmentGradingWarning,
} from './moodleRubric';

export interface BatchGradingProgressInfo {
  current: number;
  total: number;
  studentName: string;
  evaluatedSoFar: number;
}

export interface BatchGradingParams {
  courseId: number;
  assignmentId: number;
  rubric?: string;
  studentIds?: number[];
  limit?: number;
  includeAlreadyGraded?: boolean;
  includeRubricBreakdownInFeedback?: boolean;
  doubleCheckGradingMode?: DoubleCheckGradingMode;
  onProgress?: (status: string) => void;
  onStudentProgress?: (info: BatchGradingProgressInfo) => void;
  signal?: AbortSignal;
}

export interface BatchGradingResult {
  assignmentId: number;
  cmid?: number;
  assignmentName: string;
  maxGrade: number;
  model?: string;
  gradingWarning?: string;
  feasibility?: TaskFeasibilityReport;
  evaluatedCount: number;
  skippedCount: number;
  errorCount: number;
  drafts: GradingDraft[];
  errors: Array<{ userId: number; studentName: string; error: string }>;
}

export interface ModelCalibrationParams {
  courseId: number;
  assignmentId: number;
  rubric?: string;
  sampleSize?: number;
  onProgress?: (status: string) => void;
}

export interface ModelCalibrationSample {
  userId: number;
  studentName: string;
  teacherGrade: number;
  aiGrade: number;
  delta: number; // aiGrade - teacherGrade
  maxGrade: number;
  confidence: GradingConfidence;
  summary: string;
}

export interface ModelCalibrationResult {
  assignmentId: number;
  assignmentName: string;
  maxGrade: number;
  model: string;
  sampleCount: number;
  totalGradedAvailable: number;
  meanAbsoluteError: number;
  meanBias: number;
  agreementWithinOnePointPct: number;
  verdict: string;
  samples: ModelCalibrationSample[];
  errors: Array<{ userId: number; studentName: string; error: string }>;
}

interface LlmGradingResponse {
  grade: number;
  feedback: string;
  confidence?: GradingConfidence;
  summary?: string;
  rubricFillings?: MoodleRubricFilling[];
  criteriaBreakdown?: RubricCriterionScore[];
}

function roundTwo(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseCriteriaBreakdown(raw: unknown): RubricCriterionScore[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: RubricCriterionScore[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const criterion = String(obj.criterion ?? obj.name ?? '').trim();
    const rawPoints = Number(obj.points ?? obj.score);
    const rawMax = Number(obj.max_points ?? obj.maxPoints ?? obj.max);
    if (!criterion || Number.isNaN(rawPoints)) continue;
    const maxPoints = !Number.isNaN(rawMax) && rawMax > 0 ? roundTwo(rawMax) : Math.max(0, roundTwo(rawPoints));
    const points = roundTwo(Math.min(maxPoints, Math.max(0, rawPoints)));
    const reason = typeof (obj.reason ?? obj.comment ?? obj.justification) === 'string'
      ? String(obj.reason ?? obj.comment ?? obj.justification).trim()
      : undefined;
    out.push({
      criterion,
      points,
      maxPoints,
      ...(reason ? { reason } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function buildNativeRubricBreakdown(
  nativeRubric: MoodleNativeRubric,
  fillings: MoodleRubricFilling[]
): RubricCriterionScore[] | undefined {
  const byCriterion = new Map(fillings.map((f) => [f.criterionId, f]));
  const out: RubricCriterionScore[] = [];
  for (const c of nativeRubric.criteria) {
    const filling = byCriterion.get(c.id);
    if (!filling) continue;
    const chosen = c.levels.find((l) => l.id === filling.levelId);
    const maxPoints = c.levels.reduce((acc, l) => Math.max(acc, l.score), 0);
    const points = chosen ? chosen.score : 0;
    const reason = filling.remark?.trim() || chosen?.definition?.trim() || undefined;
    out.push({
      criterion: c.description.trim() || `Criterio ${c.id}`,
      points: roundTwo(points),
      maxPoints: roundTwo(maxPoints),
      ...(reason ? { reason } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function formatCriteriaBreakdownForFeedback(breakdown?: RubricCriterionScore[]): string {
  if (!breakdown || breakdown.length === 0) return '';
  const header = tr('grading.rubricBreakdownHeader');
  const lines = breakdown.map((c) => {
    const pts = Number.isInteger(c.points) ? String(c.points) : String(roundTwo(c.points));
    const max = Number.isInteger(c.maxPoints) ? String(c.maxPoints) : String(roundTwo(c.maxPoints));
    return `• ${c.criterion}: ${pts}/${max}${c.reason ? ` — ${c.reason}` : ''}`;
  });
  return `\n\n${header}\n${lines.join('\n')}`;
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

function formatFileAnalysis(filename: string, analysis?: AnalyzedSubmission): string {
  if (!analysis) return `Archivo: ${filename} (sin análisis)`;
  if (analysis.isScratch) {
    return `Archivo Scratch: ${filename}\n${analysis.summary}`;
  }
  const parts = [`Archivo: ${filename} (${analysis.fileType})`];
  if (analysis.codeAnalysis) {
    parts.push(analysis.codeAnalysis.summaryText);
  }
  const truncated =
    analysis.content.length > 6000
      ? `${analysis.content.slice(0, 6000)}\n...(truncado)`
      : analysis.content;
  parts.push(truncated);
  return parts.join('\n');
}

export function parseLlmGradingJson(
  raw: string,
  maxGrade: number,
  nativeRubric?: MoodleNativeRubric | null
): LlmGradingResponse {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('El modelo no devolvió un JSON válido de evaluación.');
  }

  const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
  const rawGrade = Number(parsed.grade);
  const feedback = String(parsed.feedback || '').trim();
  if (!feedback) {
    throw new Error('La respuesta del modelo no incluye feedback.');
  }

  let rubricFillings: MoodleRubricFilling[] | undefined;
  let criteriaBreakdown: RubricCriterionScore[] | undefined;
  let finalGrade: number;

  if (nativeRubric && nativeRubric.criteria.length > 0) {
    const fallbackRatio =
      !Number.isNaN(rawGrade) && maxGrade > 0 ? Math.min(1, Math.max(0, rawGrade / maxGrade)) : 0.5;
    rubricFillings = resolveRubricFillings(nativeRubric, parsed.rubric_fillings, fallbackRatio);
    finalGrade = calculateRubricGrade(nativeRubric, rubricFillings, maxGrade);
    criteriaBreakdown = buildNativeRubricBreakdown(nativeRubric, rubricFillings);
  } else {
    if (Number.isNaN(rawGrade)) {
      throw new Error('La respuesta del modelo no incluye una nota numérica válida.');
    }
    finalGrade = Math.round(Math.min(maxGrade, Math.max(0, rawGrade)) * 100) / 100;
    criteriaBreakdown = parseCriteriaBreakdown(parsed.criteria_scores);
  }

  const conf = parsed.confidence;
  const confidence: GradingConfidence =
    conf === 'high' || conf === 'medium' || conf === 'low' ? conf : 'medium';

  return {
    grade: finalGrade,
    feedback,
    confidence,
    summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : undefined,
    ...(rubricFillings ? { rubricFillings } : {}),
    ...(criteriaBreakdown ? { criteriaBreakdown } : {}),
  };
}

/**
 * Evalúa entregas de una tarea en llamadas aisladas al LLM (sin inflar el historial del chat)
 * y guarda los resultados como borradores locales en GradingDraftStore para revisión docente.
 */
export async function runBatchGrading(
  moodleClient: MoodleClient,
  aiClient: OpenAiClient,
  params: BatchGradingParams
): Promise<BatchGradingResult> {
  const {
    courseId,
    assignmentId,
    rubric,
    studentIds,
    includeAlreadyGraded = false,
    includeRubricBreakdownInFeedback = true,
    doubleCheckGradingMode = 'off',
    onProgress,
    onStudentProgress,
    signal,
  } = params;
  const limit = Math.max(1, Math.min(30, params.limit ?? 15));

  onProgress?.(tr('progress.fetchingAssignment'));
  const [assignments, users, submissionsMap, existingGrades] = await Promise.all([
    moodleClient.getAssignments([courseId]),
    moodleClient.getEnrolledUsers(courseId),
    moodleClient.getSubmissions([assignmentId]),
    moodleClient.getAssignmentGrades(assignmentId).catch(() => []),
  ]);

  const assignment = assignments.find((a) => a.id === assignmentId);
  const assignmentName = assignment?.name || `Tarea ${assignmentId}`;
  const maxGrade = assignment?.grade && assignment.grade > 0 ? assignment.grade : 10;
  const gradingWarning = getAssignmentGradingWarning(assignment?.grade, {
    markingWorkflow: assignment?.markingworkflow,
    markingAllocation: assignment?.markingallocation,
  });
  const nativeRubric = assignment?.cmid
    ? await moodleClient.getRubricDefinition(assignment.cmid).catch(() => null)
    : null;
  const hasAnyRubric = Boolean(nativeRubric || rubric?.trim());
  const taskDescription = stripHtml(assignment?.intro).slice(0, hasAnyRubric ? 1200 : 3000);

  const submissions = submissionsMap[assignmentId] || [];
  const feasibility = assessTaskFeasibility(assignment, submissions, {
    modelName: aiClient.model,
  });
  const combinedGradingWarning = [gradingWarning, feasibility.warningMessage]
    .filter(Boolean)
    .join(' ') || undefined;
  const submittedIds = new Set(
    submissions.filter((s) => s.status === 'submitted').map((s) => s.userid)
  );
  const gradedIds = new Set(
    existingGrades.filter((g) => Number(g.grade) >= 0).map((g) => g.userid)
  );

  const userMap = new Map(
    users.map((u) => [
      u.id,
      u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim() || `Alumno ${u.id}`,
    ])
  );

  let targetIds: number[];
  if (studentIds && studentIds.length > 0) {
    targetIds = studentIds.filter((id) => submittedIds.has(id));
  } else {
    targetIds = Array.from(submittedIds).filter(
      (id) => includeAlreadyGraded || !gradedIds.has(id)
    );
  }

  const skippedCount = Math.max(0, targetIds.length - limit);
  const selectedIds = targetIds.slice(0, limit);

  const drafts: GradingDraft[] = [];
  const errors: Array<{ userId: number; studentName: string; error: string }> = [];

  // Prefijo estático idéntico para todos los alumnos (maximiza hit de KV/Prefix Cache en LLM)
  const rubricJsonInstruction = nativeRubric
    ? `,\n  "rubric_fillings": [ { "criterion_id": number, "level_id": number, "remark": "string breve opcional" } ] (OBLIGATORIO: exactamente 1 entrada por cada criterion_id de la RÚBRICA NATIVA DE MOODLE usando uno de sus level_id exactos)`
    : rubric?.trim()
      ? `,\n  "criteria_scores": [ { "criterion": "string (nombre exacto del criterio de la rúbrica)", "points": number (puntos obtenidos en escala ${maxGrade}), "max_points": number (puntos máximos de este criterio en escala ${maxGrade}), "reason": "string (justificación breve de 1 frase)" } ] (OBLIGATORIO: exactamente 1 entrada por cada criterio de la rúbrica; la suma de "points" debe coincidir con "grade")`
      : '';
  const sharedContextSections: string[] = [
    `TAREA: ${assignmentName}`,
    `NOTA MÁXIMA: ${maxGrade}`,
  ];
  if (taskDescription) {
    sharedContextSections.push(`ENUNCIADO:\n${taskDescription}`);
  }
  if (nativeRubric) {
    sharedContextSections.push(formatMoodleRubricForPrompt(nativeRubric));
  }
  if (rubric?.trim()) {
    sharedContextSections.push(`RÚBRICA / CRITERIOS DEL DOCENTE:\n${rubric.trim()}`);
  }
  const sharedSystemPrompt = `Eres un docente evaluando entregas escolares de forma justa, formativa y rigurosa.
Devuelve EXCLUSIVAMENTE un objeto JSON válido con esta estructura exacta (sin markdown ni texto fuera del JSON):
{
  "grade": number (entre 0 y ${maxGrade}, puede tener decimales ej. 7.5),
  "feedback": "string (feedback formativo conciso de 2-4 frases en primera persona dirigido al alumno, destacando aciertos y cómo mejorar fallos)",
  "confidence": "high" | "medium" | "low",
  "summary": "string (resumen muy breve de 1 línea para el profesor justificando la nota)"${rubricJsonInstruction}
}

CONTEXTO DE LA TAREA:
${sharedContextSections.join('\n\n')}`;

  for (let i = 0; i < selectedIds.length; i++) {
    if (signal?.aborted) break;
    const userId = selectedIds[i];
    const studentName = userMap.get(userId) || `Alumno ${userId}`;
    onStudentProgress?.({
      current: i + 1,
      total: selectedIds.length,
      studentName,
      evaluatedSoFar: drafts.length,
    });
    onProgress?.(
      tr('progress.gradingStudent', {
        current: i + 1,
        total: selectedIds.length,
        name: studentName,
      })
    );

    try {
      const submission = await moodleClient.getSubmissionAnalysis(assignmentId, userId);

      // Entrega vacía (sin texto en línea ni archivos): evitar llamada al LLM (0 tokens)
      if (!submission.onlineText?.trim() && submission.files.length === 0) {
        const emptyDraft = GradingDraftStore.saveDraft({
          assignmentId,
          cmid: assignment?.cmid,
          courseId,
          assignmentName,
          userId,
          studentName,
          grade: 0,
          maxGrade,
          feedback:
            'No se ha encontrado contenido ni archivos adjuntos en tu entrega. Revisa el envío y vuelve a subir tu trabajo si es posible.',
          confidence: 'low',
          summary: 'Entrega vacía (sin texto ni archivos, evaluada a 0 tokens).',
          model: '0-tokens',
          status: 'draft',
        });
        drafts.push(emptyDraft);
        continue;
      }

      // Todos los archivos adjuntos son ilegibles y no hay texto en línea: evitar alucinaciones del LLM (0 tokens)
      const allFilesUnreadable =
        submission.files.length > 0 &&
        !submission.onlineText?.trim() &&
        submission.files.every((f) => f.analysis?.readability === 'unreadable');

      if (allFilesUnreadable) {
        const reasons = submission.files
          .map((f) => `${f.filename}: ${f.analysis?.readabilityWarning || 'formato no soportado'}`)
          .join('; ');
        const unreadableDraft = GradingDraftStore.saveDraft({
          assignmentId,
          cmid: assignment?.cmid,
          courseId,
          assignmentName,
          userId,
          studentName,
          grade: 0,
          maxGrade,
          feedback: tr('grading.unreadableManualReviewFeedback'),
          confidence: 'low',
          summary: tr('grading.unreadableManualReviewSummary', { reasons }),
          model: '0-tokens',
          needsManualReview: true,
          status: 'draft',
        });
        drafts.push(unreadableDraft);
        continue;
      }

      const textSections: string[] = [`ALUMNO: ${studentName}`];
      let hasTruncatedContent = false;
      let hasPartialReadability = false;
      if (submission.onlineText) {
        if (submission.onlineText.length > 4000) hasTruncatedContent = true;
        textSections.push(`TEXTO EN LÍNEA:\n${submission.onlineText.slice(0, 4000)}`);
      }

      const imageUrls: string[] = [];
      for (const f of submission.files) {
        if (f.analysis?.readability === 'partial' || f.analysis?.readability === 'unreadable') {
          hasPartialReadability = true;
        }
        if (f.analysis && !f.analysis.isScratch && f.analysis.content.length > 6000) {
          hasTruncatedContent = true;
        }
        textSections.push(formatFileAnalysis(f.filename, f.analysis));
        if (f.analysis && !f.analysis.isScratch && f.analysis.imageDataUrl) {
          imageUrls.push(f.analysis.imageDataUrl);
        }
      }
      const hasImagesWithoutVision =
        imageUrls.length > 0 && modelSupportsVision(aiClient.model) === false;

      const userContent: string | OpenAiContentPart[] =
        imageUrls.length > 0
          ? [
              { type: 'text', text: textSections.join('\n\n') },
              ...imageUrls.slice(0, 3).map(
                (url): OpenAiContentPart => ({
                  type: 'image_url',
                  image_url: { url },
                })
              ),
            ]
          : textSections.join('\n\n');

      const messages: OpenAiMessage[] = [
        {
          role: 'system',
          content: sharedSystemPrompt,
        },
        {
          role: 'user',
          content: userContent,
        },
      ];

      const completion = await aiClient.createChatCompletionStream({
        messages,
        temperature: 0.15,
        onRateLimitWait: (waitMs, attempt, maxAttempts) => {
          const secs = Math.max(1, Math.round(waitMs / 1000));
          onProgress?.(
            tr('progress.rateLimitWait', { secs, attempt, max: maxAttempts })
          );
        },
      });

      const rawContent = completion.choices?.[0]?.message?.content;
      const contentStr = typeof rawContent === 'string' ? rawContent : '';
      const evaluated = parseLlmGradingJson(contentStr, maxGrade, nativeRubric);
      const usedModel = completion.model || aiClient.model || undefined;
      const expectedCriteriaCount =
        nativeRubric?.criteria.length ?? estimateRubricCriteriaCount(rubric);
      const validated = validateGradingResult({
        grade: evaluated.grade,
        maxGrade,
        confidence: evaluated.confidence ?? 'medium',
        criteriaBreakdown: evaluated.criteriaBreakdown,
        expectedCriteriaCount,
        isNativeRubric: Boolean(nativeRubric && nativeRubric.criteria.length > 0),
        hasPartialReadability,
        hasTruncatedContent,
        hasImagesWithoutVision,
      });

      let finalGrade = validated.grade;
      let finalConfidence = validated.confidence;
      let finalWarnings = validated.warnings;
      let needsManualReview = false;

      const shouldDoubleCheck =
        !signal?.aborted &&
        (doubleCheckGradingMode === 'always' ||
          (doubleCheckGradingMode === 'low_confidence' &&
            (validated.confidence === 'low' || validated.warnings.length > 0)));

      if (shouldDoubleCheck) {
        onProgress?.(tr('progress.doubleCheckStudent', { name: studentName }));
        try {
          const secondCompletion = await aiClient.createChatCompletionStream({
            messages,
            temperature: 0.35,
            onRateLimitWait: (waitMs, attempt, maxAttempts) => {
              const secs = Math.max(1, Math.round(waitMs / 1000));
              onProgress?.(
                tr('progress.rateLimitWait', { secs, attempt, max: maxAttempts })
              );
            },
          });
          const secondRaw = secondCompletion.choices?.[0]?.message?.content;
          const secondStr = typeof secondRaw === 'string' ? secondRaw : '';
          const secondEvaluated = parseLlmGradingJson(secondStr, maxGrade, nativeRubric);
          const secondValidated = validateGradingResult({
            grade: secondEvaluated.grade,
            maxGrade,
            confidence: secondEvaluated.confidence ?? 'medium',
            criteriaBreakdown: secondEvaluated.criteriaBreakdown,
            expectedCriteriaCount,
            isNativeRubric: Boolean(nativeRubric && nativeRubric.criteria.length > 0),
            hasPartialReadability,
            hasTruncatedContent,
            hasImagesWithoutVision,
          });
          const reconciled = reconcileDoubleGrading(validated, secondValidated, maxGrade);
          finalGrade = reconciled.grade;
          finalConfidence = reconciled.confidence;
          finalWarnings = reconciled.warnings;
          needsManualReview = reconciled.needsManualReview;
        } catch (doubleErr) {
          if (isDailyQuotaError(doubleErr)) throw doubleErr;
          // Si falla la 2ª pasada por error puntual, conservamos el resultado validado de la 1ª
        }
      }

      const breakdownSuffix =
        includeRubricBreakdownInFeedback &&
        evaluated.criteriaBreakdown &&
        !/desglose|desglossament|rubric breakdown/i.test(evaluated.feedback)
          ? formatCriteriaBreakdownForFeedback(evaluated.criteriaBreakdown)
          : '';
      const finalFeedback = `${evaluated.feedback}${breakdownSuffix}`;

      const saved = GradingDraftStore.saveDraft({
        assignmentId,
        cmid: assignment?.cmid,
        courseId,
        assignmentName,
        userId,
        studentName,
        grade: finalGrade,
        maxGrade,
        feedback: finalFeedback,
        confidence: finalConfidence,
        summary: evaluated.summary,
        model: usedModel,
        ...(evaluated.rubricFillings ? { rubricFillings: evaluated.rubricFillings } : {}),
        ...(evaluated.criteriaBreakdown ? { criteriaBreakdown: evaluated.criteriaBreakdown } : {}),
        ...(finalWarnings.length > 0 ? { validationWarnings: finalWarnings } : {}),
        ...(needsManualReview ? { needsManualReview: true } : {}),
        status: 'draft',
      });

      drafts.push(saved);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (isDailyQuotaError(err)) {
        recordDiagnostic('warn', 'grading', `Daily quota (RPD) reached on model ${aiClient.model || 'unknown'}`);
        errors.push({
          userId,
          studentName,
          error:
            'Cuota diaria (RPD) del modelo agotada. Los borradores ya evaluados están guardados; cambia a otro modelo ligero (p. ej. gemini-2.5-flash-lite o Groq) para continuar.',
        });
        break;
      }
      recordDiagnostic('error', 'grading', `Batch grading error: ${errMsg}`);
      errors.push({
        userId,
        studentName,
        error: errMsg,
      });
    }
  }

  return {
    assignmentId,
    ...(assignment?.cmid ? { cmid: assignment.cmid } : {}),
    assignmentName,
    maxGrade,
    model: drafts[0]?.model || aiClient.model || undefined,
    ...(combinedGradingWarning ? { gradingWarning: combinedGradingWarning } : {}),
    feasibility,
    evaluatedCount: drafts.length,
    skippedCount,
    errorCount: errors.length,
    drafts,
    errors,
  };
}

/**
 * Calibra a ciegas el modelo activo contra entregas YA calificadas por el docente
 * en Moodle (sin revelar la nota del profesor al LLM y sin modificar Moodle ni borradores).
 */
export async function runModelCalibration(
  moodleClient: MoodleClient,
  aiClient: OpenAiClient,
  params: ModelCalibrationParams
): Promise<ModelCalibrationResult> {
  const { courseId, assignmentId, rubric, onProgress } = params;
  const sampleSize = Math.max(1, Math.min(5, Math.round(params.sampleSize ?? 3)));

  onProgress?.(tr('progress.loadingCalibration'));
  const [assignments, users, subsByAssign, existingGrades] = await Promise.all([
    moodleClient.getAssignments([courseId]),
    moodleClient.getEnrolledUsers(courseId),
    moodleClient.getSubmissions([assignmentId]),
    moodleClient.getAssignmentGrades(assignmentId).catch(() => []),
  ]);

  const assignment = assignments.find((a) => a.id === assignmentId);
  const assignmentName = assignment?.name || `Tarea ${assignmentId}`;
  const maxGrade = assignment?.grade && assignment.grade > 0 ? assignment.grade : 10;
  const taskDescription = stripHtml(assignment?.intro).slice(0, 2000);
  const nativeRubric = assignment?.cmid
    ? await moodleClient.getRubricDefinition(assignment.cmid).catch(() => null)
    : null;

  const userMap = new Map<number, string>();
  for (const u of users) {
    userMap.set(u.id, u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim() || `Alumno ${u.id}`);
  }

  const submittedIds = new Set(
    (subsByAssign[assignmentId] || [])
      .filter((s) => s.status === 'submitted')
      .map((s) => s.userid)
  );

  const teacherGradeMap = new Map<number, number>();
  for (const g of existingGrades) {
    const num = Number(g.grade);
    if (!Number.isNaN(num) && num >= 0 && submittedIds.has(g.userid)) {
      teacherGradeMap.set(g.userid, Math.round(num * 100) / 100);
    }
  }

  const gradedUserIds = Array.from(teacherGradeMap.keys());
  const selectedIds = gradedUserIds.slice(0, sampleSize);

  const samples: ModelCalibrationSample[] = [];
  const errors: Array<{ userId: number; studentName: string; error: string }> = [];
  let resolvedModel = aiClient.model || 'modelo-desconocido';

  const calContextSections: string[] = [
    `TAREA: ${assignmentName}`,
    `NOTA MÁXIMA: ${maxGrade}`,
  ];
  if (taskDescription) {
    calContextSections.push(`ENUNCIADO:\n${taskDescription}`);
  }
  if (nativeRubric) {
    calContextSections.push(formatMoodleRubricForPrompt(nativeRubric));
  }
  if (rubric?.trim()) {
    calContextSections.push(`RÚBRICA / CRITERIOS DEL DOCENTE:\n${rubric.trim()}`);
  }
  const calSystemPrompt = `Eres un docente evaluando entregas escolares de forma justa, formativa y rigurosa.
Devuelve EXCLUSIVAMENTE un objeto JSON válido con esta estructura exacta (sin markdown ni texto fuera del JSON):
{
  "grade": number (entre 0 y ${maxGrade}, puede tener decimales ej. 7.5),
  "feedback": "string (feedback formativo breve dirigido al alumno)",
  "confidence": "high" | "medium" | "low",
  "summary": "string (resumen muy breve de 1 línea justificando la nota)"
}

CONTEXTO DE LA TAREA:
${calContextSections.join('\n\n')}`;

  for (let i = 0; i < selectedIds.length; i++) {
    const userId = selectedIds[i];
    const studentName = userMap.get(userId) || `Alumno ${userId}`;
    const teacherGrade = teacherGradeMap.get(userId)!;
    onProgress?.(
      tr('progress.calibratingStudent', {
        current: i + 1,
        total: selectedIds.length,
        name: studentName,
      })
    );

    try {
      const submission = await moodleClient.getSubmissionAnalysis(assignmentId, userId);

      const textSections: string[] = [`ALUMNO: ${studentName}`];
      if (submission.onlineText) {
        textSections.push(`TEXTO EN LÍNEA:\n${submission.onlineText.slice(0, 4000)}`);
      }

      const imageUrls: string[] = [];
      for (const f of submission.files) {
        textSections.push(formatFileAnalysis(f.filename, f.analysis));
        if (f.analysis && !f.analysis.isScratch && f.analysis.imageDataUrl) {
          imageUrls.push(f.analysis.imageDataUrl);
        }
      }

      const userContent: string | OpenAiContentPart[] =
        imageUrls.length > 0
          ? [
              { type: 'text', text: textSections.join('\n\n') },
              ...imageUrls.slice(0, 3).map(
                (url): OpenAiContentPart => ({
                  type: 'image_url',
                  image_url: { url },
                })
              ),
            ]
          : textSections.join('\n\n');

      const messages: OpenAiMessage[] = [
        {
          role: 'system',
          content: calSystemPrompt,
        },
        {
          role: 'user',
          content: userContent,
        },
      ];

      const completion = await aiClient.createChatCompletionStream({
        messages,
        temperature: 0.15,
        onRateLimitWait: (waitMs, attempt, maxAttempts) => {
          const secs = Math.max(1, Math.round(waitMs / 1000));
          onProgress?.(
            tr('progress.rateLimitWait', { secs, attempt, max: maxAttempts })
          );
        },
      });

      if (completion.model) {
        resolvedModel = completion.model;
      }

      const rawContent = completion.choices?.[0]?.message?.content;
      const contentStr = typeof rawContent === 'string' ? rawContent : '';
      const evaluated = parseLlmGradingJson(contentStr, maxGrade);
      const delta = Math.round((evaluated.grade - teacherGrade) * 100) / 100;

      samples.push({
        userId,
        studentName,
        teacherGrade,
        aiGrade: evaluated.grade,
        delta,
        maxGrade,
        confidence: evaluated.confidence || 'medium',
        summary: evaluated.summary || '',
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (isDailyQuotaError(err)) {
        recordDiagnostic('warn', 'grading', `Daily quota (RPD) reached on model ${aiClient.model || 'unknown'}`);
        errors.push({
          userId,
          studentName,
          error:
            'Cuota diaria (RPD) del modelo agotada. Los borradores ya evaluados están guardados; cambia a otro modelo ligero (p. ej. gemini-2.5-flash-lite o Groq) para continuar.',
        });
        break;
      }
      recordDiagnostic('error', 'grading', `Batch grading error: ${errMsg}`);
      errors.push({
        userId,
        studentName,
        error: errMsg,
      });
    }
  }

  const n = samples.length;
  const meanAbsoluteError =
    n > 0
      ? Math.round((samples.reduce((acc, s) => acc + Math.abs(s.delta), 0) / n) * 100) / 100
      : 0;
  const meanBias =
    n > 0
      ? Math.round((samples.reduce((acc, s) => acc + s.delta, 0) / n) * 100) / 100
      : 0;
  const withinOne = samples.filter((s) => Math.abs(s.delta) <= 1).length;
  const agreementWithinOnePointPct = n > 0 ? Math.round((withinOne / n) * 100) : 0;

  let verdict = 'No hay entregas ya calificadas en esta tarea para calibrar el modelo.';
  if (n > 0) {
    const biasText =
      Math.abs(meanBias) < 0.35
        ? 'muy equilibrado respecto a tu criterio'
        : meanBias > 0
          ? `tiende a puntuar al alza (+${meanBias} pts de media)`
          : `tiende a ser más estricto (${meanBias} pts de media)`;
    const qualityText =
      meanAbsoluteError <= 0.75
        ? 'Alta fiabilidad'
        : meanAbsoluteError <= 1.5
          ? 'Fiabilidad moderada (conviene revisar notas)'
          : 'Baja coincidencia (prueba a afinar la rúbrica o probar otro modelo)';
    verdict = `${qualityText}: desviación media ±${meanAbsoluteError} pts, ${biasText}.`;
  }

  return {
    assignmentId,
    assignmentName,
    maxGrade,
    model: resolvedModel,
    sampleCount: n,
    totalGradedAvailable: gradedUserIds.length,
    meanAbsoluteError,
    meanBias,
    agreementWithinOnePointPct,
    verdict,
    samples,
    errors,
  };
}
