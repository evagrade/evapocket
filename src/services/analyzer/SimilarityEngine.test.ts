import { describe, it, expect } from 'vitest';
import {
  normalizeCode,
  calculateJaccardSimilarity,
  compareTwoSubmissions,
  analyzeCohortSimilarity,
} from './SimilarityEngine';
import type { ScratchAnalysis } from './SubmissionAnalyzer';

describe('SimilarityEngine', () => {
  it('detecta código Python idéntico aunque cambien comentarios y espacios', () => {
    const codeA = '# Hecho por Ana\ndef suma(a, b):\n    return a + b\n';
    const codeB = '# Hecho por Luis\ndef suma(a, b): # sumar\n\n  return a + b\n';

    expect(normalizeCode(codeA, 'py')).toBe(normalizeCode(codeB, 'py'));

    const cmp = compareTwoSubmissions(
      { studentId: 1, studentName: 'Ana', filename: 'ej1.py', text: codeA },
      { studentId: 2, studentName: 'Luis', filename: 'ej1.py', text: codeB }
    );
    expect(cmp.similarity).toBe(1);
    expect(cmp.matchType).toBe('identical_code_normalized');
  });

  it('calcula similitud Jaccard alta para textos copiados y baja para textos distintos', () => {
    const high = calculateJaccardSimilarity(
      'La memoria RAM almacena los datos temporales de los programas en ejecución.',
      'La memoria RAM almacena los datos temporales de los programas en ejecucion'
    );
    const low = calculateJaccardSimilarity(
      'La memoria RAM almacena datos temporales.',
      'El protocolo TCP divide los paquetes de red.'
    );
    expect(high).toBe(1);
    expect(low).toBeLessThan(0.2);
  });

  it('detecta similitud estructural entre proyectos Scratch .sb3', () => {
    const scratchA: ScratchAnalysis = {
      isScratch: true,
      totalBlocks: 20,
      totalSprites: 2,
      sprites: ['Gato', 'Manzana'],
      variables: ['puntos'],
      blockCategories: { event: 2, control: 6, motion: 10, sensing: 2 },
      keyBlocks: ['Bandera verde (al inicio)'],
      summary: '',
    };
    const scratchB: ScratchAnalysis = { ...scratchA };

    const report = analyzeCohortSimilarity(
      [
        { studentId: 1, studentName: 'Ana', filename: 'juego.sb3', scratchAnalysis: scratchA },
        { studentId: 2, studentName: 'Luis', filename: 'juego2.sb3', scratchAnalysis: scratchB },
      ],
      0.85
    );

    expect(report.flaggedCount).toBe(1);
    expect(report.flaggedPairs[0].percentage).toBe(100);
    expect(report.flaggedPairs[0].matchType).toBe('high_scratch_structure');
  });
});
