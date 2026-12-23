const { contextBridge, ipcRenderer } = require('electron');

const devAiUrl = (process.env.EVAPOCKET_DEV_AI_URL || '').trim().replace(/\/+$/, '');
const devAiDiscoverModels = process.env.EVAPOCKET_DEV_AI_DISCOVER_MODELS !== 'false';
const devAiEndpoint = devAiUrl
  ? {
      id: 'dev-llmlite-tunnel',
      name: (process.env.EVAPOCKET_DEV_AI_NAME || 'LiteLLM Local (Tunnel)').trim(),
      baseUrl: devAiUrl,
      apiKey: (process.env.EVAPOCKET_DEV_AI_API_KEY || '').trim(),
      defaultModel: (process.env.EVAPOCKET_DEV_AI_MODEL || '').trim(),
      discoverModels: devAiDiscoverModels,
    }
  : undefined;

contextBridge.exposeInMainWorld('evapocketDesktop', {
  isElectron: true,
  platform: process.platform,
  ...(devAiEndpoint ? { devAiEndpoint } : {}),
});

contextBridge.exposeInMainWorld('evapocketMoodleWeb', {
  request: (params) => ipcRenderer.invoke('moodle-web:request', params),
  clearSession: (sessionKey) => ipcRenderer.invoke('moodle-web:clear', sessionKey),
});
