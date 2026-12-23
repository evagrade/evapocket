import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SettingsModal } from './SettingsModal';
import { ProfileStorage } from '../services/storage/profileStorage';
import { OpenAiClient } from '../services/ai/OpenAiClient';
import { MoodleClient } from '../services/moodle/MoodleClient';

const swipe = (el: Element, fromX: number, toX: number, fromY = 100, toY = 100) => {
  fireEvent.touchStart(el, { touches: [{ clientX: fromX, clientY: fromY }] });
  fireEvent.touchEnd(el, { changedTouches: [{ clientX: toX, clientY: toY }] });
};

const setup = () => {
  const utils = render(
    <SettingsModal isOpen onClose={vi.fn()} onProfileChanged={vi.fn()} />
  );
  const body = () => utils.container.querySelector('.modal-body') as HTMLElement;
  const selected = () =>
    screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')!;
  return { ...utils, body, selected };
};

describe('SettingsModal - pestañas', () => {
  it('muestra las 4 pestañas', () => {
    setup();
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    expect(screen.getByRole('tab', { name: /IA/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Corrección/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Moodle/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Información/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Licencia/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cerrar' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cerrar configuración/i })).toBeInTheDocument();
  });

  it('cambia de pestaña al pulsar', () => {
    const { selected } = setup();
    fireEvent.click(screen.getByRole('tab', { name: /Moodle/ }));
    expect(selected()).toHaveTextContent('Moodle');
  });

  it('desliza a la izquierda para ir a la siguiente pestaña y a la derecha para volver', () => {
    const { body, selected } = setup();
    expect(selected()).toHaveTextContent('IA');

    swipe(body(), 200, 80);
    expect(selected()).toHaveTextContent('Corrección');

    swipe(body(), 80, 200);
    expect(selected()).toHaveTextContent('IA');
  });

  it('no cambia de pestaña con un scroll vertical', () => {
    const { body, selected } = setup();
    swipe(body(), 120, 100, 100, 300);
    expect(selected()).toHaveTextContent('IA');
  });

  it('no da la vuelta al deslizar en la primera pestaña', () => {
    const { body, selected } = setup();
    swipe(body(), 80, 200);
    expect(selected()).toHaveTextContent('IA');
  });
});

describe('SettingsModal - gestión de endpoints OpenAI', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await ProfileStorage.clearAll();
  });

  it('permite crear un endpoint, cargar sus modelos y elegir uno por defecto', async () => {
    vi.spyOn(OpenAiClient.prototype, 'listModels').mockResolvedValue([
      'gpt-4o',
      'gpt-4o-mini',
    ]);

    const onProfileChanged = vi.fn();
    render(<SettingsModal isOpen onClose={vi.fn()} onProfileChanged={onProfileChanged} />);

    // Pulsar Nuevo endpoint
    fireEvent.click(await screen.findByRole('button', { name: /➕ Nuevo/i }));

    // Aplicar plantilla rápida OpenAI desde el desplegable
    const templateSelect = await screen.findByLabelText('Plantillas rápidas');
    fireEvent.change(templateSelect, { target: { value: 'openai' } });

    // Cargar modelos del endpoint
    fireEvent.click(screen.getByRole('button', { name: /Cargar modelos/i }));

    const modelSelect = await screen.findByLabelText('Seleccionar modelo por defecto');
    fireEvent.change(modelSelect, { target: { value: 'gpt-4o' } });

    // Guardar y activar
    fireEvent.click(screen.getByRole('button', { name: /Guardar y activar/i }));

    await waitFor(async () => {
      const cfg = await ProfileStorage.getAiConfig();
      expect(cfg.baseUrl).toBe('https://api.openai.com/v1');
      expect(cfg.model).toBe('gpt-4o');
    });
    expect(onProfileChanged).toHaveBeenCalled();

    // Cambiar el modelo directamente desde el desplegable de la tarjeta del endpoint
    const cardModelSelect = await screen.findByLabelText('Modelo de OpenAI');
    fireEvent.change(cardModelSelect, { target: { value: 'gpt-4o-mini' } });

    await waitFor(async () => {
      const cfg = await ProfileStorage.getAiConfig();
      expect(cfg.model).toBe('gpt-4o-mini');
    });
  });

  it('muestra las plantillas de proveedores en un desplegable compacto incluyendo Ollama Cloud y Compatible OpenAI', async () => {
    render(<SettingsModal isOpen onClose={vi.fn()} onProfileChanged={vi.fn()} />);

    const select = (await screen.findByLabelText('Plantillas rápidas')) as HTMLSelectElement;
    expect(select.tagName).toBe('SELECT');

    const labels = Array.from(select.querySelectorAll('option'))
      .filter((opt) => opt.value !== '')
      .map((opt) => opt.textContent);

    expect(labels).toEqual([
      'OpenAI',
      'Anthropic',
      'Google',
      'DeepSeek',
      'OpenRouter',
      'Groq',
      'Ollama Cloud',
      'Compatible OpenAI',
    ]);
  });

  it('permite configurar y guardar Ollama Cloud desde el desplegable de plantillas', async () => {
    const onProfileChanged = vi.fn();
    render(<SettingsModal isOpen onClose={vi.fn()} onProfileChanged={onProfileChanged} />);

    fireEvent.click(await screen.findByRole('button', { name: /➕ Nuevo/i }));

    const select = await screen.findByLabelText('Plantillas rápidas');
    fireEvent.change(select, { target: { value: 'ollama_cloud' } });

    expect(screen.getByPlaceholderText(/Google Gemini, Ollama Casa/i)).toHaveValue('Ollama Cloud');
    expect(screen.getByDisplayValue('https://ollama.com/v1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('gemma4:31b')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Guardar y activar/i }));

    await waitFor(async () => {
      const cfg = await ProfileStorage.getAiConfig();
      expect(cfg.baseUrl).toBe('https://ollama.com/v1');
      expect(cfg.model).toBe('gemma4:31b');
    });
    expect(onProfileChanged).toHaveBeenCalled();
  });

  it('mantiene seleccionado Compatible OpenAI al pegar una URL personalizada', async () => {
    render(<SettingsModal isOpen onClose={vi.fn()} onProfileChanged={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: /➕ Nuevo/i }));
    const select = (await screen.findByLabelText('Plantillas rápidas')) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'openai_compatible' } });
    expect(select.value).toBe('openai_compatible');

    const urlInput = screen.getByPlaceholderText('https://api.openai.com/v1');
    fireEvent.change(urlInput, { target: { value: 'http://192.168.1.50:11434/v1' } });
    expect(select.value).toBe('openai_compatible');
  });

  it('permite conectar al Moodle Demo (Mount Orange School) en 1 toque cuando no hay perfiles', async () => {
    vi.spyOn(MoodleClient.prototype, 'testConnection').mockResolvedValue({
      ok: true,
      siteName: 'Mount Orange School',
      username: 'teacher',
      firstName: 'Jeffrey',
      token: 'demo-token-123',
    });
    vi.spyOn(MoodleClient.prototype, 'getCourses').mockResolvedValue([
      { id: 10, shortname: 'DIGLIT', fullname: 'Digital Literacy', enrolledusercount: 15 },
      { id: 11, shortname: 'MATH', fullname: 'Mathematics', enrolledusercount: 20 },
    ]);

    const onProfileChanged = vi.fn();
    render(
      <SettingsModal isOpen initialTab="moodle" onClose={vi.fn()} onProfileChanged={onProfileChanged} />
    );

    const demoBtn = await screen.findByRole('button', { name: /Probar con Moodle Demo/i });
    fireEvent.click(demoBtn);

    await waitFor(async () => {
      const profiles = await ProfileStorage.getProfiles();
      expect(profiles).toHaveLength(1);
      expect(profiles[0].baseUrl).toBe('https://school.moodledemo.net');
      expect(profiles[0].credentials.token).toBe('demo-token-123');
      expect(profiles[0].enabledCourses).toHaveLength(2);
      expect(profiles[0].activeCourseId).toBe(10);
    });
    expect(onProfileChanged).toHaveBeenCalled();
  });

  it('permite mostrar y ocultar la API Key en el editor de endpoints', async () => {
    render(
      <SettingsModal isOpen initialTab="ai" onClose={vi.fn()} onProfileChanged={vi.fn()} />
    );

    const apiInput = (await screen.findByPlaceholderText(/sk-\.\.\./i)) as HTMLInputElement;
    expect(apiInput.type).toBe('password');

    const showBtn = screen.getByRole('button', { name: /Mostrar API Key/i });
    fireEvent.click(showBtn);
    expect(apiInput.type).toBe('text');

    const hideBtn = screen.getByRole('button', { name: /Ocultar API Key/i });
    fireEvent.click(hideBtn);
    expect(apiInput.type).toBe('password');
  });

  it('permite activar/desactivar incluir el desglose de rúbrica en el feedback del alumno', async () => {
    const onProfileChanged = vi.fn();
    render(
      <SettingsModal isOpen initialTab="grading" onClose={vi.fn()} onProfileChanged={onProfileChanged} />
    );

    const checkbox = await screen.findByLabelText(/Incluir desglose de rúbrica en el feedback del alumno/i);
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    await waitFor(async () => {
      const cfg = await ProfileStorage.getAiConfig();
      expect(cfg.includeRubricBreakdownInFeedback).toBe(false);
    });
    expect(onProfileChanged).toHaveBeenCalled();
  });
});
