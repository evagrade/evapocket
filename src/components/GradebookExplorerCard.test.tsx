import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GradebookExplorerCard } from './GradebookExplorerCard';
import type { GradebookExplorerAttachment } from '../types/conversation';

const SAMPLE_EXPLORER: GradebookExplorerAttachment = {
  courseId: 385143,
  courseName: '3º ESO PIAR',
  totalStudents: 2,
  categories: [
    {
      id: 'course_total',
      name: 'Total del curso',
      isCourseTotal: true,
      averageOn10: 6.5,
      passRatePct: 50,
      gradedStudentsCount: 2,
      atRiskCount: 1,
      students: [
        {
          userId: 1,
          studentName: 'Ana López',
          scoreOn10: 9,
          items: [{ id: 10, name: 'Práctica 1', grade: 9, maxGrade: 10, scoreOn10: 9 }],
        },
        {
          userId: 2,
          studentName: 'Bruno Pérez',
          scoreOn10: 4,
          items: [{ id: 10, name: 'Práctica 1', grade: 4, maxGrade: 10, scoreOn10: 4 }],
        },
      ],
    },
    {
      id: 'cat_10',
      name: '1ª Evaluación',
      depth: 1,
      weight: 33.33,
      aggregation: 'Media ponderada',
      averageOn10: 8,
      passRatePct: 100,
      gradedStudentsCount: 2,
      atRiskCount: 0,
      students: [
        {
          userId: 1,
          studentName: 'Ana López',
          scoreOn10: 9,
          items: [{ id: 10, name: 'Práctica 1', grade: 9, maxGrade: 10, scoreOn10: 9 }],
        },
        {
          userId: 2,
          studentName: 'Bruno Pérez',
          scoreOn10: 7,
          items: [{ id: 10, name: 'Práctica 1', grade: 7, maxGrade: 10, scoreOn10: 7 }],
        },
      ],
    },
  ],
};

describe('GradebookExplorerCard', () => {
  it('permite cambiar de categoría, filtrar alumnado en riesgo y desplegar notas por alumno', () => {
    const onSend = vi.fn();
    render(<GradebookExplorerCard explorer={SAMPLE_EXPLORER} onSendPrompt={onSend} />);

    // En Total del curso, filtrar Solo riesgo (1) muestra solo a Bruno Pérez
    fireEvent.click(screen.getByRole('button', { name: /Solo riesgo \(1\)/i }));
    expect(screen.getByText('Bruno Pérez')).toBeInTheDocument();
    expect(screen.queryByText('Ana López')).not.toBeInTheDocument();

    // Desplegar desglose de Bruno
    fireEvent.click(screen.getByRole('button', { name: /Bruno Pérez/i }));
    expect(screen.getByText('Práctica 1')).toBeInTheDocument();
    expect(screen.getByText('4/10')).toBeInTheDocument();

    // Cambiar a 1ª Evaluación actualiza estadísticas, muestra agregación y peso
    fireEvent.click(screen.getByRole('tab', { name: /1ª Evaluación/i }));
    expect(screen.getByText('Media 8.0/10')).toBeInTheDocument();
    expect(screen.getByText('Aprobados 100%')).toBeInTheDocument();
    expect(screen.getByText('⚙️ Media ponderada')).toBeInTheDocument();
    expect(screen.getByText('33.33%')).toBeInTheDocument();
    expect(screen.getByText('Ana López')).toBeInTheDocument();
  });
});
