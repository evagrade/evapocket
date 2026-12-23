import type { AiConfig } from '../types/ai';

/**
 * Determina si una URL de endpoint apunta a un servidor local/LAN
 * (como Ollama o vLLM en red local) donde la API Key es opcional.
 */
export function isLocalEndpointUrl(baseUrl: string): boolean {
  const trimmed = baseUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.lan')
    ) {
      return true;
    }
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    const match172 = host.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
    if (match172) {
      const secondOctet = Number(match172[1]);
      if (secondOctet >= 16 && secondOctet <= 31) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Devuelve un aviso amigable y accionable si el usuario aún no ha configurado
 * un motor de Inteligencia Artificial listo para usar, o null si es válido.
 */
export function getMissingAiConfigMessage(aiConfig: AiConfig): string | null {
  const baseUrl = aiConfig.baseUrl?.trim() || '';
  const model = aiConfig.model?.trim() || '';
  const apiKey = aiConfig.apiKey?.trim() || '';

  if (!baseUrl || !model) {
    return [
      '⚠️ **Todavía no has configurado ningún motor de Inteligencia Artificial.**',
      '',
      'Para poder responderte y ayudarte a corregir entregas, EvaPocket necesita conectarse a un proveedor de IA:',
      '1. Toca el icono **⚙️** arriba a la derecha.',
      '2. Entra en la pestaña **IA** y añade un endpoint (por ejemplo **Google Gemini** o **Groq**, ambos con capa gratuita, o **Ollama** en tu red local).',
      '3. Elige un modelo, pega tu **API Key** si usas un servicio en la nube y pulsa **Guardar**.',
    ].join('\n');
  }

  if (!isLocalEndpointUrl(baseUrl) && !apiKey) {
    return [
      '⚠️ **Falta configurar tu clave de API (API Key) de Inteligencia Artificial.**',
      '',
      'EvaPocket ya está conectado a Moodle, pero necesita una clave de un proveedor de IA para generar respuestas:',
      '1. Toca el icono **⚙️** arriba a la derecha.',
      '2. En la pestaña **IA**, selecciona tu proveedor (por ejemplo **Google Gemini** o **Groq**, gratis para uso docente) o configura **Ollama Local** si prefieres trabajar sin clave.',
      '3. Pega tu **API Key** y pulsa **Guardar**.',
    ].join('\n');
  }

  return null;
}

/**
 * Traduce errores técnicos del proveedor LLM a mensajes comprensibles
 * con pasos concretos para que cualquier docente sepa cómo resolverlos.
 */
export function formatFriendlyAiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);

  if (/LLM API Error 401|LLM API Error 403/i.test(raw)) {
    return [
      '❌ **Clave de API no válida o sin permisos.**',
      '',
      'El proveedor de IA ha rechazado la autenticación. Abre **⚙️ Ajustes → IA** y comprueba que tu **API Key** esté bien pegada (sin espacios extra) y siga activa.',
    ].join('\n');
  }

  if (/LLM API Error 400/i.test(raw)) {
    const detail = raw.replace(/^\[LLM API Error 400\]\s*/i, '').trim();
    const hasUsefulDetail =
      detail.length > 0 && !/^400(\s+bad\s+request)?$/i.test(detail) && !/^Error HTTP 400$/i.test(detail);
    return [
      '❌ **El proveedor de IA rechazó la petición (HTTP 400).**',
      '',
      'Suele ocurrir cuando falta configurar la **API Key**, la clave no es válida o el **modelo** elegido no es compatible con ese proveedor.',
      'Abre **⚙️ Ajustes → IA**, verifica tu endpoint y pulsa **Probar conexión**.',
      ...(hasUsefulDetail ? ['', `> Detalle: \`${detail.slice(0, 220)}\``] : []),
    ].join('\n');
  }

  if (/LLM API Error 404/i.test(raw)) {
    return [
      '❌ **No se encontró el modelo o la dirección del servidor de IA (HTTP 404).**',
      '',
      'Abre **⚙️ Ajustes → IA**, comprueba la **URL Base** y pulsa **Cargar modelos** para seleccionar un modelo válido.',
    ].join('\n');
  }

  if (/LLM API Error 429/i.test(raw)) {
    return [
      '⏳ **Has alcanzado el límite temporal de peticiones de tu proveedor de IA (HTTP 429).**',
      '',
      'Espera unos segundos y vuelve a intentarlo, o cambia a otro modelo/proveedor en **⚙️ Ajustes → IA**.',
    ].join('\n');
  }

  if (
    /failed to fetch|networkerror|load failed|err_connection|econnrefused|timeout|unexpected end of stream|eofexception|stream was reset|socket closed|connection reset|broken pipe|unable to resolve host/i.test(
      raw
    )
  ) {
    return [
      '📡 **Se cortó la conexión con el servidor de IA.**',
      '',
      'Suele ser un corte puntual de red o del servidor. Pulsa **🔄 Reintentar** abajo (o, si usas Ollama/vLLM local, comprueba que tu PC esté encendido y en la misma red Wi-Fi).',
    ].join('\n');
  }

  return `❌ Error: ${raw}`;
}

/**
 * Acorta un identificador de modelo para mostrarlo en espacios compactos (como la cabecera),
 * quitando prefijos de proveedor (p. ej. `meta-llama/`, `google/`, `models/`) y el sufijo `:latest`.
 */
export function formatShortModelName(model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return '';
  const parts = trimmed.split('/').filter(Boolean);
  const base = parts.length > 0 ? parts[parts.length - 1] : trimmed;
  return base.replace(/:latest$/i, '');
}

/**
 * Devuelve una etiqueta breve y reconocible del endpoint de IA activo
 * (priorizando el nombre guardado por el usuario y cayendo al proveedor/host si no existe).
 */
export function inferAiEndpointLabel(baseUrl: string, endpointName?: string | null): string {
  const named = endpointName?.trim();
  if (named) return named;

  const trimmed = baseUrl.trim();
  if (!trimmed) return '';

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    if (isLocalEndpointUrl(trimmed)) {
      return parsed.port === '11434' ? 'Ollama' : 'Local';
    }
    if (host.includes('generativelanguage.googleapis.com')) return 'Gemini';
    if (host.includes('groq.com')) return 'Groq';
    if (host.includes('openrouter.ai')) return 'OpenRouter';
    if (host.includes('openai.com')) return 'OpenAI';
    if (host.includes('anthropic.com')) return 'Anthropic';
    if (host.includes('deepseek.com')) return 'DeepSeek';
    if (host.includes('mistral.ai')) return 'Mistral';
    if (host.includes('ollama.com')) return 'Ollama Cloud';

    return host.replace(/^(api|www)\./, '');
  } catch {
    return '';
  }
}
