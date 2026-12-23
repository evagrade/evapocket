import { ProfileStorage } from './profileStorage';
import { OpenAiClient } from '../ai/OpenAiClient';
import type { AiEndpoint } from '../../types/ai';

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

async function defaultDiscoverModels(baseUrl: string, apiKey: string): Promise<string[]> {
  try {
    const client = new OpenAiClient({
      baseUrl,
      apiKey,
      model: '',
    });
    return await client.listModels();
  } catch {
    return [];
  }
}

export interface DesktopDevBootstrapOptions {
  discoverModelsFn?: (baseUrl: string, apiKey: string) => Promise<string[]>;
}

/**
 * Si la aplicación se ejecuta en Electron en modo desarrollo con un endpoint
 * local preconfigurado (p. ej. el túnel LiteLLM en Linux en http://127.0.0.1:9191/v1),
 * garantiza que exista en ProfileStorage sin sobrescribir credenciales ni el
 * endpoint activo que el usuario ya haya elegido.
 */
export async function ensureDesktopDevAiEndpoint(
  options: DesktopDevBootstrapOptions = {}
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const desktop = window.evapocketDesktop;
  if (!desktop?.isElectron || !desktop.devAiEndpoint?.baseUrl) {
    return false;
  }

  const devEp = desktop.devAiEndpoint;
  const normalizedUrl = normalizeBaseUrl(devEp.baseUrl);
  if (!normalizedUrl) return false;

  const discoverFn = options.discoverModelsFn ?? defaultDiscoverModels;
  const endpoints = await ProfileStorage.getAiEndpoints();
  const activeId = await ProfileStorage.getActiveAiEndpointId();
  const existing = endpoints.find(
    (ep) => ep.id === devEp.id || normalizeBaseUrl(ep.baseUrl) === normalizedUrl
  );

  if (!existing) {
    const apiKey = devEp.apiKey?.trim() || '';
    const discovered = devEp.discoverModels ? await discoverFn(normalizedUrl, apiKey) : [];
    const defaultModel = devEp.defaultModel?.trim() || discovered[0] || '';
    const models = Array.from(
      new Set([...(defaultModel ? [defaultModel] : []), ...discovered].filter(Boolean))
    );

    const hasValidActive = Boolean(activeId && endpoints.some((ep) => ep.id === activeId));
    const newEndpoint: AiEndpoint = {
      id: devEp.id || 'dev-llmlite-tunnel',
      name: devEp.name?.trim() || 'LiteLLM Local (Tunnel)',
      baseUrl: normalizedUrl,
      apiKey,
      defaultModel,
      models,
    };
    await ProfileStorage.saveAiEndpoint(newEndpoint, !hasValidActive);
    return true;
  }

  const nextApiKey = !existing.apiKey && devEp.apiKey?.trim() ? devEp.apiKey.trim() : existing.apiKey;
  const shouldDiscover = Boolean(
    devEp.discoverModels && (!existing.models || existing.models.length <= 1)
  );
  const discovered = shouldDiscover ? await discoverFn(normalizedUrl, nextApiKey) : [];
  const nextModel =
    !existing.defaultModel && (devEp.defaultModel?.trim() || discovered[0])
      ? devEp.defaultModel?.trim() || discovered[0]
      : existing.defaultModel;

  const prevModels = existing.models || [];
  const nextModels = Array.from(
    new Set([...prevModels, ...(nextModel ? [nextModel] : []), ...discovered].filter(Boolean))
  );
  const modelsChanged =
    nextModels.length !== prevModels.length ||
    nextModels.some((m, idx) => m !== prevModels[idx]);

  if (nextApiKey !== existing.apiKey || nextModel !== existing.defaultModel || modelsChanged) {
    await ProfileStorage.saveAiEndpoint(
      {
        ...existing,
        apiKey: nextApiKey,
        defaultModel: nextModel,
        models: nextModels,
      },
      existing.id === activeId
    );
    return true;
  }

  return false;
}
