import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GradebookAuditCard } from './GradebookAuditCard';
import type { GradebookAuditAttachment } from '../types/conversation';

const SAMPLE_AUDIT: GradebookAuditAttachment = {
  courseId: 385143,
  courseName: '3º ESO PIAR',
  source: 'web_tree',
  totalItems: 5,
  totalCategories: 2,
  uncategorizedItems: ['Actividad suelta'],
  healthy: false,
  categories: [
    { id: '1', name: '3º ESO PIAR', depth: 0, itemCount: 1, isCourseRoot: true },
    { id: '10', name: '1ª Evaluación', depth: 1, weight: 60, itemCount: 3 },
    { id: '20', name: '2ª Evaluación', depth: 1, weight: 40, itemCount: 1 },
  ],
  issues: [
    {
      id: 'uncategorized_items',
      severity: 'warning',
      title: '1 tarea fuera de categoría',
      detail: 'En la raíz del curso: Actividad suelta.',
      suggestedActionLabel: '📂 Proponer reubicación',
      suggestedActionPrompt: 'Propón dónde colocar Actividad suelta.',
    },
  ],
};

describe('GradebookAuditCard', () => {
  it('muestra avisos, árbol de categorías y dispara acciones de diseño y reubicación', () => {
    const onSend = vi.fn();
    const onPrefill = vi.fn();

    render(
      <GradebookAuditCard
        audit={SAMPLE_AUDIT}
        onSendPrompt={onSend}
        onPrefillPrompt={onPrefill}
      />
    );

    expect(screen.getByText(/1 tarea fuera de categoría/i)).toBeInTheDocument();
    expect(screen.getByText(/1ª Evaluación/)).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Proponer reubicación/i }));
    expect(onSend).toHaveBeenCalledWith('Propón dónde colocar Actividad suelta.');

    fireEvent.click(screen.getByRole('button', { name: /Diseñar \/ ajustar desde programación/i }));
    expect(onPrefill).toHaveBeenCalledWith(expect.stringContaining('libro de calificaciones'));
  });
});
