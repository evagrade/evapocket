import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PendingGradingListCard } from './PendingGradingListCard';
import type { PendingGradingListAttachment } from '../types/conversation';

const sampleList: PendingGradingListAttachment = {
  courseId: 72,
  assignmentId: 146,
  taskName: 'Memory poem',
  hasRubric: true,
  students: [
    {
      userId: 11,
      studentName: 'Barbara Gardner',
      submittedAt: '2026-11-20T10:00:00.000Z',
      fileCount: 1,
      hasOnlineText: false,
    },
    {
      userId: 12,
      studentName: 'Brian Franklin',
      submittedAt: '2026-11-21T10:00:00.000Z',
      fileCount: 0,
      hasOnlineText: true,
    },
  ],
};

describe('PendingGradingListCard', () => {
  it('muestra los alumnos pendientes y permite corregir individualmente o todos en lote', () => {
    const onSendPrompt = vi.fn();

    render(
      <PendingGradingListCard list={sampleList} onSendPrompt={onSendPrompt} />
    );

    expect(screen.getByText('Memory poem')).toBeInTheDocument();
    expect(screen.getByText('Barbara Gardner')).toBeInTheDocument();
    expect(screen.getByText('Brian Franklin')).toBeInTheDocument();
    expect(screen.getByText(/1 archivo/)).toBeInTheDocument();
    expect(screen.getByText(/Texto en línea/)).toBeInTheDocument();

    // Corregir individualmente al primer alumno
    const gradeButtons = screen.getAllByRole('button', { name: '📝 Corregir' });
    fireEvent.click(gradeButtons[0]);
    expect(onSendPrompt).toHaveBeenCalledWith(
      'Evalúa en borrador la entrega de "Barbara Gardner" (alumno ID: 11) en la tarea "Memory poem" (curso ID: 72, tarea ID: 146).'
    );

    // Corregir todos en lote
    const gradeAllBtn = screen.getByRole('button', { name: /Corregir todos \(2\)/i });
    fireEvent.click(gradeAllBtn);
    expect(onSendPrompt).toHaveBeenLastCalledWith(
      expect.stringContaining('aplicando su rúbrica guardada')
    );
  });
});
