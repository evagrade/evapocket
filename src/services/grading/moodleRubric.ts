import type { MoodleNativeRubric, MoodleRubricCriterion, MoodleRubricFilling } from '../../types/moodle';
import { tr } from '../../i18n';

function pickClosestLevel(criterion: MoodleRubricCriterion, targetRatio: number): number {
  const levels = criterion.levels;
  if (levels.length === 1) return levels[0].id;

  const minScore = Math.min(...levels.map((l) => l.score));
  const maxScore = Math.max(...levels.map((l) => l.score));
  const clampedRatio = Math.min(1, Math.max(0, targetRatio));
  const targetScore = minScore + (maxScore - minScore) * clampedRatio;

  let best = levels[0];
  let bestDiff = Math.abs(best.score - targetScore);
  for (let i = 1; i < levels.length; i++) {
    const diff = Math.abs(levels[i].score - targetScore);
    if (diff < bestDiff) {
      best = levels[i];
      bestDiff = diff;
    }
  }
  return best.id;
}

/**
 * Formatea una rúbrica nativa de Moodle con sus IDs exactos de criterios y niveles
 * para que el LLM pueda devolver `rubric_fillings` compatibles con `mod_assign_save_grade`.
 */
export function formatMoodleRubricForPrompt(rubric: MoodleNativeRubric): string {
  const lines: string[] = [`RÚBRICA NATIVA DE MOODLE: ${rubric.name}`];
  if (rubric.description) {
    lines.push(rubric.description);
  }
  for (const c of rubric.criteria) {
    lines.push(`- Criterio [criterion_id=${c.id}]: ${c.description}`);
    for (const l of c.levels) {
      lines.push(`    • Nivel [level_id=${l.id}] (${l.score} pts): ${l.definition}`);
    }
  }
  return lines.join('\n');
}

/**
 * Normaliza y valida los `rubric_fillings` devueltos por el LLM.
 * Garantiza exactamente 1 nivel válido por cada criterio de la rúbrica
 * (requisito estricto de Moodle en `advancedgradingdata`).
 */
export function resolveRubricFillings(
  rubric: MoodleNativeRubric,
  rawFillings: unknown,
  fallbackGradeRatio = 0.5
): MoodleRubricFilling[] {
  const byCriterion = new Map<number, { levelId: number; remark: string }>();

  if (Array.isArray(rawFillings)) {
    for (const item of rawFillings) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const criterionId = Number(obj.criterion_id ?? obj.criterionId);
      const levelId = Number(obj.level_id ?? obj.levelId);
      const remark = typeof obj.remark === 'string' ? obj.remark.trim() : '';
      if (!Number.isNaN(criterionId) && !Number.isNaN(levelId)) {
        byCriterion.set(criterionId, { levelId, remark });
      }
    }
  }

  return rubric.criteria.map((criterion) => {
    const candidate = byCriterion.get(criterion.id);
    const validLevel = candidate
      ? criterion.levels.find((l) => l.id === candidate.levelId)
      : undefined;

    if (validLevel) {
      return {
        criterionId: criterion.id,
        levelId: validLevel.id,
        remark: candidate?.remark || '',
      };
    }

    return {
      criterionId: criterion.id,
      levelId: pickClosestLevel(criterion, fallbackGradeRatio),
      remark: candidate?.remark || '',
    };
  });
}

/**
 * Calcula la nota equivalente sobre `maxGrade` a partir de los niveles seleccionados,
 * siguiendo la fórmula estándar de Moodle para rúbricas.
 */
export function calculateRubricGrade(
  rubric: MoodleNativeRubric,
  fillings: MoodleRubricFilling[],
  maxGrade: number
): number {
  let minPossible = 0;
  let maxPossible = 0;
  let earned = 0;

  const fillingMap = new Map(fillings.map((f) => [f.criterionId, f.levelId]));

  for (const criterion of rubric.criteria) {
    const scores = criterion.levels.map((l) => l.score);
    const cMin = Math.min(...scores);
    const cMax = Math.max(...scores);
    minPossible += cMin;
    maxPossible += cMax;

    const selectedId = fillingMap.get(criterion.id);
    const level = criterion.levels.find((l) => l.id === selectedId);
    earned += level ? level.score : cMin;
  }

  let ratio = 0;
  if (maxPossible > minPossible) {
    ratio = (earned - minPossible) / (maxPossible - minPossible);
  } else if (maxPossible > 0) {
    ratio = earned / maxPossible;
  }

  const scaled = Math.min(maxGrade, Math.max(0, ratio * maxGrade));
  return Math.round(scaled * 100) / 100;
}

export interface GradePersistenceCheckResult {
  persistedUserIds: Set<number>;
  unpersistedCount: number;
  warning: string | null;
}

/**
 * Detecta antes de publicar si la tarea de Moodle no usa calificación numérica
 * directa (`grade === 0` = Sin calificación, `grade < 0` = Escala).
 */
export function getAssignmentGradingWarning(
  rawGrade: number | undefined,
  options?: { markingWorkflow?: number; markingAllocation?: number }
): string | undefined {
  if (rawGrade === 0) {
    return tr('grading.warnNoGrade');
  }
  if (typeof rawGrade === 'number' && rawGrade < 0) {
    return tr('grading.warnScale');
  }
  if (options?.markingWorkflow === 1 || options?.markingAllocation === 1) {
    return tr('grading.warnMarkingWorkflow');
  }
  return undefined;
}

/**
 * Verifica tras `mod_assign_save_grade` si Moodle realmente guardó una nota >= 0.
 * En tareas con rúbrica/guía nativa de Moodle usando el servicio `moodle_mobile_app`,
 * Moodle responde 200 OK y guarda el feedback, pero descarta la nota numérica (-1).
 */
export async function verifyPublishedGradesInMoodle(
  getAssignmentGradesFn: (assignmentId: number) => Promise<Array<{ userid: number; grade: string | number }>>,
  assignmentId: number,
  userIds: number[]
): Promise<GradePersistenceCheckResult> {
  const uniqueUserIds = Array.from(new Set(userIds));
  if (uniqueUserIds.length === 0) {
    return { persistedUserIds: new Set(), unpersistedCount: 0, warning: null };
  }

  try {
    const grades = await getAssignmentGradesFn(assignmentId);
    const persistedUserIds = new Set(
      grades
        .filter((g) => {
          const val = parseFloat(String(g.grade));
          return !Number.isNaN(val) && val >= 0;
        })
        .map((g) => g.userid)
    );

    const unpersistedCount = uniqueUserIds.filter((uid) => !persistedUserIds.has(uid)).length;
    if (unpersistedCount === 0) {
      return { persistedUserIds, unpersistedCount: 0, warning: null };
    }

    return {
      persistedUserIds,
      unpersistedCount,
      warning: tr('grading.warnNumericDiscarded', { count: unpersistedCount }),
    };
  } catch {
    return { persistedUserIds: new Set(uniqueUserIds), unpersistedCount: 0, warning: null };
  }
}
