import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CoursePlanCard } from './CoursePlanCard';
import type { PendingCourseBlueprint } from '../types/courseBlueprint';

const sampleBlueprint: PendingCourseBlueprint = {
  id: 'bp-1',
  courseId: 10,
  courseName: '4º ESO DIG',
  title: '2ª Evaluación: Web',
  courseFormat: 'weeks',
  defaultVisible: false,
  status: 'pending',
  sections: [
    {
      tempId: 's1',
      mode: 'edit',
      targetSectionNumber: 1,
      title: 'Semana 1: HTML5',
      visible: false,
      enabled: true,
      items: [
        {
          tempId: 's1-i1',
          kind: 'page',
          title: 'Guía HTML5',
          brief: 'Estructura básica',
          visible: false,
          enabled: true,
        },
        {
          tempId: 's1-i2',
          kind: 'assignment',
          title: 'Práctica 1',
          brief: 'Primera web',
          dueDateIso: '2026-09-11T23:55',
          maxGrade: 10,
          visible: false,
          enabled: true,
        },
      ],
    },
    {
      tempId: 's2',
      mode: 'edit',
      targetSectionNumber: 2,
      title: 'Semana 2: CSS3',
      visible: false,
      enabled: true,
      items: [
        {
          tempId: 's2-i1',
          kind: 'page',
          title: 'Guía CSS3',
          brief: 'Selectores',
          visible: false,
          enabled: true,
        },
      ],
    },
  ],
};

describe('CoursePlanCard', () => {
  it('permite desmarcar semanas para construcción incremental, editar títulos y pulsar Construir', () => {
    const onBuild = vi.fn().mockResolvedValue(undefined);
    render(
      <CoursePlanCard
        blueprint={sampleBlueprint}
        canPublishDirectly
        onBuild={onBuild}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/Plan de curso para Moodle/i)).toBeInTheDocument();
    expect(screen.getByText(/Semanal/i)).toBeInTheDocument();

    // Desmarcar Semana 2 para construir solo Semana 1 hoy
    fireEvent.click(screen.getByLabelText('Semana 2: CSS3'));

    fireEvent.click(screen.getByRole('button', { name: /Construir en Moodle/i }));

    expect(onBuild).toHaveBeenCalledTimes(1);
    const passed = onBuild.mock.calls[0][1] as PendingCourseBlueprint;
    expect(passed.sections[0].enabled).toBe(true);
    expect(passed.sections[1].enabled).toBe(false);
  });
});
