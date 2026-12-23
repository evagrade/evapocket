import { describe, it, expect } from 'vitest';
import {
  formatFriendlyAiError,
  formatShortModelName,
  getMissingAiConfigMessage,
  inferAiEndpointLabel,
  isLocalEndpointUrl,
} from './aiConfigValidation';

describe('aiConfigValidation', () => {
  it('detecta correctamente endpoints locales vs nube', () => {
    expect(isLocalEndpointUrl('http://localhost:11434/v1')).toBe(true);
    expect(isLocalEndpointUrl('http://127.0.0.1:8000/v1')).toBe(true);
    expect(isLocalEndpointUrl('http://192.168.1.42:11434/v1')).toBe(true);
    expect(isLocalEndpointUrl('http://10.0.0.5:11434/v1')).toBe(true);
    expect(isLocalEndpointUrl('http://pc-profe.local:11434/v1')).toBe(true);

    expect(isLocalEndpointUrl('https://generativelanguage.googleapis.com/v1beta/openai')).toBe(false);
    expect(isLocalEndpointUrl('https://api.groq.com/openai/v1')).toBe(false);
    expect(isLocalEndpointUrl('https://api.openai.com/v1')).toBe(false);
  });

  it('muestra aviso claro cuando falta baseUrl, modelo o API Key en la nube', () => {
    const noUrl = getMissingAiConfigMessage({ baseUrl: '', apiKey: '', model: 'gemini-2.5-flash' });
    expect(noUrl).toContain('motor de Inteligencia Artificial');
    expect(noUrl).toContain('⚙️');

    const noKeyCloud = getMissingAiConfigMessage({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: '',
      model: 'gemini-2.5-flash',
    });
    expect(noKeyCloud).toContain('API Key');
    expect(noKeyCloud).toContain('⚙️');

    // En local (Ollama) no requiere API Key
    const localOk = getMissingAiConfigMessage({
      baseUrl: 'http://192.168.1.100:11434/v1',
      apiKey: '',
      model: 'qwen2.5:7b',
    });
    expect(localOk).toBeNull();

    // En la nube con API Key es válido
    const cloudOk = getMissingAiConfigMessage({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'AIzaSyFakeKey',
      model: 'gemini-2.5-flash',
    });
    expect(cloudOk).toBeNull();
  });

  it('traduce errores HTTP técnicos de LLM a explicaciones amigables', () => {
    expect(formatFriendlyAiError(new Error('[LLM API Error 400] 400'))).toContain('Ajustes → IA');
    expect(
      formatFriendlyAiError(new Error('[LLM API Error 400] Function call is missing a thought_signature'))
    ).toContain('Function call is missing a thought_signature');
    expect(formatFriendlyAiError(new Error('[LLM API Error 401] Unauthorized'))).toContain(
      'Clave de API no válida'
    );
    expect(formatFriendlyAiError(new Error('[LLM API Error 404] Not Found'))).toContain(
      'Cargar modelos'
    );
    expect(formatFriendlyAiError(new Error('[LLM API Error 429] Rate limit'))).toContain(
      'límite temporal'
    );
    expect(formatFriendlyAiError(new Error('Failed to fetch'))).toContain('conexión');
    expect(formatFriendlyAiError(new Error('unexpected end of stream on https://api.groq.com/...'))).toContain('Reintentar');
  });

  it('acorta nombres de modelos largos manteniendo etiquetas útiles', () => {
    expect(formatShortModelName('google/gemini-2.5-flash')).toBe('gemini-2.5-flash');
    expect(formatShortModelName('meta-llama/llama-3.3-70b-instruct:free')).toBe(
      'llama-3.3-70b-instruct:free'
    );
    expect(formatShortModelName('qwen2.5:latest')).toBe('qwen2.5');
    expect(formatShortModelName('qwen2.5:7b')).toBe('qwen2.5:7b');
    expect(formatShortModelName('  ')).toBe('');
  });

  it('infiere una etiqueta legible del endpoint cuando no hay nombre guardado', () => {
    expect(inferAiEndpointLabel('https://api.groq.com/openai/v1', 'Mi Groq')).toBe('Mi Groq');
    expect(inferAiEndpointLabel('https://generativelanguage.googleapis.com/v1beta/openai')).toBe('Gemini');
    expect(inferAiEndpointLabel('https://api.groq.com/openai/v1')).toBe('Groq');
    expect(inferAiEndpointLabel('https://openrouter.ai/api/v1')).toBe('OpenRouter');
    expect(inferAiEndpointLabel('http://localhost:11434/v1')).toBe('Ollama');
    expect(inferAiEndpointLabel('http://192.168.1.42:8000/v1')).toBe('Local');
    expect(inferAiEndpointLabel('https://api.custom-llm.edu/v1')).toBe('custom-llm.edu');
    expect(inferAiEndpointLabel('')).toBe('');
  });
});
