import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GradeApprovalCard } from './GradeApprovalCard';
import type { PendingGradeApproval } from '../services/grading/GradingDraftStore';

const sampleApproval: PendingGradeApproval = {
  id: 'app-1',
  assignmentId: 300,
  assignmentName: 'Práctica Calc',
  status: 'pending',
  items: [
    {
      assignmentId: 300,
      userId: 1,
      studentName: 'Ana López',
      grade: 8,
      maxGrade: 10,
      feedback: 'Muy bien.',
    },
    {
      assignmentId: 300,
      userId: 2,
      studentName: 'Luis Pérez',
      grade: 6.5,
      maxGrade: 10,
      feedback: 'Faltan fórmulas.',
    },
  ],
};

describe('GradeApprovalCard', () => {
  it('permite editar nota, desmarcar alumnos y aprobar solo los seleccionados', () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();

    render(
      <GradeApprovalCard
        approval={sampleApproval}
        onApprove={onApprove}
        onCancel={onCancel}
      />
    );

    // Editar nota de Ana a 9.5
    const anaGrade = screen.getByLabelText('Nota de Ana López');
    fireEvent.change(anaGrade, { target: { value: '9.5' } });

    // Desmarcar a Luis
    const luisCheckbox = screen.getByLabelText('Luis Pérez');
    fireEvent.click(luisCheckbox);

    const publishBtn = screen.getByRole('button', { name: /Publicar en Moodle \(1\)/i });
    fireEvent.click(publishBtn);

    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onApprove).toHaveBeenCalledWith('app-1', [
      expect.objectContaining({
        userId: 1,
        studentName: 'Ana López',
        grade: 9.5,
      }),
    ]);
  });

  it('llama a onCancel al pulsar Cancelar', () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();

    render(
      <GradeApprovalCard
        approval={sampleApproval}
        onApprove={onApprove}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Cancelar/i }));
    expect(onCancel).toHaveBeenCalledWith('app-1');
  });

  it('muestra la etiqueta del modelo y los badges de confianza cuando están presentes', () => {
    const withMeta: PendingGradeApproval = {
      ...sampleApproval,
      model: 'qwen/qwen3.8-27b',
      items: [
        { ...sampleApproval.items[0], confidence: 'high' },
        { ...sampleApproval.items[1], confidence: 'low' },
      ],
    };

    render(
      <GradeApprovalCard
        approval={withMeta}
        onApprove={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/qwen\/qwen3\.8-27b/)).toBeInTheDocument();
    expect(screen.getByText('Alta')).toBeInTheDocument();
    expect(screen.getByText(/Baja/)).toBeInTheDocument();
  });

  it('muestra el aviso preventivo y enlaces directos a Moodle cuando la tarea no usa calificación simple directa', () => {
    const withWarning: PendingGradeApproval = {
      ...sampleApproval,
      cmid: 456,
      gradingWarning: 'Esta tarea usa una Escala en Moodle.',
    };

    render(
      <GradeApprovalCard
        approval={withWarning}
        moodleBaseUrl="https://school.moodledemo.net/"
        onApprove={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Esta tarea usa una Escala en Moodle.');
    const settingsLink = screen.getByRole('link', { name: /Ajustes de la tarea en Moodle/i });
    const graderLink = screen.getByRole('link', { name: /Abrir calificador en Moodle/i });
    expect(settingsLink).toHaveAttribute('href', 'https://school.moodledemo.net/course/modedit.php?update=456');
    expect(graderLink).toHaveAttribute('href', 'https://school.moodledemo.net/mod/assign/view.php?id=456&action=grader');
  });

  it('desmarca por defecto las entregas con needsManualReview para evitar publicar un 0 por accidente', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const mixedApproval: PendingGradeApproval = {
      ...sampleApproval,
      items: [
        sampleApproval.items[0],
        {
          assignmentId: 100,
          userId: 99,
          studentName: 'Carlos AutoCAD',
          grade: 0,
          maxGrade: 10,
          feedback: '[Revisión manual necesaria]',
          confidence: 'low',
          model: '0-tokens',
          needsManualReview: true,
        },
      ],
    };

    render(
      <GradeApprovalCard
        approval={mixedApproval}
        onApprove={onApprove}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/Revisión manual/)).toBeInTheDocument();
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).not.toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: /Publicar en Moodle \(1\)/i }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onApprove.mock.calls[0][1]).toHaveLength(1);
    expect(onApprove.mock.calls[0][1][0].userId).toBe(1);
  });

  it('muestra el desglose por criterios de la rúbrica al revisar antes de publicar', () => {
    const withBreakdown: PendingGradeApproval = {
      ...sampleApproval,
      items: [
        {
          ...sampleApproval.items[0],
          grade: 7.5,
          feedback: 'Buen poema.\n\nDesglose por rúbrica:\n• Métrica: 3/4 — Algún verso suelto',
          criteriaBreakdown: [
            { criterion: 'Métrica', points: 3, maxPoints: 4, reason: 'Algún verso suelto' },
            { criterion: 'Originalidad', points: 4.5, maxPoints: 6, reason: 'Imágenes muy logradas' },
          ],
        },
      ],
    };

    render(
      <GradeApprovalCard
        approval={withBreakdown}
        onApprove={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
      />
    );

    // Con 1 solo alumno viene expandido automáticamente
    expect(screen.getByText(/Evaluación por rúbrica/i)).toBeInTheDocument();
    expect(screen.getByText('Métrica')).toBeInTheDocument();
    expect(screen.getByText('3 / 4')).toBeInTheDocument();
    expect(screen.getByText('Algún verso suelto')).toBeInTheDocument();
    expect(screen.getByText('Originalidad')).toBeInTheDocument();
    expect(screen.getByText('4.5 / 6')).toBeInTheDocument();
  });

  it('muestra los avisos de validación determinista en la tarjeta de revisión', () => {
    const withWarnings: PendingGradeApproval = {
      ...sampleApproval,
      items: [
        {
          ...sampleApproval.items[0],
          confidence: 'medium',
          validationWarnings: [
            'Nota ajustada de 9 a 7.5 para cuadrar con la suma de la rúbrica.',
            'Lectura parcial del archivo entregado: conviene revisar manualmente.',
          ],
        },
      ],
    };

    render(
      <GradeApprovalCard
        approval={withWarnings}
        onApprove={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
      />
    );

    expect(
      screen.getByText(/Nota ajustada de 9 a 7\.5 para cuadrar con la suma de la rúbrica/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Lectura parcial del archivo entregado/i)).toBeInTheDocument();
  });

  it('permite descartar un borrador individual o los seleccionados con confirmación en 2 toques', () => {
    const onDiscard = vi.fn();
    render(
      <GradeApprovalCard
        approval={sampleApproval}
        onApprove={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
        onDiscardDrafts={onDiscard}
      />
    );

    // Descartar individualmente a Ana López
    fireEvent.click(screen.getByRole('button', { name: /Descartar borrador de Ana López/i }));
    expect(onDiscard).toHaveBeenCalledWith('app-1', [
      expect.objectContaining({ userId: 1, studentName: 'Ana López' }),
    ]);
    expect(screen.queryByText('Ana López')).not.toBeInTheDocument();

    // Descartar seleccionados (queda Luis Pérez): 1er toque pide confirmación, 2º confirma
    fireEvent.click(screen.getByRole('button', { name: /Descartar \(1\)/i }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Confirmar borrado \(1\)/i }));
    expect(onDiscard).toHaveBeenCalledTimes(2);
    expect(onDiscard).toHaveBeenLastCalledWith('app-1', [
      expect.objectContaining({ userId: 2, studentName: 'Luis Pérez' }),
    ]);
  });
});
