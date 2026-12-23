import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ensureDesktopDevAiEndpoint } from './desktopDevBootstrap';
import { ProfileStorage } from './profileStorage';

describe('ensureDesktopDevAiEndpoint', () => {
  beforeEach(async () => {
    await ProfileStorage.clearAll();
    delete window.evapocketDesktop;
  });

  afterEach(() => {
    delete window.evapocketDesktop;
  });

  it('no hace nada fuera de Electron o sin devAiEndpoint', async () => {
    expect(await ensureDesktopDevAiEndpoint()).toBe(false);
    expect(await ProfileStorage.getAiEndpoints()).toEqual([]);

    window.evapocketDesktop = { isElectron: true, platform: 'linux' };
    expect(await ensureDesktopDevAiEndpoint()).toBe(false);
    expect(await ProfileStorage.getAiEndpoints()).toEqual([]);
  });

  it('registra y activa el endpoint local de LiteLLM en un perfil nuevo', async () => {
    window.evapocketDesktop = {
      isElectron: true,
      platform: 'linux',
      devAiEndpoint: {
        id: 'dev-llmlite-tunnel',
        name: 'LiteLLM Local (Tunnel)',
        baseUrl: 'http://127.0.0.1:9191/v1/',
        apiKey: 'sk-local-test',
        defaultModel: 'qwen3-coder',
      },
    };

    const changed = await ensureDesktopDevAiEndpoint();
    expect(changed).toBe(true);

    const endpoints = await ProfileStorage.getAiEndpoints();
    expect(endpoints).toHaveLength(1);
    expect(endpoints[0]).toMatchObject({
      id: 'dev-llmlite-tunnel',
      name: 'LiteLLM Local (Tunnel)',
      baseUrl: 'http://127.0.0.1:9191/v1',
      apiKey: 'sk-local-test',
      defaultModel: 'qwen3-coder',
    });

    expect(await ProfileStorage.getActiveAiEndpointId()).toBe('dev-llmlite-tunnel');
    const cfg = await ProfileStorage.getAiConfig();
    expect(cfg.baseUrl).toBe('http://127.0.0.1:9191/v1');
    expect(cfg.model).toBe('qwen3-coder');
  });

  it('añade el endpoint local sin cambiar el endpoint activo si ya existe otro configurado', async () => {
    await ProfileStorage.saveAiEndpoint({
      id: 'ep-existing',
      name: 'Google Gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'AIzaExisting',
      defaultModel: 'gemini-2.5-flash',
    });

    window.evapocketDesktop = {
      isElectron: true,
      platform: 'linux',
      devAiEndpoint: {
        id: 'dev-llmlite-tunnel',
        name: 'LiteLLM Local (Tunnel)',
        baseUrl: 'http://127.0.0.1:9191/v1',
        apiKey: '',
        defaultModel: '',
      },
    };

    const changed = await ensureDesktopDevAiEndpoint();
    expect(changed).toBe(true);

    const endpoints = await ProfileStorage.getAiEndpoints();
    expect(endpoints).toHaveLength(2);
    expect(await ProfileStorage.getActiveAiEndpointId()).toBe('ep-existing');
  });

  it('completa apiKey y defaultModel solo si estaban vacíos y no sobrescribe cambios del usuario', async () => {
    await ProfileStorage.saveAiEndpoint({
      id: 'dev-llmlite-tunnel',
      name: 'LiteLLM Local (Tunnel)',
      baseUrl: 'http://127.0.0.1:9191/v1',
      apiKey: '',
      defaultModel: 'mi-modelo-ui',
    });

    window.evapocketDesktop = {
      isElectron: true,
      platform: 'linux',
      devAiEndpoint: {
        id: 'dev-llmlite-tunnel',
        name: 'LiteLLM Local (Tunnel)',
        baseUrl: 'http://127.0.0.1:9191/v1',
        apiKey: 'sk-from-env',
        defaultModel: 'modelo-env',
      },
    };

    const changed = await ensureDesktopDevAiEndpoint();
    expect(changed).toBe(true);

    const endpoints = await ProfileStorage.getAiEndpoints();
    expect(endpoints[0].apiKey).toBe('sk-from-env');
    expect(endpoints[0].defaultModel).toBe('mi-modelo-ui');

    // Segunda ejecución: idempotente
    expect(await ensureDesktopDevAiEndpoint()).toBe(false);
  });

  it('descubre modelos automáticamente cuando discoverModels está activo', async () => {
    window.evapocketDesktop = {
      isElectron: true,
      platform: 'linux',
      devAiEndpoint: {
        id: 'dev-llmlite-tunnel',
        name: 'LiteLLM Local (Tunnel)',
        baseUrl: 'http://127.0.0.1:9191/v1',
        apiKey: 'sk-test-discover',
        defaultModel: '',
        discoverModels: true,
      },
    };

    const changed = await ensureDesktopDevAiEndpoint({
      discoverModelsFn: async () => ['default', 'qwen4', 'qwen3.8:27b'],
    });
    expect(changed).toBe(true);

    const endpoints = await ProfileStorage.getAiEndpoints();
    expect(endpoints).toHaveLength(1);
    expect(endpoints[0].defaultModel).toBe('default');
    expect(endpoints[0].models).toEqual(['default', 'qwen4', 'qwen3.8:27b']);
  });
});
