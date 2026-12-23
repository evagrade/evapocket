import { describe, it, expect, beforeEach } from 'vitest';
import { DEFAULT_AI_CONFIG, ProfileStorage } from './profileStorage';
import type { MoodleProfile } from '../../types/moodle';

describe('ProfileStorage', () => {
  beforeEach(async () => {
    await ProfileStorage.clearAll();
  });

  it('guarda y recupera perfiles', async () => {
    const profile: MoodleProfile = {
      id: 'aules-test',
      name: 'Aules IES',
      baseUrl: 'https://aules.edu.gva.es',
      authType: 'token',
      credentials: { token: 'tok123' },
    };

    await ProfileStorage.saveProfile(profile);
    const profiles = await ProfileStorage.getProfiles();

    expect(profiles).toHaveLength(1);
    expect(profiles[0].id).toBe('aules-test');
    expect(profiles[0].name).toBe('Aules IES');
  });

  it('asigna automáticamente el primer perfil como activo', async () => {
    const profile: MoodleProfile = {
      id: 'moodle-1',
      name: 'Moodle Uno',
      baseUrl: 'https://moodle1.edu',
      authType: 'token',
      credentials: { token: 't1' },
    };

    await ProfileStorage.saveProfile(profile);
    const active = await ProfileStorage.getActiveProfile();

    expect(active).not.toBeNull();
    expect(active?.id).toBe('moodle-1');
  });

  it('permite cambiar el perfil activo', async () => {
    const p1: MoodleProfile = {
      id: 'moodle-1',
      name: 'Moodle 1',
      baseUrl: 'https://m1.edu',
      authType: 'token',
      credentials: { token: 't1' },
    };
    const p2: MoodleProfile = {
      id: 'moodle-2',
      name: 'Moodle 2',
      baseUrl: 'https://m2.edu',
      authType: 'token',
      credentials: { token: 't2' },
    };

    await ProfileStorage.saveProfile(p1);
    await ProfileStorage.saveProfile(p2);

    await ProfileStorage.setActiveProfile('moodle-2');
    const active = await ProfileStorage.getActiveProfile();

    expect(active?.id).toBe('moodle-2');
  });

  it('guarda y recupera la Gemini API Key', async () => {
    await ProfileStorage.setGeminiApiKey('AIzaSyFakeKey12345');
    const key = await ProfileStorage.getGeminiApiKey();

    expect(key).toBe('AIzaSyFakeKey12345');
  });

  it('gestiona múltiples endpoints OpenAI, cambia el activo y sincroniza AiConfig', async () => {
    await ProfileStorage.saveAiEndpoint({
      id: 'ep-openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1/',
      apiKey: 'Bearer sk-123',
      defaultModel: 'gpt-4o-mini',
      models: ['gpt-4o-mini', 'gpt-4o'],
    });

    await ProfileStorage.saveAiEndpoint(
      {
        id: 'ep-local',
        name: 'Ollama Casa',
        baseUrl: 'http://192.168.1.50:11434/v1',
        apiKey: '',
        defaultModel: 'qwen2.5:7b',
        models: ['qwen2.5:7b', 'gemma3:12b'],
      },
      false
    );

    const endpoints = await ProfileStorage.getAiEndpoints();
    expect(endpoints).toHaveLength(2);
    expect(endpoints[0].baseUrl).toBe('https://api.openai.com/v1');
    expect(endpoints[0].apiKey).toBe('sk-123');

    // Activo sigue siendo ep-openai
    let aiCfg = await ProfileStorage.getAiConfig();
    expect(aiCfg.model).toBe('gpt-4o-mini');

    // Cambiar a ep-local actualiza AiConfig automáticamente
    await ProfileStorage.setActiveAiEndpoint('ep-local');
    aiCfg = await ProfileStorage.getAiConfig();
    expect(aiCfg.baseUrl).toBe('http://192.168.1.50:11434/v1');
    expect(aiCfg.model).toBe('qwen2.5:7b');

    // Borrar el activo selecciona el restante
    const remaining = await ProfileStorage.deleteAiEndpoint('ep-local');
    expect(remaining).toHaveLength(1);
    expect(await ProfileStorage.getActiveAiEndpointId()).toBe('ep-openai');
  });

  it('no crea ningún endpoint de Google por defecto cuando solo se cambia el modo de publicación', async () => {
    await ProfileStorage.saveAiConfig({ ...DEFAULT_AI_CONFIG, gradePublishMode: 'draft' });
    const endpoints = await ProfileStorage.getAiEndpoints();
    expect(endpoints).toEqual([]);
  });

  it('al borrar el último endpoint queda vacío y no reaparece al volver a leer', async () => {
    await ProfileStorage.saveAiEndpoint({
      id: 'ep-only',
      name: 'Google Gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'AIzaTest',
      defaultModel: 'gemini-2.5-flash',
    });

    await ProfileStorage.deleteAiEndpoint('ep-only');

    expect(await ProfileStorage.getAiEndpoints()).toEqual([]);
    const cfg = await ProfileStorage.getAiConfig();
    expect(cfg.baseUrl).toBe('');
    expect(cfg.model).toBe('');
    expect(cfg.apiKey).toBe('');
  });
});
