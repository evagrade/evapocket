import { tr } from '../../i18n';
import type { GradingConfidence, RubricCriterionScore } from './GradingDraftStore';

export interface GradingValidationInput {
  grade: number;
  maxGrade: number;
  confidence: GradingConfidence;
  criteriaBreakdown?: RubricCriterionScore[];
  expectedCriteriaCount?: number;
  isNativeRubric?: boolean;
  hasPartialReadability?: boolean;
  hasTruncatedContent?: boolean;
  hasImagesWithoutVision?: boolean;
}

export interface GradingValidationResult {
  grade: number;
  confidence: GradingConfidence;
  warnings: string[];
  gradeAdjustedFromRubric: boolean;
}

const CONFIDENCE_RANK: Record<GradingConfidence, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

function capConfidence(current: GradingConfidence, cap: GradingConfidence): GradingConfidence {
  return CONFIDENCE_RANK[current] <= CONFIDENCE_RANK[cap] ? current : cap;
}

function roundTwo(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Estima cuántos criterios tiene una rúbrica textual (p. ej. generada por RubricStore
 * con líneas numeradas `1. ...` o viñetas `- ...`). Devuelve `undefined` si es texto libre.
 */
export function estimateRubricCriteriaCount(rubricText?: string): number | undefined {
  if (!rubricText?.trim()) return undefined;
  const lines = rubricText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^(?:[-*•]|\d+[.)])\s+\S/.test(l));
  return lines.length >= 2 ? lines.length : undefined;
}

/**
 * Validación determinista (0 tokens) de una evaluación generada por el LLM:
 * - Comprueba el cuadre aritmético entre `criteriaBreakdown` y `grade` (recalcula si diverge).
 * - Comprueba la cobertura de criterios evaluados frente a la rúbrica.
 * - Aplica techos de confianza objetivos ante lectura parcial, truncado o imágenes sin visión.
 */
export function validateGradingResult(input: GradingValidationInput): GradingValidationResult {
  const {
    maxGrade,
    criteriaBreakdown,
    expectedCriteriaCount,
    isNativeRubric = false,
    hasPartialReadability = false,
    hasTruncatedContent = false,
    hasImagesWithoutVision = false,
  } = input;

  let grade = roundTwo(Math.min(maxGrade, Math.max(0, input.grade)));
  let confidence: GradingConfidence = input.confidence;
  const warnings: string[] = [];
  let gradeAdjustedFromRubric = false;

  // 1. Cuadre aritmético de la rúbrica (solo cuando no es rúbrica nativa, que ya calcula la nota)
  if (!isNativeRubric && criteriaBreakdown && criteriaBreakdown.length > 0 && maxGrade > 0) {
    const criteriaSum = roundTwo(criteriaBreakdown.reduce((acc, c) => acc + c.points, 0));
    const criteriaMaxSum = roundTwo(criteriaBreakdown.reduce((acc, c) => acc + c.maxPoints, 0));

    if (criteriaMaxSum > 0 && Math.abs(criteriaMaxSum - maxGrade) <= 0.5) {
      const diff = Math.abs(criteriaSum - grade);
      if (diff > 0.25) {
        const adjusted = roundTwo(Math.min(maxGrade, Math.max(0, criteriaSum)));
        warnings.push(
          tr('grading.valGradeAdjusted', {
            from: String(grade),
            to: String(adjusted),
          })
        );
        grade = adjusted;
        gradeAdjustedFromRubric = true;
        confidence = capConfidence(confidence, diff >= 1.5 ? 'low' : 'medium');
      }
    } else if (criteriaMaxSum > 0) {
      const scaled = roundTwo((criteriaSum / criteriaMaxSum) * maxGrade);
      const diff = Math.abs(scaled - grade);
      if (diff > 0.5) {
        warnings.push(
          tr('grading.valRubricScaleMismatch', {
            sum: `${criteriaSum}/${criteriaMaxSum}`,
            grade: `${grade}/${maxGrade}`,
          })
        );
        confidence = capConfidence(confidence, 'medium');
      }
    }
  }

  // 2. Cobertura de criterios de la rúbrica
  if (
    expectedCriteriaCount &&
    expectedCriteriaCount > 0 &&
    criteriaBreakdown &&
    criteriaBreakdown.length > 0 &&
    criteriaBreakdown.length < expectedCriteriaCount
  ) {
    warnings.push(
      tr('grading.valMissingCriteria', {
        evaluated: String(criteriaBreakdown.length),
        expected: String(expectedCriteriaCount),
      })
    );
    const missingHalfOrMore = criteriaBreakdown.length * 2 <= expectedCriteriaCount;
    confidence = capConfidence(confidence, missingHalfOrMore ? 'low' : 'medium');
  }

  // 3. Techo de confianza por calidad de lectura de la entrega
  if (hasImagesWithoutVision) {
    warnings.push(tr('grading.valImagesNoVision'));
    confidence = capConfidence(confidence, 'low');
  }
  if (hasPartialReadability) {
    warnings.push(tr('grading.valPartialReadability'));
    confidence = capConfidence(confidence, 'medium');
  }
  if (hasTruncatedContent) {
    warnings.push(tr('grading.valTruncatedContent'));
    confidence = capConfidence(confidence, 'medium');
  }

  return {
    grade,
    confidence,
    warnings,
    gradeAdjustedFromRubric,
  };
}

export interface DoubleGradingReconciliationResult {
  grade: number;
  confidence: GradingConfidence;
  warnings: string[];
  needsManualReview: boolean;
  discrepancy: number;
}

/**
 * Contrasta dos evaluaciones independientes de la misma entrega:
 * - Si discrepan más del umbral (máx. entre 0.75 y 10% de maxGrade), marca `needsManualReview`
 *   y rebaja la confianza a `low` con aviso explícito de ambas notas.
 * - Si coinciden dentro del umbral, promedia las notas y conserva la confianza.
 */
export function reconcileDoubleGrading(
  first: Pick<GradingValidationResult, 'grade' | 'confidence' | 'warnings'>,
  second: Pick<GradingValidationResult, 'grade' | 'confidence' | 'warnings'>,
  maxGrade: number
): DoubleGradingReconciliationResult {
  const discrepancy = roundTwo(Math.abs(first.grade - second.grade));
  const threshold = Math.max(0.75, roundTwo(maxGrade * 0.1));
  const avgGrade = roundTwo(
    Math.min(maxGrade, Math.max(0, (first.grade + second.grade) / 2))
  );
  const warnings = [...first.warnings];

  if (discrepancy > threshold) {
    warnings.push(
      tr('grading.valDoubleCheckDiscrepancy', {
        first: String(first.grade),
        second: String(second.grade),
      })
    );
    return {
      grade: avgGrade,
      confidence: 'low',
      warnings,
      needsManualReview: true,
      discrepancy,
    };
  }

  const nextConfidence: GradingConfidence =
    first.confidence === 'low' && second.confidence !== 'low' ? 'medium' : first.confidence;

  return {
    grade: avgGrade,
    confidence: nextConfidence,
    warnings,
    needsManualReview: false,
    discrepancy,
  };
}
