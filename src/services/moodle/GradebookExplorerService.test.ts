import { describe, it, expect } from 'vitest';
import { buildGradebookExplorer } from './GradebookExplorerService';

describe('GradebookExplorerService', () => {
  it('agrupa notas por total del curso y por categoría con medias, aprobados y desglose por alumno', () => {
    const explorer = buildGradebookExplorer({
      courseId: 385143,
      courseName: '3º ESO PIAR',
      usergrades: [
        {
          userid: 1,
          userfullname: 'Ana López',
          gradeitems: [
            { id: 101, itemname: 'Práctica 1', itemtype: 'mod', graderaw: 8, grademax: 10, categoryid: 10 } as never,
            { id: 102, itemname: 'Total de la categoría 1ª Evaluación', itemtype: 'category', graderaw: 8, grademax: 10, iteminstance: 10 } as never,
            { id: 103, itemname: 'Total del curso', itemtype: 'course', graderaw: 8, grademax: 10 } as never,
          ],
        },
        {
          userid: 2,
          userfullname: 'Bruno Pérez',
          gradeitems: [
            { id: 101, itemname: 'Práctica 1', itemtype: 'mod', graderaw: 4, grademax: 10, categoryid: 10 } as never,
            { id: 102, itemname: 'Total de la categoría 1ª Evaluación', itemtype: 'category', graderaw: 4, grademax: 10, iteminstance: 10 } as never,
            { id: 103, itemname: 'Total del curso', itemtype: 'course', graderaw: 4, grademax: 10 } as never,
          ],
        },
      ],
    });

    expect(explorer.totalStudents).toBe(2);
    expect(explorer.categories.map((c) => c.name)).toEqual(['Total del curso', '1ª Evaluación']);

    const eval1 = explorer.categories[1];
    expect(eval1.averageOn10).toBe(6);
    expect(eval1.passRatePct).toBe(50);
    expect(eval1.atRiskCount).toBe(1);
    expect(eval1.students[0].items).toHaveLength(1);
    expect(eval1.students[0].items[0].name).toBe('Práctica 1');
  });

  it('conserva jerarquía, pesos y agregación del árbol HTML y nunca muestra IDs internos', () => {
    const explorer = buildGradebookExplorer({
      courseId: 385141,
      courseName: 'TRDR 1º ESO',
      treeCategories: [
        { id: '462469', name: 'Todos', parentId: null, depth: 0, aggregation: 'Media ponderada', isCourseRoot: true },
        { id: '462495', name: '1ª Avaluació', parentId: '462469', depth: 1, aggregation: 'Media ponderada', weight: 33.33 },
        { id: '462498', name: 'Retos y SdA (90%)', parentId: '462495', depth: 2, aggregation: 'Natural (Suma)', weight: 90 },
      ],
      usergrades: [
        {
          userid: 1,
          userfullname: 'Ana López',
          gradeitems: [
            { id: 101, itemname: '', itemtype: 'category', graderaw: 8, grademax: 10, iteminstance: 462495 } as never,
            { id: 102, itemname: '', itemtype: 'category', graderaw: 9, grademax: 10, iteminstance: 462498 } as never,
            { id: 103, itemname: null, itemtype: 'category', graderaw: 7, grademax: 10, iteminstance: 999999 } as never,
          ],
        },
      ],
    });

    expect(explorer.categories.map((c) => ({ name: c.name, depth: c.depth, agg: c.aggregation, weight: c.weight }))).toEqual([
      { name: 'Total del curso', depth: 0, agg: 'Media ponderada', weight: undefined },
      { name: '1ª Avaluació', depth: 1, agg: 'Media ponderada', weight: 33.33 },
      { name: 'Retos y SdA (90%)', depth: 2, agg: 'Natural (Suma)', weight: 90 },
      { name: 'Categoría 1', depth: 1, agg: undefined, weight: undefined },
    ]);
  });

  it('cruza categorías por gradeItemId sin duplicarlas y muestra las notas reales de cada alumno', () => {
    const explorer = buildGradebookExplorer({
      courseId: 385141,
      courseName: 'TRDR 1º ESO',
      treeCategories: [
        { id: '462469', name: 'Todos', parentId: null, depth: 0, aggregation: 'Media ponderada', isCourseRoot: true },
        { id: '462495', gradeItemId: '9001', name: '1ª Evaluación', parentId: '462469', depth: 1, aggregation: 'Media ponderada', weight: 33.33 },
      ],
      usergrades: [
        {
          userid: 1,
          userfullname: 'Ana López',
          gradeitems: [
            { id: 9001, itemname: '', itemtype: 'category', graderaw: 8.5, grademax: 10 } as never,
          ],
        },
      ],
    });

    expect(explorer.categories).toHaveLength(2);
    expect(explorer.categories[1].name).toBe('1ª Evaluación');
    expect(explorer.categories[1].averageOn10).toBe(8.5);
    expect(explorer.categories[1].students[0].scoreOn10).toBe(8.5);
  });
});
