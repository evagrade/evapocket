import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ContentPublishCard } from './ContentPublishCard';
import type { PendingContentPublish } from '../types/conversation';

const sampleAssignmentDraft: PendingContentPublish = {
  id: 'draft-1',
  kind: 'assignment',
  courseId: 10,
  courseName: '3º ESO PIAR',
  section: 2,
  availableSections: [
    { section: 0, name: 'General' },
    { section: 1, name: 'Semana 1' },
    { section: 2, name: 'Semana 2' },
  ],
  title: 'Reto Python: Calculadora',
  introHtml: '<p>Crea una <strong>calculadora</strong> en Python.</p><script>alert(1)</script>',
  dueDateIso: '2026-12-25T23:59',
  maxGrade: 10,
  submissionTypes: { file: true, onlineText: false },
  visible: false,
  status: 'pending',
};

describe('ContentPublishCard', () => {
  it('renderiza vista previa sanitizada, permite editar campos y publicar en Moodle', () => {
    const onPublish = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();

    const { container } = render(
      <ContentPublishCard
        draft={sampleAssignmentDraft}
        canPublishDirectly
        onPublish={onPublish}
        onCancel={onCancel}
      />
    );

    // Vista previa sanitiza scripts
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByText('calculadora')).toBeInTheDocument();

    // Editar título y cambiar sección
    const titleInput = screen.getByLabelText(/Título/i);
    fireEvent.change(titleInput, { target: { value: 'Reto Python: Calculadora v2' } });

    const sectionSelect = screen.getByLabelText(/Sección/i);
    fireEvent.change(sectionSelect, { target: { value: '1' } });

    fireEvent.click(screen.getByRole('button', { name: /Crear en Moodle/i }));

    expect(onPublish).toHaveBeenCalledTimes(1);
    expect(onPublish).toHaveBeenCalledWith(
      'draft-1',
      expect.objectContaining({
        title: 'Reto Python: Calculadora v2',
        section: 1,
        visible: false,
      })
    );
  });

  it('oculta el botón Crear en Moodle y muestra aviso cuando no hay soporte de sesión web', () => {
    render(
      <ContentPublishCard
        draft={sampleAssignmentDraft}
        canPublishDirectly={false}
        onPublish={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(screen.queryByRole('button', { name: /Crear en Moodle/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copiar HTML/i })).toBeInTheDocument();
  });

  it('permite revisar un borrador de sección, alternar entre crear nueva y editar existente y confirmar', () => {
    const onPublish = vi.fn().mockResolvedValue(undefined);
    const sectionDraft: PendingContentPublish = {
      id: 'draft-sec-1',
      kind: 'section',
      sectionMode: 'create',
      courseId: 10,
      courseName: '4º ESO DIG',
      section: 3,
      availableSections: [
        { section: 0, name: 'General' },
        { section: 1, name: 'Tema 1' },
        { section: 2, name: 'Tema 2' },
      ],
      title: 'Unidad 3: HTML5',
      introHtml: '<p>Resumen de la unidad</p>',
      visible: false,
      status: 'pending',
    };

    render(
      <ContentPublishCard
        draft={sectionDraft}
        canPublishDirectly
        onPublish={onPublish}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/Borrador de nueva sección/i)).toBeInTheDocument();

    // Cambiar a modo edición de sección existente
    const modeSelect = screen.getByLabelText(/Acción/i);
    fireEvent.change(modeSelect, { target: { value: 'edit' } });

    const sectionSelect = screen.getByLabelText(/Sección/i);
    fireEvent.change(sectionSelect, { target: { value: '1' } });

    fireEvent.click(screen.getByRole('button', { name: /Guardar sección en Moodle/i }));

    expect(onPublish).toHaveBeenCalledWith(
      'draft-sec-1',
      expect.objectContaining({
        kind: 'section',
        sectionMode: 'edit',
        section: 1,
        title: 'Unidad 3: HTML5',
        visible: false,
      })
    );
  });

  it('permite editar y publicar un enlace externo (mod_url) y un foro (mod_forum)', () => {
    const onPublish = vi.fn().mockResolvedValue(undefined);
    const urlDraft: PendingContentPublish = {
      id: 'draft-url-1',
      kind: 'url',
      courseId: 10,
      section: 1,
      availableSections: [{ section: 1, name: 'Tema 1' }],
      title: 'MDN HTML',
      externalUrl: 'https://developer.mozilla.org/',
      introHtml: '<p>Guía de referencia</p>',
      visible: false,
      status: 'pending',
    };

    const { rerender } = render(
      <ContentPublishCard
        draft={urlDraft}
        canPublishDirectly
        onPublish={onPublish}
        onCancel={vi.fn()}
      />
    );

    const urlInput = screen.getByLabelText(/URL de destino/i);
    fireEvent.change(urlInput, { target: { value: 'https://developer.mozilla.org/es/' } });
    fireEvent.click(screen.getByRole('button', { name: /Crear en Moodle/i }));

    expect(onPublish).toHaveBeenCalledWith(
      'draft-url-1',
      expect.objectContaining({
        kind: 'url',
        externalUrl: 'https://developer.mozilla.org/es/',
      })
    );

    const forumDraft: PendingContentPublish = {
      id: 'draft-forum-1',
      kind: 'forum',
      courseId: 10,
      section: 1,
      availableSections: [{ section: 1, name: 'Tema 1' }],
      title: 'Dudas Unidad 1',
      forumType: 'general',
      introHtml: '<p>Escribe aquí tus dudas</p>',
      visible: false,
      status: 'pending',
    };

    rerender(
      <ContentPublishCard
        key="forum"
        draft={forumDraft}
        canPublishDirectly
        onPublish={onPublish}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/Borrador de foro/i)).toBeInTheDocument();
  });
});
