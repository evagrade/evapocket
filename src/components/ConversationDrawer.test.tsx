import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { ConversationDrawer } from './ConversationDrawer';
import type { ConversationMeta } from '../types/conversation';

const now = Date.now();
const twoDaysAgo = now - 2 * 24 * 60 * 60 * 1000;

const sampleConversations: ConversationMeta[] = [
  {
    id: 'c1',
    profileId: 'p1',
    courseId: 101,
    courseName: '2º ESO PIAR',
    title: 'Corregir laberinto Scratch',
    createdAt: now,
    updatedAt: now,
    messageCount: 4,
  },
  {
    id: 'c2',
    profileId: 'p1',
    courseId: 102,
    courseName: '3º ESO PIAR',
    title: 'Rezagados Python',
    createdAt: twoDaysAgo,
    updatedAt: twoDaysAgo,
    messageCount: 2,
  },
];

describe('ConversationDrawer', () => {
  it('no renderiza nada cuando isOpen es false', () => {
    const { container } = render(
      <ConversationDrawer
        isOpen={false}
        onClose={vi.fn()}
        conversations={sampleConversations}
        activeConversationId="c1"
        enabledCourses={[]}
        onSelectConversation={vi.fn()}
        onNewConversation={vi.fn()}
        onRenameConversation={vi.fn()}
        onDeleteConversation={vi.fn()}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('muestra conversaciones agrupadas por fecha y filtra automáticamente según activeCourseId', () => {
    const { rerender } = render(
      <ConversationDrawer
        isOpen={true}
        onClose={vi.fn()}
        conversations={sampleConversations}
        activeConversationId="c1"
        activeCourseId={null}
        profileName="Aules ESO"
        enabledCourses={[
          { id: 101, name: '2º ESO PIAR' },
          { id: 102, name: '3º ESO PIAR' },
        ]}
        onSelectConversation={vi.fn()}
        onNewConversation={vi.fn()}
        onRenameConversation={vi.fn()}
        onDeleteConversation={vi.fn()}
      />
    );

    expect(screen.getByText('Hoy')).toBeInTheDocument();
    expect(screen.getByText('Últimos 7 días')).toBeInTheDocument();
    expect(screen.getByText('Corregir laberinto Scratch')).toBeInTheDocument();
    expect(screen.getByText('Rezagados Python')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Filtrar por curso/i)).not.toBeInTheDocument();

    // Al seleccionar 3º ESO PIAR (102) en la barra superior, filtra automáticamente
    rerender(
      <ConversationDrawer
        isOpen={true}
        onClose={vi.fn()}
        conversations={sampleConversations}
        activeConversationId="c1"
        activeCourseId={102}
        profileName="Aules ESO"
        enabledCourses={[
          { id: 101, name: '2º ESO PIAR' },
          { id: 102, name: '3º ESO PIAR' },
        ]}
        onSelectConversation={vi.fn()}
        onNewConversation={vi.fn()}
        onRenameConversation={vi.fn()}
        onDeleteConversation={vi.fn()}
      />
    );

    expect(screen.queryByText('Corregir laberinto Scratch')).not.toBeInTheDocument();
    expect(screen.getByText('Rezagados Python')).toBeInTheDocument();
  });

  it('permite seleccionar, crear nueva, renombrar y eliminar conversaciones', () => {
    const onSelect = vi.fn();
    const onNew = vi.fn();
    const onRename = vi.fn();
    const onDelete = vi.fn();
    const onClose = vi.fn();

    render(
      <ConversationDrawer
        isOpen={true}
        onClose={onClose}
        conversations={sampleConversations}
        activeConversationId="c1"
        enabledCourses={[]}
        onSelectConversation={onSelect}
        onNewConversation={onNew}
        onRenameConversation={onRename}
        onDeleteConversation={onDelete}
      />
    );

    fireEvent.click(screen.getByText(/Nueva conversación/i));
    expect(onNew).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Rezagados Python'));
    expect(onSelect).toHaveBeenCalledWith('c2');

    // Renombrar c1
    fireEvent.click(screen.getByRole('button', { name: /Renombrar Corregir laberinto Scratch/i }));
    const input = screen.getByLabelText(/Nuevo título de conversación/i);
    fireEvent.change(input, { target: { value: 'Scratch 2º ESO OK' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRename).toHaveBeenCalledWith('c1', 'Scratch 2º ESO OK');

    // Eliminar c2
    fireEvent.click(screen.getByRole('button', { name: /Eliminar Rezagados Python/i }));
    expect(onDelete).toHaveBeenCalledWith('c2');
  });

  it('en modo sidebar (tablet/PC) renderiza el panel fijo sin overlay modal y no se cierra al elegir chat ni al abrir ajustes', () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    const onNew = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <ConversationDrawer
        mode="sidebar"
        isOpen={true}
        onClose={onClose}
        conversations={sampleConversations}
        activeConversationId="c1"
        enabledCourses={[]}
        onSelectConversation={onSelect}
        onNewConversation={onNew}
        onRenameConversation={vi.fn()}
        onDeleteConversation={vi.fn()}
        onOpenSettings={onOpenSettings}
      />
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: /Historial de conversaciones/i })).toBeInTheDocument();

    fireEvent.click(screen.getByText('Rezagados Python'));
    expect(onSelect).toHaveBeenCalledWith('c2');
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText(/Nueva conversación/i));
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Ajustes/i }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Ocultar barra lateral/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
