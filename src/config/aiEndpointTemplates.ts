export interface EndpointTemplate {
  id: string;
  label: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  hint?: string;
}

export const ENDPOINT_TEMPLATES: readonly EndpointTemplate[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    needsKey: true,
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    name: 'Anthropic (Claude)',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5',
    needsKey: true,
  },
  {
    id: 'google',
    label: 'Google',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    needsKey: true,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    needsKey: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    needsKey: true,
  },
  {
    id: 'groq',
    label: 'Groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'qwen/qwen3.8-27b',
    needsKey: true,
  },
  {
    id: 'ollama_cloud',
    label: 'Ollama Cloud',
    name: 'Ollama Cloud',
    baseUrl: 'https://ollama.com/v1',
    defaultModel: 'gemma4:31b',
    needsKey: true,
    hint: 'Servicio oficial en la nube de Ollama (https://ollama.com/v1). Requiere API key de ollama.com.',
  },
  {
    id: 'openai_compatible',
    label: 'Compatible OpenAI',
    name: 'Servidor compatible OpenAI',
    baseUrl: '',
    defaultModel: '',
    needsKey: false,
    hint: 'Para Ollama local, vLLM, LM Studio, LiteLLM o cualquier servidor compatible con la API de OpenAI.',
  },
];

function normalizeBaseUrl(url: string): string {
  return url
    .trim()
    .replace(/\/+(chat\/completions|models)\/?$/i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

export function findMatchingEndpointTemplate(baseUrl: string): EndpointTemplate | undefined {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!normalized) return undefined;
  return ENDPOINT_TEMPLATES.find(
    (tpl) => tpl.baseUrl.length > 0 && normalizeBaseUrl(tpl.baseUrl) === normalized
  );
}

/**
 * Resuelve qué plantilla debe mostrar el desplegable para una `baseUrl` dada.
 * Si la URL es personalizada (no coincide con un proveedor conocido), mantiene
 * `openai_compatible` en lugar de volver al placeholder "-- Elegir proveedor --".
 */
export function resolveTemplateIdForBaseUrl(
  baseUrl: string,
  currentTemplateId = ''
): string {
  const matched = findMatchingEndpointTemplate(baseUrl);
  if (matched) return matched.id;
  if (baseUrl.trim().length > 0) return 'openai_compatible';
  return currentTemplateId === 'openai_compatible' ? 'openai_compatible' : '';
}
