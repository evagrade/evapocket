import { describe, it, expect, afterEach } from 'vitest';
import { setCurrentLanguage } from '../../i18n';
import {
  formatMoodleRubricForPrompt,
  resolveRubricFillings,
  calculateRubricGrade,
  getAssignmentGradingWarning,
  verifyPublishedGradesInMoodle,
} from './moodleRubric';
import type { MoodleNativeRubric } from '../../types/moodle';

const sampleRubric: MoodleNativeRubric = {
  definitionId: 10,
  name: 'Rúbrica Memory poem',
  criteria: [
    {
      id: 1,
      description: 'Pronunciación',
      levels: [
        { id: 11, score: 0, definition: 'Deficiente' },
        { id: 12, score: 2.5, definition: 'Correcta' },
        { id: 13, score: 5, definition: 'Excelente' },
      ],
    },
    {
      id: 2,
      description: 'Memorización',
      levels: [
        { id: 21, score: 0, definition: 'Lee todo' },
        { id: 22, score: 2.5, definition: 'Con dudas' },
        { id: 23, score: 5, definition: 'Fluida' },
      ],
    },
  ],
};

describe('moodleRubric helpers', () => {
  it('formatea criterios y niveles con sus IDs exactos para el prompt', () => {
    const text = formatMoodleRubricForPrompt(sampleRubric);
    expect(text).toContain('RÚBRICA NATIVA DE MOODLE: Rúbrica Memory poem');
    expect(text).toContain('criterion_id=1');
    expect(text).toContain('level_id=13');
    expect(text).toContain('Memorización');
  });

  it('valida niveles del LLM y rellena criterios faltantes con el nivel más cercano', () => {
    const fillings = resolveRubricFillings(
      sampleRubric,
      [
        { criterion_id: 1, level_id: 13, remark: 'Muy clara' },
        { criterion_id: 2, level_id: 9999, remark: 'ID inválido' },
      ],
      0.5
    );

    expect(fillings).toEqual([
      { criterionId: 1, levelId: 13, remark: 'Muy clara' },
      { criterionId: 2, levelId: 22, remark: 'ID inválido' },
    ]);
  });

  it('calcula la nota escalada sobre maxGrade según los niveles elegidos', () => {
    const fillings = [
      { criterionId: 1, levelId: 13, remark: '' }, // 5
      { criterionId: 2, levelId: 22, remark: '' }, // 2.5
    ];

    expect(calculateRubricGrade(sampleRubric, fillings, 10)).toBe(7.5);
    expect(calculateRubricGrade(sampleRubric, fillings, 100)).toBe(75);
  });

  it('verifyPublishedGradesInMoodle detecta cuando Moodle descarta la nota (-1) en tareas con rúbrica', async () => {
    const res = await verifyPublishedGradesInMoodle(
      async () => [
        { userid: 1, grade: '-1.00000' },
        { userid: 2, grade: '-1.00000' },
      ],
      146,
      [1, 2, 3]
    );

    expect(res.unpersistedCount).toBe(3);
    expect(res.warning).toContain('descartó la nota numérica en 3 entrega(s)');
    expect(res.warning).toContain('Calificación simple directa');
  });

  it('getAssignmentGradingWarning avisa para tareas sin calificación, con escala o con flujo de trabajo', () => {
    expect(getAssignmentGradingWarning(0)).toContain('Sin calificación');
    expect(getAssignmentGradingWarning(-2)).toContain('Escala');
    expect(getAssignmentGradingWarning(100, { markingWorkflow: 1 })).toContain('Flujo de trabajo');
    expect(getAssignmentGradingWarning(10)).toBeUndefined();
    expect(getAssignmentGradingWarning(undefined)).toBeUndefined();
  });

  it('verifyPublishedGradesInMoodle devuelve null si todas las notas >= 0 quedaron guardadas', async () => {
    const res = await verifyPublishedGradesInMoodle(
      async () => [
        { userid: 1, grade: '8.50000' },
        { userid: 2, grade: '0.00000' },
      ],
      146,
      [1, 2]
    );

    expect(res.unpersistedCount).toBe(0);
    expect(res.warning).toBeNull();
  });

  it('devuelve el aviso de nota descartada en inglés mencionando workflow/evaluadores cuando el idioma es en', async () => {
    setCurrentLanguage('en');
    const res = await verifyPublishedGradesInMoodle(
      async () => [{ userid: 1, grade: '-1.00000' }],
      145,
      [1]
    );

    expect(res.unpersistedCount).toBe(1);
    expect(res.warning).toContain('discarded the numeric grade for 1 submission(s)');
    expect(res.warning).toContain('Marking workflow');
  });

  afterEach(() => {
    setCurrentLanguage('es');
  });
});
