import { describe, it, expect } from 'vitest';
import {
  ENDPOINT_TEMPLATES,
  findMatchingEndpointTemplate,
  resolveTemplateIdForBaseUrl,
} from './aiEndpointTemplates';

describe('aiEndpointTemplates', () => {
  it('incluye Ollama Cloud con la URL OpenAI-compatible oficial y requiere API key', () => {
    const ollamaCloud = ENDPOINT_TEMPLATES.find((tpl) => tpl.id === 'ollama_cloud');
    expect(ollamaCloud).toBeDefined();
    expect(ollamaCloud?.name).toBe('Ollama Cloud');
    expect(ollamaCloud?.baseUrl).toBe('https://ollama.com/v1');
    expect(ollamaCloud?.needsKey).toBe(true);
    expect(ollamaCloud?.defaultModel).toBeTruthy();
  });

  it('encuentra la plantilla correspondiente a partir de una baseUrl normalizada', () => {
    expect(findMatchingEndpointTemplate('https://ollama.com/v1/')?.id).toBe('ollama_cloud');
    expect(findMatchingEndpointTemplate('  HTTPS://API.OPENAI.COM/v1  ')?.id).toBe('openai');
    expect(findMatchingEndpointTemplate('https://api.openai.com/v1/chat/completions')?.id).toBe(
      'openai'
    );
    expect(findMatchingEndpointTemplate('')).toBeUndefined();
    expect(findMatchingEndpointTemplate('http://192.168.1.50:11434/v1')).toBeUndefined();
  });

  it('mantiene Compatible OpenAI al pegar una URL personalizada en lugar de volver al placeholder', () => {
    expect(
      resolveTemplateIdForBaseUrl('http://192.168.1.50:11434/v1', 'openai_compatible')
    ).toBe('openai_compatible');
    expect(resolveTemplateIdForBaseUrl('https://mi-litellm.local/v1', '')).toBe(
      'openai_compatible'
    );
    expect(resolveTemplateIdForBaseUrl('', 'openai_compatible')).toBe('openai_compatible');
    expect(resolveTemplateIdForBaseUrl('https://ollama.com/v1', 'openai_compatible')).toBe(
      'ollama_cloud'
    );
  });
});
