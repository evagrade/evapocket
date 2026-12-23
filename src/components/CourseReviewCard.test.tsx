import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CourseReviewCard } from './CourseReviewCard';
import type { CourseReviewAttachment } from '../types/conversation';

const SAMPLE_REVIEW: CourseReviewAttachment = {
  scope: 'course',
  courseId: 385143,
  courseName: '3º ESO PIAR',
  stage: 'empty',
  headline: 'Curso vacío listo para programar.',
  metrics: [
    { label: '0 tareas', tone: 'neutral' },
    { label: '0 recursos', tone: 'neutral' },
  ],
  actions: [
    {
      id: 'review_plan_course',
      label: '🗺️ Planificar estructura del curso',
      prompt: 'Planifica la estructura de este curso: ',
      mode: 'prefill',
      emphasis: 'primary',
    },
    {
      id: 'review_configure_course',
      label: '⚙️ Configurar curso y secciones',
      prompt: 'Revisa las secciones y configuración actual de este curso.',
      mode: 'send',
    },
  ],
};

describe('CourseReviewCard', () => {
  it('renderiza métricas y ejecuta acciones prefill y send correctamente', () => {
    const onSend = vi.fn();
    const onPrefill = vi.fn();

    render(
      <CourseReviewCard
        review={SAMPLE_REVIEW}
        onSendPrompt={onSend}
        onPrefillPrompt={onPrefill}
      />
    );

    expect(screen.getByText('3º ESO PIAR')).toBeInTheDocument();
    expect(screen.getByText('0 tareas')).toBeInTheDocument();

    const planBtn = screen.getByRole('button', { name: /Planificar estructura/i });
    expect(planBtn).toHaveClass('primary');
    fireEvent.click(planBtn);
    expect(onPrefill).toHaveBeenCalledWith('Planifica la estructura de este curso: ');
    expect(onSend).not.toHaveBeenCalled();

    const configBtn = screen.getByRole('button', { name: /Configurar curso/i });
    fireEvent.click(configBtn);
    expect(onSend).toHaveBeenCalledWith('Revisa las secciones y configuración actual de este curso.');
  });
});
