import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BulkReminderCard } from './BulkReminderCard';
import type { PendingBulkReminder } from '../types/conversation';

const sampleReminder: PendingBulkReminder = {
  id: 'rem-1',
  courseId: 385142,
  assignmentId: 500,
  assignmentName: 'Práctica 3 - Scratch',
  message: 'Hola {nombre}, recuerda entregar la práctica esta semana.',
  createdAt: '2026-11-29T18:00:00.000Z',
  status: 'pending',
  recipients: [
    { userId: 10, fullname: 'Ana López' },
    { userId: 11, fullname: 'Sergio Franco' },
    { userId: 12, fullname: 'Luis Pérez' },
  ],
};

describe('BulkReminderCard', () => {
  it('permite editar el mensaje, desmarcar alumnos y confirmar solo los seleccionados', () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();

    render(
      <BulkReminderCard
        reminder={sampleReminder}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const textarea = screen.getByLabelText('Mensaje del recordatorio');
    fireEvent.change(textarea, {
      target: { value: 'Hola {nombre}, el plazo acaba mañana.' },
    });

    // Desmarcar a Sergio Franco
    fireEvent.click(screen.getByLabelText('Sergio Franco'));

    const sendBtn = screen.getByRole('button', { name: /Confirmar envío \(2\)/i });
    fireEvent.click(sendBtn);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(
      'rem-1',
      [
        { userId: 10, fullname: 'Ana López' },
        { userId: 12, fullname: 'Luis Pérez' },
      ],
      'Hola {nombre}, el plazo acaba mañana.'
    );
  });

  it('permite desmarcar todos (deshabilitando envío) y volver a marcarlos', () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();

    render(
      <BulkReminderCard
        reminder={sampleReminder}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Desmarcar todos/i }));
    const sendBtn = screen.getByRole('button', { name: /Confirmar envío \(0\)/i });
    expect(sendBtn).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Marcar todos/i }));
    expect(screen.getByRole('button', { name: /Confirmar envío \(3\)/i })).not.toBeDisabled();
  });

  it('llama a onCancel al pulsar Cancelar', () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();

    render(
      <BulkReminderCard
        reminder={sampleReminder}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Cancelar/i }));
    expect(onCancel).toHaveBeenCalledWith('rem-1');
  });
});
