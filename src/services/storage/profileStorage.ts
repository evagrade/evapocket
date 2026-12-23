import { Preferences } from '@capacitor/preferences';
import type { MoodleProfile } from '../../types/moodle';

import type { AiConfig, AiEndpoint } from '../../types/ai';

const STORAGE_KEYS = {
  PROFILES: 'evapocket_moodle_profiles',
  ACTIVE_PROFILE_ID: 'evapocket_active_profile_id',
  GEMINI_API_KEY: 'evapocket_gemini_api_key',
  AI_CONFIG: 'evapocket_ai_config',
  AI_ENDPOINTS: 'evapocket_ai_endpoints',
  ACTIVE_AI_ENDPOINT_ID: 'evapocket_active_ai_endpoint_id',
};

export const DEFAULT_AI_CONFIG: AiConfig = {
  baseUrl: '',
  apiKey: '',
  model: '',
  temperature: 0.2,
  gradePublishMode: 'confirm',
  includeRubricBreakdownInFeedback: true,
  doubleCheckGradingMode: 'off',
};

export const ProfileStorage = {
  async getProfiles(): Promise<MoodleProfile[]> {
    try {
      const { value } = await Preferences.get({ key: STORAGE_KEYS.PROFILES });
      if (!value) return [];
      return JSON.parse(value) as MoodleProfile[];
    } catch {
      return [];
    }
  },

  async saveProfile(profile: MoodleProfile): Promise<void> {
    const profiles = await this.getProfiles();
    const existingIndex = profiles.findIndex((p) => p.id === profile.id);

    if (existingIndex >= 0) {
      profiles[existingIndex] = profile;
    } else {
      profiles.push(profile);
    }

    await Preferences.set({
      key: STORAGE_KEYS.PROFILES,
      value: JSON.stringify(profiles),
    });

    // Si es el primer perfil o se marca como activo, guardamos como activo
    const activeId = await this.getActiveProfileId();
    if (!activeId || profile.active) {
      await this.setActiveProfile(profile.id);
    }
  },

  async deleteProfile(id: string): Promise<void> {
    const profiles = await this.getProfiles();
    const updated = profiles.filter((p) => p.id !== id);
    await Preferences.set({
      key: STORAGE_KEYS.PROFILES,
      value: JSON.stringify(updated),
    });

    const activeId = await this.getActiveProfileId();
    if (activeId === id) {
      const nextActive = updated[0]?.id || '';
      await Preferences.set({
        key: STORAGE_KEYS.ACTIVE_PROFILE_ID,
        value: nextActive,
      });
    }
  },

  async getActiveProfileId(): Promise<string | null> {
    try {
      const { value } = await Preferences.get({ key: STORAGE_KEYS.ACTIVE_PROFILE_ID });
      return value || null;
    } catch {
      return null;
    }
  },

  async setActiveProfile(id: string): Promise<void> {
    await Preferences.set({
      key: STORAGE_KEYS.ACTIVE_PROFILE_ID,
      value: id,
    });
  },

  async getActiveProfile(): Promise<MoodleProfile | null> {
    const profiles = await this.getProfiles();
    if (profiles.length === 0) return null;

    const activeId = await this.getActiveProfileId();
    if (!activeId) return profiles[0];

    const match = profiles.find((p) => p.id === activeId);
    return match || profiles[0];
  },

  async getGeminiApiKey(): Promise<string> {
    try {
      const { value } = await Preferences.get({ key: STORAGE_KEYS.GEMINI_API_KEY });
      return value || '';
    } catch {
      return '';
    }
  },

  async setGeminiApiKey(apiKey: string): Promise<void> {
    await Preferences.set({
      key: STORAGE_KEYS.GEMINI_API_KEY,
      value: apiKey.trim(),
    });
  },

  async getAiConfig(): Promise<AiConfig> {
    try {
      const { value } = await Preferences.get({ key: STORAGE_KEYS.AI_CONFIG });
      if (!value) {
        // Fallback a API key anterior si existía
        const legacyKey = await this.getGeminiApiKey();
        return { ...DEFAULT_AI_CONFIG, apiKey: legacyKey };
      }
      return { ...DEFAULT_AI_CONFIG, ...JSON.parse(value) };
    } catch {
      return DEFAULT_AI_CONFIG;
    }
  },

  async saveAiConfig(config: AiConfig): Promise<void> {
    await Preferences.set({
      key: STORAGE_KEYS.AI_CONFIG,
      value: JSON.stringify(config),
    });
    // Sincronizar legacy gemini key
    if (config.apiKey) {
      await this.setGeminiApiKey(config.apiKey);
    }
  },

  async getAiEndpoints(): Promise<AiEndpoint[]> {
    try {
      const { value } = await Preferences.get({ key: STORAGE_KEYS.AI_ENDPOINTS });
      if (value !== null && value !== undefined) {
        const parsed = JSON.parse(value) as AiEndpoint[];
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch {
      // fallback a migración
    }

    // Migración automática: solo si existía una AiConfig guardada previamente
    try {
      const { value: legacyCfg } = await Preferences.get({ key: STORAGE_KEYS.AI_CONFIG });
      if (!legacyCfg) return [];
      const current = { ...DEFAULT_AI_CONFIG, ...JSON.parse(legacyCfg) } as AiConfig;
      if (!current.baseUrl) return [];
      let inferredName = 'Endpoint predeterminado';
      try {
        inferredName = new URL(current.baseUrl).hostname;
      } catch {
        // ignore
      }
      const migrated: AiEndpoint = {
        id: 'default-endpoint',
        name: inferredName,
        baseUrl: current.baseUrl,
        apiKey: current.apiKey || '',
        defaultModel: current.model || DEFAULT_AI_CONFIG.model,
        models: current.model ? [current.model] : [],
      };
      return [migrated];
    } catch {
      return [];
    }
  },

  async getActiveAiEndpointId(): Promise<string | null> {
    try {
      const { value } = await Preferences.get({ key: STORAGE_KEYS.ACTIVE_AI_ENDPOINT_ID });
      return value || null;
    } catch {
      return null;
    }
  },

  async saveAiEndpoint(endpoint: AiEndpoint, makeActive = true): Promise<AiEndpoint[]> {
    const cleaned: AiEndpoint = {
      ...endpoint,
      name: endpoint.name.trim() || endpoint.baseUrl.trim(),
      baseUrl: endpoint.baseUrl.trim().replace(/\/+$/, ''),
      apiKey: endpoint.apiKey?.trim().replace(/^Bearer\s+/i, '') || '',
      defaultModel: endpoint.defaultModel.trim(),
      models: endpoint.models ? Array.from(new Set(endpoint.models.filter(Boolean))) : undefined,
    };

    const list = await this.getAiEndpoints();
    const idx = list.findIndex((e) => e.id === cleaned.id);
    if (idx >= 0) {
      list[idx] = cleaned;
    } else {
      list.push(cleaned);
    }

    await Preferences.set({
      key: STORAGE_KEYS.AI_ENDPOINTS,
      value: JSON.stringify(list),
    });

    const activeId = await this.getActiveAiEndpointId();
    if (makeActive || !activeId || activeId === cleaned.id) {
      await this.setActiveAiEndpoint(cleaned.id, list);
    }

    return list;
  },

  async setActiveAiEndpoint(id: string, knownList?: AiEndpoint[]): Promise<AiEndpoint | null> {
    const list = knownList || (await this.getAiEndpoints());
    const match = list.find((e) => e.id === id);
    if (!match) return null;

    await Preferences.set({
      key: STORAGE_KEYS.ACTIVE_AI_ENDPOINT_ID,
      value: match.id,
    });

    const prevConfig = await this.getAiConfig();
    await this.saveAiConfig({
      ...prevConfig,
      baseUrl: match.baseUrl,
      apiKey: match.apiKey,
      model: match.defaultModel,
    });

    return match;
  },

  async deleteAiEndpoint(id: string): Promise<AiEndpoint[]> {
    const list = await this.getAiEndpoints();
    const updated = list.filter((e) => e.id !== id);
    await Preferences.set({
      key: STORAGE_KEYS.AI_ENDPOINTS,
      value: JSON.stringify(updated),
    });

    const activeId = await this.getActiveAiEndpointId();
    if (updated.length === 0) {
      await Preferences.remove({ key: STORAGE_KEYS.ACTIVE_AI_ENDPOINT_ID });
      const prevConfig = await this.getAiConfig();
      await this.saveAiConfig({
        ...prevConfig,
        baseUrl: '',
        apiKey: '',
        model: '',
      });
    } else if (activeId === id) {
      await this.setActiveAiEndpoint(updated[0].id, updated);
    }

    return updated;
  },

  async clearAll(): Promise<void> {
    await Preferences.remove({ key: STORAGE_KEYS.PROFILES });
    await Preferences.remove({ key: STORAGE_KEYS.ACTIVE_PROFILE_ID });
    await Preferences.remove({ key: STORAGE_KEYS.GEMINI_API_KEY });
    await Preferences.remove({ key: STORAGE_KEYS.AI_CONFIG });
    await Preferences.remove({ key: STORAGE_KEYS.AI_ENDPOINTS });
    await Preferences.remove({ key: STORAGE_KEYS.ACTIVE_AI_ENDPOINT_ID });
  },
};
