import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MissingSubmissionsCard } from './MissingSubmissionsCard';
import { MissingTaskFilterStore } from '../services/storage/missingTaskFilterStore';
import type { MissingSubmissionsAttachment } from '../types/conversation';

const SAMPLE_DATA: MissingSubmissionsAttachment = {
  courseId: 385143,
  courseName: '3º ESO PIAR',
  totalStudents: 20,
  totalTasks: 3,
  allTasks: [
    { id: 10, name: 'Activitat 1: Posada a Punt' },
    { id: 11, name: '⭐ Repte Extra' },
    { id: 12, name: '🧩 Espai Scratch', restricted: true },
  ],
  students: [
    {
      userId: 1,
      studentName: 'Ana López',
      missingTasks: [
        { id: 10, name: 'Activitat 1: Posada a Punt' },
        { id: 11, name: '⭐ Repte Extra', status: 'draft' },
        { id: 12, name: '🧩 Espai Scratch' },
      ],
    },
    {
      userId: 2,
      studentName: 'Bruno Pérez',
      missingTasks: [
        { id: 11, name: '⭐ Repte Extra' },
        { id: 12, name: '🧩 Espai Scratch' },
      ],
    },
  ],
};

describe('MissingSubmissionsCard', () => {
  beforeEach(() => {
    MissingTaskFilterStore.reset();
  });

  it('auto-excluye tareas restringidas, permite ignorar tareas opcionales en 1 toque y recordar entregas', () => {
    const onSend = vi.fn();
    render(<MissingSubmissionsCard data={SAMPLE_DATA} onSendPrompt={onSend} />);

    // Espai Scratch (restricted) ya está auto-excluida -> Ana tiene 2 tareas y Bruno 1
    expect(screen.getByText('Ana López')).toBeInTheDocument();
    expect(screen.getByText('2 tareas')).toBeInTheDocument();
    expect(screen.getByText('1 tarea')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Filtrar \(1 excl\.\)/i })).toBeInTheDocument();

    // Desplegar tareas de Ana López e ignorar ⭐ Repte Extra en 1 toque
    fireEvent.click(screen.getByRole('button', { name: /^Ana López/i }));
    expect(screen.getByText('Activitat 1: Posada a Punt')).toBeInTheDocument();
    expect(screen.getByText('⭐ Repte Extra')).toBeInTheDocument();
    expect(screen.queryByText('🧩 Espai Scratch')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Ignorar esta tarea en pendientes: ⭐ Repte Extra/i }));

    // Bruno solo tenía Repte Extra y Espai Scratch -> desaparece de la lista de pendientes
    expect(screen.queryByText('Bruno Pérez')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Filtrar \(2 excl\.\)/i })).toBeInTheDocument();

    // Abrir el panel de filtro permite ver la etiqueta Restringida y reactivar tareas
    fireEvent.click(screen.getByRole('button', { name: /Filtrar \(2 excl\.\)/i }));
    expect(screen.getByText('🔒 Restringida')).toBeInTheDocument();

    // Botón global Recordar entregas menciona las tareas excluidas
    fireEvent.click(screen.getByRole('button', { name: /Recordar entregas/i }));
    expect(onSend).toHaveBeenCalledWith(expect.stringContaining('Ignora estas tareas excluidas'));
  });
});
