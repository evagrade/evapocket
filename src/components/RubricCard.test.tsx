import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { RubricCard } from './RubricCard';
import type { RubricAttachment } from '../types/conversation';

const SAMPLE_RUBRIC: RubricAttachment = {
  courseId: 385144,
  assignmentId: 42,
  taskTitle: 'Práctica Calc: Presupuesto',
  status: 'draft',
  syncedToMoodle: true,
  criteria: [
    {
      name: 'Fórmulas correctas',
      description: 'Usa SUMA, PROMEDIO y referencias absolutas sin errores.',
      weight: 60,
    },
    {
      name: 'Formato y claridad',
      description: 'Tabla legible con encabezados y moneda.',
      weight: 40,
    },
  ],
};

describe('RubricCard', () => {
  it('renderiza criterios, pesos, total y estado de sincronización', () => {
    render(
      <RubricCard
        rubric={SAMPLE_RUBRIC}
        onSendPrompt={vi.fn()}
        onPrefillPrompt={vi.fn()}
      />
    );

    expect(screen.getByText(/Rúbrica \(2 criterios\)/)).toBeInTheDocument();
    expect(screen.getByText('Práctica Calc: Presupuesto')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(screen.getByText(/☁️ Moodle/)).toBeInTheDocument();
    expect(screen.getByText('Fórmulas correctas')).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(screen.getByText('Formato y claridad')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
  });

  it('al pulsar "Corregir entregas" dispara onSendPrompt con la tarea y curso', () => {
    const onSend = vi.fn();
    render(
      <RubricCard
        rubric={SAMPLE_RUBRIC}
        onSendPrompt={onSend}
        onPrefillPrompt={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Corregir entregas/i }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0][0]).toContain('Práctica Calc: Presupuesto');
    expect(onSend.mock.calls[0][0]).toContain('ID 42');
    expect(onSend.mock.calls[0][0]).toContain('385144');
  });

  it('al pulsar "Ajustar criterios" y "Regenerar" prerrellena el input con onPrefillPrompt', () => {
    const onPrefill = vi.fn();
    render(
      <RubricCard
        rubric={SAMPLE_RUBRIC}
        onSendPrompt={vi.fn()}
        onPrefillPrompt={onPrefill}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Ajustar criterios/i }));
    expect(onPrefill).toHaveBeenCalledTimes(1);
    expect(onPrefill.mock.calls[0][0]).toContain('Ajusta la rúbrica');
    expect(onPrefill.mock.calls[0][0]).toContain('ID 42');

    fireEvent.click(screen.getByRole('button', { name: /Regenerar/i }));
    expect(onPrefill).toHaveBeenCalledTimes(2);
    expect(onPrefill.mock.calls[1][0]).toContain('Regenera la rúbrica');
  });

  it('deshabilita los botones cuando disabled=true', () => {
    render(
      <RubricCard
        rubric={SAMPLE_RUBRIC}
        disabled={true}
        onSendPrompt={vi.fn()}
        onPrefillPrompt={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /Corregir entregas/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Ajustar criterios/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Regenerar/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Copiar para Moodle/i })).not.toBeDisabled();
  });

  it('al pulsar "Copiar para Moodle" copia la tabla HTML y muestra confirmación', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(
      <RubricCard
        rubric={SAMPLE_RUBRIC}
        onSendPrompt={vi.fn()}
        onPrefillPrompt={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Copiar para Moodle/i }));
    expect(await screen.findByRole('button', { name: /Copiada para Moodle/i })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('<table class="table table-bordered table-sm">');
    expect(writeText.mock.calls[0][0]).toContain('Fórmulas correctas');
  });

  it('muestra estado Pendiente de aprobar y botón Aprobar rúbrica en borradores, y Aprobada al confirmarla', () => {
    const onApprove = vi.fn();
    const { rerender } = render(
      <RubricCard
        rubric={{ ...SAMPLE_RUBRIC, status: 'draft' }}
        onSendPrompt={vi.fn()}
        onPrefillPrompt={vi.fn()}
        onApproveRubric={onApprove}
      />
    );

    expect(screen.getByText(/Pendiente de aprobar/i)).toBeInTheDocument();
    const approveBtn = screen.getByRole('button', { name: /Aprobar rúbrica/i });
    fireEvent.click(approveBtn);
    expect(onApprove).toHaveBeenCalledTimes(1);

    rerender(
      <RubricCard
        rubric={{ ...SAMPLE_RUBRIC, status: 'approved' }}
        onSendPrompt={vi.fn()}
        onPrefillPrompt={vi.fn()}
        onApproveRubric={onApprove}
      />
    );

    expect(screen.getByText(/✅ Aprobada/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Aprobar rúbrica/i })).not.toBeInTheDocument();
  });
});
