import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { Header } from './Header';

describe('Header', () => {
  it('muestra "Sin IA" con estado de error cuando no hay endpoint/modelo configurado', () => {
    const onOpenAiSettings = vi.fn();
    render(
      <Header
        activeProfile={null}
        isConnected={false}
        statusText="Sin conectar"
        aiConfig={{ baseUrl: '', apiKey: '', model: '' }}
        onOpenSettings={vi.fn()}
        onOpenAiSettings={onOpenAiSettings}
      />
    );

    const aiButton = screen.getByRole('button', { name: /Sin IA/i });
    expect(aiButton).toBeInTheDocument();
    expect(aiButton.querySelector('.status-dot')).toHaveClass('error');

    fireEvent.click(aiButton);
    expect(onOpenAiSettings).toHaveBeenCalledTimes(1);
  });

  it('muestra el endpoint y el modelo acortado en verde cuando la IA está lista', () => {
    render(
      <Header
        activeProfile={null}
        isConnected={false}
        statusText="Sin conectar"
        aiConfig={{
          baseUrl: 'https://openrouter.ai/api/v1',
          apiKey: 'sk-or-test',
          model: 'meta-llama/llama-3.3-70b-instruct:free',
        }}
        aiEndpointName="OpenRouter"
        onOpenSettings={vi.fn()}
      />
    );

    const aiButton = screen.getByRole('button', {
      name: /OpenRouter · llama-3\.3-70b-instruct:free/i,
    });
    expect(aiButton).toBeInTheDocument();
    expect(aiButton.querySelector('.status-dot')).toHaveClass('connected');
    expect(aiButton).toHaveAttribute(
      'title',
      expect.stringContaining('meta-llama/llama-3.3-70b-instruct:free')
    );
  });

  it('marca estado de error en la píldora de IA si es nube y falta API Key', () => {
    render(
      <Header
        activeProfile={null}
        isConnected={false}
        statusText="Sin conectar"
        aiConfig={{
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
          apiKey: '',
          model: 'gemini-2.5-flash',
        }}
        onOpenSettings={vi.fn()}
      />
    );

    const aiButton = screen.getByRole('button', { name: /Gemini · gemini-2\.5-flash/i });
    expect(aiButton.querySelector('.status-dot')).toHaveClass('error');
    expect(aiButton).toHaveAttribute('title', expect.stringMatching(/API Key/i));
  });

  it('marca estado conectado en endpoints locales (Ollama) sin API Key', () => {
    render(
      <Header
        activeProfile={null}
        isConnected={false}
        statusText="Sin conectar"
        aiConfig={{
          baseUrl: 'http://localhost:11434/v1',
          apiKey: '',
          model: 'qwen2.5:latest',
        }}
        onOpenSettings={vi.fn()}
      />
    );

    const aiButton = screen.getByRole('button', { name: /Ollama · qwen2\.5/i });
    expect(aiButton.querySelector('.status-dot')).toHaveClass('connected');
  });
});
