import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type {
  AiConfig,
  OpenAiMessage,
  OpenAiTool,
  OpenAiToolCall,
  OpenAiChatCompletionResponse,
} from '../../types/ai';

import { resolveApiUrl } from '../network/apiUrl';
import { isLocalEndpointUrl } from '../../utils/aiConfigValidation';

const TRANSIENT_ERROR_RE =
  /unable to resolve host|unknownhostexception|failed to fetch|networkerror|econnreset|etimedout|socket closed|connection reset|unexpected end of stream|eofexception|stream was reset|broken pipe|connection abort|other side closed|terminated|premature close/i;

const RATE_LIMIT_ERROR_RE =
  /\[LLM API Error 429\]|rate[ _-]?limit|resource_exhausted|too many requests/i;

const DAILY_QUOTA_RE =
  /perday|per_day|requests per day|tokens per day|daily (?:limit|quota)|GenerateRequestsPerDay|\bRPD\b|\bTPD\b/i;

export class RateLimitError extends Error {
  readonly status = 429;
  readonly retryAfterMs?: number;
  readonly isDailyQuota: boolean;

  constructor(message: string, options?: { retryAfterMs?: number; isDailyQuota?: boolean }) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfterMs = options?.retryAfterMs;
    this.isDailyQuota = Boolean(options?.isDailyQuota);
  }
}

export class ServiceUnavailableError extends Error {
  readonly status = 503;
  readonly retryAfterMs?: number;

  constructor(message: string, options?: { retryAfterMs?: number }) {
    super(message);
    this.name = 'ServiceUnavailableError';
    this.retryAfterMs = options?.retryAfterMs;
  }
}

export function isServiceUnavailableError(err: unknown): boolean {
  if (err instanceof ServiceUnavailableError) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\[LLM API Error 503\]|high demand|overloaded|service unavailable/i.test(msg);
}

export function isTransientNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return TRANSIENT_ERROR_RE.test(msg);
}

export function isRateLimitError(err: unknown): boolean {
  if (err instanceof RateLimitError) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return RATE_LIMIT_ERROR_RE.test(msg);
}

export function isDailyQuotaError(err: unknown): boolean {
  if (err instanceof RateLimitError && err.isDailyQuota) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return DAILY_QUOTA_RE.test(msg);
}

/**
 * Extrae el tiempo de espera sugerido (ms) desde la cabecera HTTP `Retry-After`
 * o desde el cuerpo del error de Google AI Studio (`retryDelay: "14s"`) / Groq (`try again in 8.2s`).
 */
export function parseRetryAfterMs(
  retryAfterHeader: string | null | undefined,
  bodyText: string
): number | undefined {
  const clamp = (ms: number) => Math.min(65000, Math.max(500, Math.ceil(ms)));

  if (retryAfterHeader) {
    const secs = Number(retryAfterHeader.trim());
    if (!Number.isNaN(secs) && secs > 0) {
      return clamp(secs * 1000);
    }
  }

  const delayMatch =
    bodyText.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i) ||
    bodyText.match(/(?:retry|try again)\s+in\s+(\d+(?:\.\d+)?)\s*s/i);
  if (delayMatch) {
    const secs = Number(delayMatch[1]);
    if (!Number.isNaN(secs) && secs > 0) {
      return clamp(secs * 1000);
    }
  }

  return undefined;
}

function extractApiErrorDetail(errJson: unknown, fallback: string): string {
  const obj = Array.isArray(errJson) ? errJson[0] : errJson;
  if (obj && typeof obj === 'object' && 'error' in obj) {
    const errVal = (obj as Record<string, unknown>).error;
    if (typeof errVal === 'string' && errVal.trim()) return errVal.trim();
    if (errVal && typeof errVal === 'object') {
      const msg = (errVal as Record<string, unknown>).message;
      if (typeof msg === 'string' && msg.trim()) return msg.trim();
      return JSON.stringify(errVal);
    }
  }
  return fallback;
}

export class OpenAiClient {
  private config: AiConfig;
  private retryDelayMs: number;
  private rateLimitBaseDelayMs: number;
  private maxRateLimitRetries: number;

  constructor(
    config: AiConfig,
    retryDelayMs = 1200,
    rateLimitBaseDelayMs = 5000,
    maxRateLimitRetries = 3
  ) {
    this.config = config;
    this.retryDelayMs = retryDelayMs;
    this.rateLimitBaseDelayMs = rateLimitBaseDelayMs;
    this.maxRateLimitRetries = maxRateLimitRetries;
  }

  private computeRateLimitWaitMs(err: { retryAfterMs?: number }, attempt: number): number {
    if (this.rateLimitBaseDelayMs <= 0) return 0;
    if (err.retryAfterMs && this.rateLimitBaseDelayMs >= 100) {
      return err.retryAfterMs;
    }
    const backoff = this.rateLimitBaseDelayMs * Math.pow(2, attempt);
    const jitter = this.rateLimitBaseDelayMs >= 100 ? Math.floor(Math.random() * 1500) : 0;
    return Math.min(60000, backoff + jitter);
  }

  get model(): string {
    return this.config.model;
  }

  get endpoint(): string {
    const base = this.config.baseUrl.trim().replace(/\/+$/, '');
    if (base.endsWith('/chat/completions') || base.endsWith('/api/chat')) {
      return base;
    }
    return `${base}/chat/completions`;
  }

  get modelsEndpoint(): string {
    const base = this.config.baseUrl.trim().replace(/\/+$/, '');
    if (base.endsWith('/chat/completions')) {
      return base.replace(/\/chat\/completions$/, '/models');
    }
    if (base.endsWith('/api/chat')) {
      return base.replace(/\/api\/chat$/, '/api/tags');
    }
    return `${base}/models`;
  }

  async createChatCompletion(params: {
    messages: OpenAiMessage[];
    tools?: OpenAiTool[];
    temperature?: number;
    onRateLimitWait?: (waitMs: number, attempt: number, maxAttempts: number) => void;
  }): Promise<OpenAiChatCompletionResponse> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 EvaPocket/1.0',
    };

    const cleanKey = this.config.apiKey
      ? this.config.apiKey.trim().replace(/^Bearer\s+/i, '')
      : '';
    if (cleanKey.length > 0) {
      headers['Authorization'] = `Bearer ${cleanKey}`;
    }

    const payload: Record<string, unknown> = {
      model: this.config.model.trim(),
      messages: params.messages,
      temperature: params.temperature ?? this.config.temperature ?? 0.2,
      stream: false,
    };

    if (params.tools && params.tools.length > 0) {
      payload.tools = params.tools;
      payload.tool_choice = 'auto';
    }

    const executeRequest = async (): Promise<unknown> => {
      if (Capacitor.isNativePlatform()) {
        const isLocal = isLocalEndpointUrl(this.config.baseUrl);
        const nativeHeaders: Record<string, string> = isLocal
          ? { ...headers, Connection: 'close' }
          : headers;
        const res = await CapacitorHttp.post({
          url: this.endpoint,
          headers: nativeHeaders,
          data: payload,
          connectTimeout: 20000,
          readTimeout: isLocal ? 300000 : 120000,
        });

        if (res.status >= 400) {
          const errorMsg = extractApiErrorDetail(res.data, `Error HTTP ${res.status}`);
          if (res.status === 429) {
            const retryHeader = res.headers?.['retry-after'] ?? res.headers?.['Retry-After'];
            throw new RateLimitError(`[LLM API Error 429] ${errorMsg}`, {
              retryAfterMs: parseRetryAfterMs(retryHeader, errorMsg),
              isDailyQuota: DAILY_QUOTA_RE.test(errorMsg),
            });
          }
          if (res.status === 503) {
            const retryHeader = res.headers?.['retry-after'] ?? res.headers?.['Retry-After'];
            throw new ServiceUnavailableError(`[LLM API Error 503] ${errorMsg}`, {
              retryAfterMs: parseRetryAfterMs(retryHeader, errorMsg),
            });
          }
          throw new Error(`[LLM API Error ${res.status}] ${errorMsg}`);
        }
        return res.data;
      }

      const targetUrl = resolveApiUrl(this.endpoint);
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        let errDetail = `${res.status} ${res.statusText}`;
        try {
          const errJson = await res.json();
          errDetail = extractApiErrorDetail(errJson, errDetail);
        } catch {
          // ignore
        }
        if (res.status === 429) {
          const retryHeader = res.headers?.get?.('retry-after');
          throw new RateLimitError(`[LLM API Error 429] ${errDetail}`, {
            retryAfterMs: parseRetryAfterMs(retryHeader, errDetail),
            isDailyQuota: DAILY_QUOTA_RE.test(errDetail),
          });
        }
        if (res.status === 503) {
          const retryHeader = res.headers?.get?.('retry-after');
          throw new ServiceUnavailableError(`[LLM API Error 503] ${errDetail}`, {
            retryAfterMs: parseRetryAfterMs(retryHeader, errDetail),
          });
        }
        throw new Error(`[LLM API Error ${res.status}] ${errDetail}`);
      }

      return await res.json();
    };

    let responseData: unknown;
    let transientRetries = 0;
    let rateLimitRetries = 0;
    let serviceUnavailableRetries = 0;
    const max503Retries = Math.min(this.maxRateLimitRetries, 2);
    while (true) {
      try {
        responseData = await executeRequest();
        break;
      } catch (err) {
        if (err instanceof RateLimitError && !err.isDailyQuota && rateLimitRetries < this.maxRateLimitRetries) {
          const waitMs = this.computeRateLimitWaitMs(err, rateLimitRetries);
          rateLimitRetries++;
          params.onRateLimitWait?.(waitMs, rateLimitRetries, this.maxRateLimitRetries);
          if (waitMs > 0) {
            await new Promise((r) => setTimeout(r, waitMs));
          }
          continue;
        }
        if (err instanceof ServiceUnavailableError && serviceUnavailableRetries < max503Retries) {
          const waitMs = this.computeRateLimitWaitMs(err, serviceUnavailableRetries);
          serviceUnavailableRetries++;
          params.onRateLimitWait?.(waitMs, serviceUnavailableRetries, max503Retries);
          if (waitMs > 0) {
            await new Promise((r) => setTimeout(r, waitMs));
          }
          continue;
        }
        if (isTransientNetworkError(err) && transientRetries < 1) {
          transientRetries++;
          if (this.retryDelayMs > 0) {
            await new Promise((r) => setTimeout(r, this.retryDelayMs));
          }
          continue;
        }
        throw err;
      }
    }

    const raw = responseData as Record<string, unknown>;

    // Soporte nativo para respuestas de Ollama (/api/chat) que devuelven { message: { ... } }
    if (raw && raw.message && !raw.choices) {
      return {
        id: String(raw.created_at || Date.now()),
        object: 'chat.completion',
        created: Date.now(),
        model: String(raw.model || this.config.model),
        choices: [
          {
            index: 0,
            message: raw.message as OpenAiMessage,
            finish_reason: raw.done ? 'stop' : 'stop',
          },
        ],
      };
    }

    return responseData as OpenAiChatCompletionResponse;
  }

  /**
   * Ejecuta chat/completions con streaming SSE (stream: true) entregando tokens en vivo.
   * Si el endpoint no soporta SSE o falla CORS en móvil, hace fallback automático a createChatCompletion.
   */
  async createChatCompletionStream(params: {
    messages: OpenAiMessage[];
    tools?: OpenAiTool[];
    temperature?: number;
    onToken?: (delta: string) => void;
    onReasoningToken?: (delta: string) => void;
    onRateLimitWait?: (waitMs: number, attempt: number, maxAttempts: number) => void;
  }): Promise<OpenAiChatCompletionResponse> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 EvaPocket/1.0',
    };

    const cleanKey = this.config.apiKey
      ? this.config.apiKey.trim().replace(/^Bearer\s+/i, '')
      : '';
    if (cleanKey.length > 0) {
      headers['Authorization'] = `Bearer ${cleanKey}`;
    }

    const payload: Record<string, unknown> = {
      model: this.config.model.trim(),
      messages: params.messages,
      temperature: params.temperature ?? this.config.temperature ?? 0.2,
      stream: true,
    };

    if (params.tools && params.tools.length > 0) {
      payload.tools = params.tools;
      payload.tool_choice = 'auto';
    }

    const targetUrl = Capacitor.isNativePlatform()
      ? this.endpoint
      : resolveApiUrl(this.endpoint);

    let res: Response;
    let rateLimitRetries = 0;
    let serviceUnavailableRetries = 0;
    const max503Retries = Math.min(this.maxRateLimitRetries, 2);
    while (true) {
      try {
        res = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
      } catch {
        // Fallback automático a CapacitorHttp / no-stream (p. ej. CORS bloqueado en servidor local)
        return this.createChatCompletion({
          messages: params.messages,
          tools: params.tools,
          temperature: params.temperature,
          onRateLimitWait: params.onRateLimitWait,
        });
      }

      if (res.ok) break;

      let errDetail = `${res.status} ${res.statusText}`;
      try {
        const errJson = await res.json();
        errDetail = extractApiErrorDetail(errJson, errDetail);
      } catch {
        // ignore
      }

      if (res.status === 429) {
        const retryHeader = res.headers?.get?.('retry-after');
        const rlErr = new RateLimitError(`[LLM API Error 429] ${errDetail}`, {
          retryAfterMs: parseRetryAfterMs(retryHeader, errDetail),
          isDailyQuota: DAILY_QUOTA_RE.test(errDetail),
        });
        if (!rlErr.isDailyQuota && rateLimitRetries < this.maxRateLimitRetries) {
          const waitMs = this.computeRateLimitWaitMs(rlErr, rateLimitRetries);
          rateLimitRetries++;
          params.onRateLimitWait?.(waitMs, rateLimitRetries, this.maxRateLimitRetries);
          if (waitMs > 0) {
            await new Promise((r) => setTimeout(r, waitMs));
          }
          continue;
        }
        throw rlErr;
      }

      if (res.status === 503) {
        const retryHeader = res.headers?.get?.('retry-after');
        const suErr = new ServiceUnavailableError(`[LLM API Error 503] ${errDetail}`, {
          retryAfterMs: parseRetryAfterMs(retryHeader, errDetail),
        });
        if (serviceUnavailableRetries < max503Retries) {
          const waitMs = this.computeRateLimitWaitMs(suErr, serviceUnavailableRetries);
          serviceUnavailableRetries++;
          params.onRateLimitWait?.(waitMs, serviceUnavailableRetries, max503Retries);
          if (waitMs > 0) {
            await new Promise((r) => setTimeout(r, waitMs));
          }
          continue;
        }
        throw suErr;
      }

      throw new Error(`[LLM API Error ${res.status}] ${errDetail}`);
    }

    // Si el servidor devolvió JSON normal en lugar de SSE (o no hay ReadableStream), parsear directo
    const contentType = res.headers?.get?.('content-type') || '';
    if (!res.body || typeof res.body.getReader !== 'function' || contentType.includes('application/json')) {
      const json = (await res.json()) as OpenAiChatCompletionResponse;
      const content = json.choices?.[0]?.message?.content;
      if (typeof content === 'string' && content) {
        params.onToken?.(content);
      }
      return json;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let content = '';
    let reasoningContent = '';
    let finishReason = 'stop';
    let responseId = String(Date.now());
    let responseModel = this.config.model.trim();
    const toolCallsByIndex = new Map<number, OpenAiToolCall>();

    const processLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) return;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') return;

      try {
        const chunk = JSON.parse(dataStr) as Record<string, unknown>;
        if (typeof chunk.id === 'string') responseId = chunk.id;
        if (typeof chunk.model === 'string') responseModel = chunk.model;

        const choices = chunk.choices as Array<Record<string, unknown>> | undefined;
        const first = choices?.[0];
        if (!first) return;

        if (typeof first.finish_reason === 'string' && first.finish_reason) {
          finishReason = first.finish_reason;
        }

        const delta = first.delta as Record<string, unknown> | undefined;
        if (!delta) return;

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          content += delta.content;
          params.onToken?.(delta.content);
        }

        const reasoningDelta =
          typeof delta.reasoning_content === 'string'
            ? delta.reasoning_content
            : typeof delta.reasoning === 'string'
              ? delta.reasoning
              : '';
        if (reasoningDelta) {
          reasoningContent += reasoningDelta;
          params.onReasoningToken?.(reasoningDelta);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls as Array<Record<string, unknown>>) {
            const idx = typeof tc.index === 'number' ? tc.index : 0;
            const existing = toolCallsByIndex.get(idx) || {
              id: '',
              type: 'function' as const,
              function: { name: '', arguments: '' },
            };
            if (typeof tc.id === 'string' && tc.id) existing.id = tc.id;
            if (tc.extra_content && typeof tc.extra_content === 'object') {
              existing.extra_content = {
                ...(existing.extra_content || {}),
                ...(tc.extra_content as Record<string, unknown>),
              };
            }
            const fn = tc.function as Record<string, unknown> | undefined;
            if (fn) {
              if (typeof fn.name === 'string') existing.function.name += fn.name;
              if (typeof fn.arguments === 'string') existing.function.arguments += fn.arguments;
            }
            toolCallsByIndex.set(idx, existing);
          }
        }
      } catch {
        // Ignorar líneas parciales o malformadas
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
          processLine(line);
        }
      }
      if (buffer.trim()) {
        processLine(buffer);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }

    const toolCalls = Array.from(toolCallsByIndex.entries())
      .sort(([a], [b]) => a - b)
      .map(([, tc]) => tc);

    return {
      id: responseId,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: responseModel,
      choices: [
        {
          index: 0,
          finish_reason: toolCalls.length > 0 ? 'tool_calls' : finishReason,
          message: {
            role: 'assistant',
            content,
            ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
          },
        },
      ],
    };
  }

  async listModels(): Promise<string[]> {
    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 EvaPocket/1.0',
    };

    const cleanKey = this.config.apiKey
      ? this.config.apiKey.trim().replace(/^Bearer\s+/i, '')
      : '';
    if (cleanKey.length > 0) {
      headers['Authorization'] = `Bearer ${cleanKey}`;
    }

    let responseData: unknown;

    if (Capacitor.isNativePlatform()) {
      const isLocal = isLocalEndpointUrl(this.config.baseUrl);
      const nativeHeaders: Record<string, string> = isLocal
        ? { ...headers, Connection: 'close' }
        : headers;
      const res = await CapacitorHttp.get({
        url: this.modelsEndpoint,
        headers: nativeHeaders,
      });

      if (res.status >= 400) {
        throw new Error(`[HTTP ${res.status}] Error al obtener lista de modelos`);
      }
      responseData = res.data;
    } else {
      const targetUrl = resolveApiUrl(this.modelsEndpoint);
      const res = await fetch(targetUrl, {
        method: 'GET',
        headers,
      });

      if (!res.ok) {
        throw new Error(`[HTTP ${res.status}] Error al obtener lista de modelos`);
      }
      responseData = await res.json();
    }

    const raw = responseData as Record<string, unknown>;
    const modelNames: string[] = [];

    // Formato estándar OpenAI: { data: [{ id: "nombre-modelo" }] }
    if (raw && Array.isArray(raw.data)) {
      for (const item of raw.data) {
        if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'string') {
          modelNames.push(item.id);
        }
      }
    } else if (raw && Array.isArray(raw.models)) {
      // Formato nativo Ollama: { models: [{ name: "gemma4:31b" }] }
      for (const item of raw.models) {
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const name = rec.name ?? rec.id;
          if (typeof name === 'string') {
            modelNames.push(name);
          }
        }
      }
    }

    return modelNames.sort();
  }
}

