import { describe, it, expect } from 'vitest';
import {
  estimateRubricCriteriaCount,
  reconcileDoubleGrading,
  validateGradingResult,
} from './GradingValidation';

describe('GradingValidation', () => {
  it('mantiene nota y confianza alta cuando los criterios cuadran exactamente', () => {
    const res = validateGradingResult({
      grade: 8.5,
      maxGrade: 10,
      confidence: 'high',
      expectedCriteriaCount: 2,
      criteriaBreakdown: [
        { criterion: 'Estructura', points: 4, maxPoints: 4 },
        { criterion: 'Contenido', points: 4.5, maxPoints: 6 },
      ],
    });

    expect(res.grade).toBe(8.5);
    expect(res.confidence).toBe('high');
    expect(res.gradeAdjustedFromRubric).toBe(false);
    expect(res.warnings).toEqual([]);
  });

  it('recalcula la nota y rebaja la confianza cuando la suma de criterios diverge de grade', () => {
    const res = validateGradingResult({
      grade: 9,
      maxGrade: 10,
      confidence: 'high',
      criteriaBreakdown: [
        { criterion: 'Métrica', points: 3, maxPoints: 5 },
        { criterion: 'Originalidad', points: 3.5, maxPoints: 5 },
      ],
    });

    expect(res.grade).toBe(6.5);
    expect(res.gradeAdjustedFromRubric).toBe(true);
    expect(res.confidence).toBe('low'); // diferencia de 2.5 >= 1.5
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain('9');
    expect(res.warnings[0]).toContain('6.5');
  });

  it('avisa y rebaja la confianza si faltan criterios evaluados', () => {
    const res = validateGradingResult({
      grade: 4,
      maxGrade: 10,
      confidence: 'high',
      expectedCriteriaCount: 4,
      criteriaBreakdown: [
        { criterion: 'Criterio 1', points: 2, maxPoints: 5 },
        { criterion: 'Criterio 2', points: 2, maxPoints: 5 },
      ],
    });

    expect(res.confidence).toBe('low');
    expect(res.warnings.some((w) => w.includes('2/4'))).toBe(true);
  });

  it('aplica techos de confianza ante lectura parcial, truncado o imágenes sin visión', () => {
    const partial = validateGradingResult({
      grade: 7,
      maxGrade: 10,
      confidence: 'high',
      hasPartialReadability: true,
      hasTruncatedContent: true,
    });
    expect(partial.confidence).toBe('medium');
    expect(partial.warnings).toHaveLength(2);

    const noVision = validateGradingResult({
      grade: 8,
      maxGrade: 10,
      confidence: 'high',
      hasImagesWithoutVision: true,
    });
    expect(noVision.confidence).toBe('low');
    expect(noVision.warnings).toHaveLength(1);
  });

  it('estima correctamente el número de criterios en rúbricas numeradas o con viñetas', () => {
    expect(
      estimateRubricCriteriaCount('1. Métrica (40%)\n2. Rima (30%)\n3. Originalidad (30%)')
    ).toBe(3);
    expect(estimateRubricCriteriaCount('- A\n- B')).toBe(2);
    expect(estimateRubricCriteriaCount('Evalúa de forma general el texto.')).toBeUndefined();
  });

  it('reconcileDoubleGrading promedia sin alertas cuando hay consenso y marca revisión manual si discrepan', () => {
    const consensus = reconcileDoubleGrading(
      { grade: 8, confidence: 'low', warnings: [] },
      { grade: 8.5, confidence: 'high', warnings: [] },
      10
    );
    expect(consensus.grade).toBe(8.25);
    expect(consensus.needsManualReview).toBe(false);
    expect(consensus.confidence).toBe('medium');
    expect(consensus.warnings).toEqual([]);

    const conflict = reconcileDoubleGrading(
      { grade: 8.5, confidence: 'high', warnings: [] },
      { grade: 5.5, confidence: 'high', warnings: [] },
      10
    );
    expect(conflict.grade).toBe(7);
    expect(conflict.needsManualReview).toBe(true);
    expect(conflict.confidence).toBe('low');
    expect(conflict.warnings.some((w) => w.includes('8.5') && w.includes('5.5'))).toBe(true);
  });
});
