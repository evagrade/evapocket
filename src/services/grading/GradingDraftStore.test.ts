import { describe, it, expect, beforeEach } from 'vitest';
import { GradingDraftStore } from './GradingDraftStore';

describe('GradingDraftStore', () => {
  beforeEach(() => {
    GradingDraftStore.setActiveProfile(null);
    GradingDraftStore.clearAll();
  });

  it('guarda, recupera, actualiza y lista borradores por tarea', () => {
    GradingDraftStore.saveDraft({
      assignmentId: 500,
      courseId: 385143,
      assignmentName: 'Práctica Python 1',
      userId: 11,
      studentName: 'Lucía García',
      grade: 8.5,
      maxGrade: 10,
      feedback: 'Buen trabajo con el bucle.',
      confidence: 'high',
      status: 'draft',
    });

    const loaded = GradingDraftStore.getDraft(500, 11);
    expect(loaded?.grade).toBe(8.5);
    expect(loaded?.status).toBe('draft');

    const updated = GradingDraftStore.updateDraft(500, 11, {
      grade: 9,
      feedback: 'Excelente trabajo con el bucle.',
    });
    expect(updated?.grade).toBe(9);
    expect(GradingDraftStore.getDraft(500, 11)?.feedback).toContain('Excelente');

    const summary = GradingDraftStore.listDraftAssignments();
    expect(summary).toHaveLength(1);
    expect(summary[0].assignmentId).toBe(500);
    expect(summary[0].draftCount).toBe(1);
  });

  it('elimina un borrador concreto y limpia la tarea si queda vacía', () => {
    GradingDraftStore.saveDraft({
      assignmentId: 501,
      userId: 22,
      studentName: 'Marc',
      grade: 7,
      maxGrade: 10,
      feedback: 'Bien',
      status: 'draft',
    });

    expect(GradingDraftStore.deleteDraft(501, 22)).toBe(true);
    expect(GradingDraftStore.getDrafts(501)).toHaveLength(0);
    expect(GradingDraftStore.listDraftAssignments()).toHaveLength(0);
  });

  it('aísla los borradores por perfil/sitio Moodle sin mezclarlos entre sitios', () => {
    GradingDraftStore.setActiveProfile('moodle-aules');
    GradingDraftStore.clearAll();
    GradingDraftStore.saveDraft({
      assignmentId: 146,
      assignmentName: 'Actividad Aules',
      userId: 1,
      studentName: 'Alumno Aules',
      grade: 9,
      maxGrade: 10,
      feedback: 'Muy bien',
      status: 'draft',
    });

    GradingDraftStore.setActiveProfile('moodle-demo');
    GradingDraftStore.clearAll();
    expect(GradingDraftStore.listDraftAssignments()).toHaveLength(0);

    GradingDraftStore.saveDraft({
      assignmentId: 146,
      assignmentName: 'Memory poem',
      userId: 2,
      studentName: 'Joshua Knight',
      grade: 7,
      maxGrade: 10,
      feedback: 'Good poem',
      status: 'draft',
    });

    expect(GradingDraftStore.listDraftAssignments()).toHaveLength(1);
    expect(GradingDraftStore.listDraftAssignments()[0].assignmentName).toBe('Memory poem');

    GradingDraftStore.setActiveProfile('moodle-aules');
    expect(GradingDraftStore.listDraftAssignments()).toHaveLength(1);
    expect(GradingDraftStore.listDraftAssignments()[0].assignmentName).toBe('Actividad Aules');

    GradingDraftStore.setActiveProfile(null);
  });

  it('filtra listDraftAssignments por courseId cuando se indica un curso activo', () => {
    GradingDraftStore.saveDraft({
      assignmentId: 601,
      courseId: 10,
      assignmentName: 'Tarea Curso 10',
      userId: 1,
      studentName: 'Ana',
      grade: 8,
      maxGrade: 10,
      feedback: 'Bien',
      status: 'draft',
    });
    GradingDraftStore.saveDraft({
      assignmentId: 602,
      courseId: 20,
      assignmentName: 'Tarea Curso 20',
      userId: 2,
      studentName: 'Luis',
      grade: 7,
      maxGrade: 10,
      feedback: 'Correcto',
      status: 'draft',
    });

    expect(GradingDraftStore.listDraftAssignments()).toHaveLength(2);
    expect(GradingDraftStore.listDraftAssignments(10).map((g) => g.assignmentId)).toEqual([601]);
    expect(GradingDraftStore.listDraftAssignments(20).map((g) => g.assignmentId)).toEqual([602]);
    expect(GradingDraftStore.listDraftAssignments(99)).toEqual([]);
  });
});
