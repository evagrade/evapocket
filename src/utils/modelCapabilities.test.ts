import { describe, it, expect } from 'vitest';
import { modelSupportsVision } from './modelCapabilities';

describe('modelSupportsVision', () => {
  it('identifica modelos multimodales conocidos como true', () => {
    expect(modelSupportsVision('gemini-2.5-flash')).toBe(true);
    expect(modelSupportsVision('google/gemini-2.0-flash-exp')).toBe(true);
    expect(modelSupportsVision('gpt-4o-mini')).toBe(true);
    expect(modelSupportsVision('gpt-4.1')).toBe(true);
    expect(modelSupportsVision('claude-3.5-sonnet')).toBe(true);
    expect(modelSupportsVision('qwen2.5-vl:7b')).toBe(true);
    expect(modelSupportsVision('meta-llama/llama-4-scout-17b-16e-instruct')).toBe(true);
    expect(modelSupportsVision('llava:13b')).toBe(true);
  });

  it('identifica modelos solo-texto conocidos como false', () => {
    expect(modelSupportsVision('llama-3.3-70b-versatile')).toBe(false);
    expect(modelSupportsVision('deepseek-chat')).toBe(false);
    expect(modelSupportsVision('qwen/qwen3-32b')).toBe(false);
    expect(modelSupportsVision('mixtral-8x7b-32768')).toBe(false);
  });

  it('devuelve unknown si no hay modelo o no es reconocible', () => {
    expect(modelSupportsVision(undefined)).toBe('unknown');
    expect(modelSupportsVision('')).toBe('unknown');
    expect(modelSupportsVision('mi-modelo-privado-v1')).toBe('unknown');
  });
});
