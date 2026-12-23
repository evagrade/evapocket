import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import App from './App';
import { ProfileStorage } from './services/storage/profileStorage';
import { ConversationStorage } from './services/storage/conversationStorage';
import { MoodleClient } from './services/moodle/MoodleClient';
import { gradingQueue } from './services/grading/GradingQueueService';

describe('App Component', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    gradingQueue.reset();
    await ProfileStorage.clearAll();
    localStorage.clear();
  });

  it('renderiza el título y el asistente EvaPocket', async () => {
    render(<App />);

    expect(screen.getByRole('heading', { name: /EvaPocket/i })).toBeInTheDocument();
    expect(screen.getByText(/¡Hola! 👋/)).toBeInTheDocument();
    expect(screen.queryByText(/Rubén/)).not.toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(/Escribe una instrucción/i)
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/Sin perfil/i)).toBeInTheDocument();
    });
  });

  it('muestra los botones de sugerencia rápida y bloquea el chat si no hay Moodle o cursos habilitados', async () => {
    render(<App />);

    expect(screen.getByText(/Revisar cursos/i)).toBeInTheDocument();
    expect(screen.queryByText(/Borradores/i)).not.toBeInTheDocument();

    expect(screen.getByRole('textbox')).toBeDisabled();
    expect(screen.getByRole('button', { name: /Conectar Moodle/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/Sin perfil/i)).toBeInTheDocument();
    });
  });

  it('bloquea el chat pidiendo elegir cursos si hay perfil Moodle pero 0 cursos habilitados', async () => {
    vi.spyOn(MoodleClient.prototype, 'testConnection').mockResolvedValue({
      ok: true,
      siteName: 'Aules',
      username: 'profe',
      firstName: 'Rubén',
    });
    await ProfileStorage.saveProfile({
      id: 'p1',
      name: 'Aules ESO',
      baseUrl: 'https://aules.edu.gva.es/eso',
      authType: 'token',
      credentials: { token: 'tok' },
      enabledCourses: [],
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '📚 Elegir cursos' })).toBeInTheDocument();
    });
    expect(screen.getByRole('textbox')).toBeDisabled();
  });

  it('desbloquea el chat cuando hay al menos un curso habilitado', async () => {
    vi.spyOn(MoodleClient.prototype, 'testConnection').mockResolvedValue({
      ok: true,
      siteName: 'Aules',
      username: 'profe',
      firstName: 'Rubén',
    });
    await ProfileStorage.saveProfile({
      id: 'p2',
      name: 'Aules ESO',
      baseUrl: 'https://aules.edu.gva.es/eso',
      authType: 'token',
      credentials: { token: 'tok' },
      enabledCourses: [{ id: 385142, name: '2º ESO PIAR' }],
      activeCourseId: 385142,
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('textbox')).not.toBeDisabled();
    });
    expect(screen.queryByRole('button', { name: /Elegir cursos/i })).not.toBeInTheDocument();

    // Pulsar la insignia del perfil Moodle en la cabecera abre Ajustes en la pestaña Moodle
    fireEvent.click(screen.getByRole('button', { name: /Aules ESO/i }));
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Moodle/i })).toHaveAttribute('aria-selected', 'true');
    });

    // Cerrar y pulsar la insignia de IA en la cabecera abre Ajustes en la pestaña IA
    fireEvent.click(screen.getByRole('button', { name: /Cerrar configuración/i }));
    fireEvent.click(screen.getByRole('button', { name: /Sin IA/i }));
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /\bIA\b/i })).toHaveAttribute('aria-selected', 'true');
    });
  });

  it('al arrancar abre siempre una conversación nueva limpia y al cambiar de curso carga su último chat o uno nuevo', async () => {
    vi.spyOn(MoodleClient.prototype, 'testConnection').mockResolvedValue({
      ok: true,
      siteName: 'Moodle Campus',
      username: 'profe',
      firstName: 'Rubén',
    });
    await ProfileStorage.saveProfile({
      id: 'p-sync',
      name: 'Moodle Campus',
      baseUrl: 'https://campus.example.edu',
      authType: 'token',
      credentials: { token: 'tok' },
      enabledCourses: [
        { id: 10, name: '2º ESO' },
        { id: 20, name: '3º ESO' },
        { id: 30, name: '4º ESO' },
      ],
      activeCourseId: 10,
    });

    await ConversationStorage.saveConversation({
      id: 'conv-10',
      profileId: 'p-sync',
      courseId: 10,
      courseName: '2º ESO',
      title: 'Chat de 2º ESO',
      createdAt: 1000,
      updatedAt: 1000,
      messageCount: 1,
      messages: [
        { id: 'm10', sender: 'assistant', text: 'Historial guardado de 2º ESO', timestamp: '2026-12-08T10:00:00.000Z' },
      ],
    });
    await ConversationStorage.saveConversation({
      id: 'conv-20',
      profileId: 'p-sync',
      courseId: 20,
      courseName: '3º ESO',
      title: 'Chat de 3º ESO',
      createdAt: 2000,
      updatedAt: 2000,
      messageCount: 1,
      messages: [
        { id: 'm20', sender: 'assistant', text: 'Historial guardado de 3º ESO', timestamp: '2026-12-08T11:00:00.000Z' },
      ],
    });
    await ConversationStorage.setLastConversationId('p-sync', 'conv-20');

    render(<App />);

    // 1. Al arrancar empieza en una conversación nueva y limpia (sin restaurar conv-20)
    expect(await screen.findByText(/¡Hola, Rubén! 👋/)).toBeInTheDocument();
    expect(screen.queryByText('Historial guardado de 3º ESO')).not.toBeInTheDocument();
    const courseSelect = screen.getByLabelText(/Curso activo/i) as HTMLSelectElement;
    expect(courseSelect.value).toBe('10');

    // 2. Al cambiar al curso 20 (que sí tiene conversación), carga la última de ese curso
    fireEvent.change(courseSelect, { target: { value: '20' } });
    expect(await screen.findByText('Historial guardado de 3º ESO')).toBeInTheDocument();
    expect(courseSelect.value).toBe('20');

    // 3. Al cambiar al curso 30 (sin conversaciones previas), abre un chat nuevo limpio
    fireEvent.change(courseSelect, { target: { value: '30' } });
    await waitFor(() => {
      expect(screen.queryByText('Historial guardado de 3º ESO')).not.toBeInTheDocument();
    });
    expect(screen.getByText(/¡Hola, Rubén! 👋/)).toBeInTheDocument();
    expect(courseSelect.value).toBe('30');
  });

  it('mantiene el panel de conversaciones oculto por defecto incluso en pantallas anchas', async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('900px'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      render(<App />);
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Menú y conversaciones/i })).toBeInTheDocument();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});
