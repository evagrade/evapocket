import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import {
  OpenAiClient,
  RateLimitError,
  ServiceUnavailableError,
  isServiceUnavailableError,
  isTransientNetworkError,
  isDailyQuotaError,
  parseRetryAfterMs,
} from './OpenAiClient';
import type { AiConfig } from '../../types/ai';

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
  },
  CapacitorHttp: {
    post: vi.fn(),
    get: vi.fn(),
  },
}));

describe('OpenAiClient', () => {
  const mockConfig: AiConfig = {
    baseUrl: 'http://192.168.1.100:11434/v1',
    apiKey: '',
    model: 'qwen2.5:7b',
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(CapacitorHttp.post).mockReset();
    vi.mocked(CapacitorHttp.get).mockReset();
  });

  it('normaliza el endpoint correctamente', () => {
    const client1 = new OpenAiClient({
      ...mockConfig,
      baseUrl: 'http://localhost:11434/v1/',
    });
    expect(client1.endpoint).toBe('http://localhost:11434/v1/chat/completions');

    const client2 = new OpenAiClient({
      ...mockConfig,
      baseUrl: 'https://api.openai.com/v1/chat/completions',
    });
    expect(client2.endpoint).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('realiza petición sin header Authorization si no hay apiKey (caso Ollama/vLLM local)', async () => {
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: string = '';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url, options) => {
        capturedHeaders = options.headers;
        capturedBody = options.body;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Hola desde Ollama' },
                finish_reason: 'stop',
              },
            ],
          }),
        };
      })
    );

    const client = new OpenAiClient(mockConfig);
    const res = await client.createChatCompletion({
      messages: [{ role: 'user', content: 'Hola' }],
    });

    expect(capturedHeaders['Authorization']).toBeUndefined();
    expect(capturedHeaders['Content-Type']).toBe('application/json');
    expect(JSON.parse(capturedBody).model).toBe('qwen2.5:7b');
    expect(res.choices[0].message.content).toBe('Hola desde Ollama');
  });

  it('incluye Authorization Bearer cuando se especifica apiKey', async () => {
    let capturedHeaders: Record<string, string> = {};

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url, options) => {
        capturedHeaders = options.headers;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Respuesta' },
                finish_reason: 'stop',
              },
            ],
          }),
        };
      })
    );

    const client = new OpenAiClient({
      ...mockConfig,
      apiKey: 'sk-groq-fake-1234',
    });

    await client.createChatCompletion({
      messages: [{ role: 'user', content: 'Test' }],
    });

    expect(capturedHeaders['Authorization']).toBe('Bearer sk-groq-fake-1234');
  });

  it('lanza error si la respuesta HTTP es un error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: async () => ({
          error: { message: 'Clave API incorrecta' },
        }),
      })
    );

    const client = new OpenAiClient(mockConfig);
    await expect(
      client.createChatCompletion({
        messages: [{ role: 'user', content: 'Test' }],
      })
    ).rejects.toThrow('LLM API Error 401');
  });

  it('soporta endpoint y respuesta nativa de Ollama /api/chat con apiKey', async () => {
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: string = '';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url, options) => {
        capturedHeaders = options.headers;
        capturedBody = options.body;
        return {
          ok: true,
          json: async () => ({
            model: 'gemma4:31b',
            created_at: '2026-10-01T17:39:00Z',
            message: {
              role: 'assistant',
              content: '¡Hola desde Ollama Cloud!',
            },
            done: true,
          }),
        };
      })
    );

    const client = new OpenAiClient({
      baseUrl: 'https://ollama.com/api/chat',
      apiKey: 'ollama_secret_key_123',
      model: 'gemma4:31b',
    });

    const res = await client.createChatCompletion({
      messages: [{ role: 'user', content: 'Hola' }],
    });

    expect(client.endpoint).toBe('https://ollama.com/api/chat');
    expect(capturedHeaders['Authorization']).toBe('Bearer ollama_secret_key_123');
    expect(JSON.parse(capturedBody).stream).toBe(false);
    expect(res.choices[0].message.content).toBe('¡Hola desde Ollama Cloud!');
  });

  it('normaliza modelsEndpoint correctamente', () => {
    const client1 = new OpenAiClient({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
    });
    expect(client1.modelsEndpoint).toBe('https://generativelanguage.googleapis.com/v1beta/openai/models');

    const client2 = new OpenAiClient({
      baseUrl: 'http://localhost:11434/api/chat',
      model: 'qwen2.5:7b',
    });
    expect(client2.modelsEndpoint).toBe('http://localhost:11434/api/tags');
  });

  it('obtiene y ordena la lista de modelos desde /models (formato OpenAI)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          object: 'list',
          data: [
            { id: 'gemini-2.5-pro' },
            { id: 'gemini-2.5-flash' },
            { id: 'gemini-2.0-flash' },
          ],
        }),
      })
    );

    const client = new OpenAiClient({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
      apiKey: 'test-key',
    });

    const models = await client.listModels();
    expect(models).toEqual(['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.5-pro']);
  });

  it('reintenta una vez automáticamente ante error transitorio de DNS/red', async () => {
    let attempts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        attempts++;
        if (attempts === 1) {
          throw new Error('Unable to resolve host "llmlite.ieshub.org": No address associated with hostname');
        }
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'OK tras reintento' },
                finish_reason: 'stop',
              },
            ],
          }),
        };
      })
    );

    const client = new OpenAiClient(mockConfig, 0);
    const res = await client.createChatCompletion({
      messages: [{ role: 'user', content: 'Hola' }],
    });

    expect(attempts).toBe(2);
    expect(res.choices[0].message.content).toBe('OK tras reintento');
  });

  it('reintenta automáticamente ante "unexpected end of stream" de OkHttp/Android', async () => {
    let attempts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        attempts++;
        if (attempts === 1) {
          throw new Error('unexpected end of stream on https://api.groq.com/...');
        }
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Recuperado' },
                finish_reason: 'stop',
              },
            ],
          }),
        };
      })
    );

    const client = new OpenAiClient(mockConfig, 0);
    const res = await client.createChatCompletion({
      messages: [{ role: 'user', content: 'Hola' }],
    });

    expect(attempts).toBe(2);
    expect(res.choices[0].message.content).toBe('Recuperado');
  });

  it('soporta streaming SSE entregando tokens y reconstruyendo tool_calls por chunks', async () => {
    const encoder = new TextEncoder();
    const sseChunks = [
      'data: {"id":"s1","model":"gpt-4o","choices":[{"index":0,"delta":{"role":"assistant","content":"Hola "}}]}\n\n',
      'data: {"id":"s1","model":"gpt-4o","choices":[{"index":0,"delta":{"content":"mundo"}}]}\n\n',
      'data: {"id":"s1","model":"gpt-4o","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_","arguments":"{"}}]}}]}\n\n',
      'data: {"id":"s1","model":"gpt-4o","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"courses","arguments":"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ];

    const stream = new ReadableStream({
      start(controller) {
        for (const c of sseChunks) {
          controller.enqueue(encoder.encode(c));
        }
        controller.close();
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'text/event-stream' }),
        body: stream,
      })
    );

    const tokens: string[] = [];
    const client = new OpenAiClient(mockConfig);
    const res = await client.createChatCompletionStream({
      messages: [{ role: 'user', content: 'Hola' }],
      onToken: (t) => tokens.push(t),
    });

    expect(tokens).toEqual(['Hola ', 'mundo']);
    expect(res.choices[0].message.content).toBe('Hola mundo');
    expect(res.choices[0].message.tool_calls?.[0]).toEqual({
      id: 'call_1',
      type: 'function',
      function: { name: 'get_courses', arguments: '{}' },
    });
  });

  it('en Android nativo añade Connection: close y readTimeout de 300s para endpoints LAN/locales', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    const postSpy = vi.mocked(CapacitorHttp.post).mockResolvedValue({
      status: 200,
      headers: {},
      url: 'http://192.168.1.206:9191/v1/chat/completions',
      data: {
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'OK LAN' },
            finish_reason: 'stop',
          },
        ],
      },
    });

    const localClient = new OpenAiClient({
      baseUrl: 'http://192.168.1.206:9191/v1',
      apiKey: 'sk-local',
      model: 'local-model',
    });
    const res = await localClient.createChatCompletion({
      messages: [{ role: 'user', content: 'Hola' }],
    });

    expect(res.choices[0].message.content).toBe('OK LAN');
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        readTimeout: 300000,
        headers: expect.objectContaining({ Connection: 'close' }),
      })
    );

    postSpy.mockClear();
    const cloudClient = new OpenAiClient({
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: 'sk-cloud',
      model: 'llama-3.3-70b-versatile',
    });
    await cloudClient.createChatCompletion({
      messages: [{ role: 'user', content: 'Hola' }],
    });

    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        readTimeout: 120000,
      })
    );
    const cloudHeaders = postSpy.mock.calls[0][0].headers as Record<string, string>;
    expect(cloudHeaders['Connection']).toBeUndefined();
  });

  it('detecta errores transitorios adicionales de túneles/proxies', () => {
    expect(isTransientNetworkError(new Error('other side closed'))).toBe(true);
    expect(isTransientNetworkError(new Error('premature close'))).toBe(true);
    expect(isTransientNetworkError(new Error('HTTP 401 Unauthorized'))).toBe(false);
  });

  it('parsea Retry-After y retryDelay de Google AI Studio y Groq', () => {
    expect(parseRetryAfterMs('12', '')).toBe(12000);
    expect(parseRetryAfterMs(null, '{"retryDelay": "14.5s"}')).toBe(14500);
    expect(parseRetryAfterMs(null, 'Rate limit reached, please try again in 8.2s')).toBe(8200);
    expect(parseRetryAfterMs(null, 'unknown error')).toBeUndefined();
  });

  it('reintenta automáticamente ante HTTP 429 (RPM) y notifica onRateLimitWait', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        calls++;
        if (calls === 1) {
          return {
            ok: false,
            status: 429,
            statusText: 'Too Many Requests',
            headers: new Headers({ 'retry-after': '1' }),
            json: async () => ({ error: { message: 'Resource exhausted (RPM)' } }),
          };
        }
        return {
          ok: true,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            choices: [
              { index: 0, message: { role: 'assistant', content: 'OK tras 429' }, finish_reason: 'stop' },
            ],
          }),
        };
      })
    );

    const onRateLimitWait = vi.fn();
    const client = new OpenAiClient(mockConfig, 0, 1, 2);
    const res = await client.createChatCompletionStream({
      messages: [{ role: 'user', content: 'Evalúa' }],
      onRateLimitWait,
    });

    expect(calls).toBe(2);
    expect(onRateLimitWait).toHaveBeenCalledTimes(1);
    expect(res.choices[0].message.content).toBe('OK tras 429');
  });

  it('no reintenta ante HTTP 429 de cuota diaria (RPD) y lanza RateLimitError con isDailyQuota=true', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
      headers: new Headers(),
      json: async () => ({
        error: { message: 'Quota exceeded for metric: GenerateRequestsPerDayPerProjectPerModel' },
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const client = new OpenAiClient(mockConfig, 0, 1, 3);
    let caught: unknown;
    try {
      await client.createChatCompletionStream({
        messages: [{ role: 'user', content: 'Evalúa' }],
      });
    } catch (err) {
      caught = err;
    }

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(caught).toBeInstanceOf(RateLimitError);
    expect(isDailyQuotaError(caught)).toBe(true);
  });

  it('conserva extra_content (thought_signature de Gemini) en tool_calls de streaming y extrae errores en formato array de Google', async () => {
    const sseBody =
      'data: {"id":"cmpl-g1","model":"gemini-2.5-flash","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","extra_content":{"google":{"thought_signature":"sig_abc123"}},"function":{"name":"get_courses","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n' +
      'data: [DONE]\n\n';
    const encoder = new TextEncoder();
    let sent = false;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'text/event-stream' }),
        body: {
          getReader: () => ({
            read: async () => {
              if (sent) return { done: true, value: undefined };
              sent = true;
              return { done: false, value: encoder.encode(sseBody) };
            },
          }),
        },
      })
    );

    const client = new OpenAiClient(mockConfig, 0, 1, 1);
    const res = await client.createChatCompletionStream({
      messages: [{ role: 'user', content: 'Cursos' }],
    });

    expect(res.choices[0].message.tool_calls?.[0].extra_content).toEqual({
      google: { thought_signature: 'sig_abc123' },
    });

    // También debe extraer mensaje cuando Google envuelve el error en un array [{ error: { message } }]
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: new Headers(),
        json: async () => [{ error: { code: 400, message: 'Function call is missing a thought_signature' } }],
      })
    );

    await expect(
      client.createChatCompletionStream({ messages: [{ role: 'user', content: 'Test' }] })
    ).rejects.toThrow('Function call is missing a thought_signature');
  });

  it('reintenta automáticamente ante HTTP 503 (alta demanda) y notifica onRateLimitWait', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        calls++;
        if (calls === 1) {
          return {
            ok: false,
            status: 503,
            statusText: 'Service Unavailable',
            headers: new Headers(),
            json: async () => ({
              error: { message: 'This model is currently experiencing high demand. Please try again later.' },
            }),
          };
        }
        return {
          ok: true,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            choices: [
              { index: 0, message: { role: 'assistant', content: 'OK tras 503' }, finish_reason: 'stop' },
            ],
          }),
        };
      })
    );

    const onRateLimitWait = vi.fn();
    const client = new OpenAiClient(mockConfig, 0, 1, 3);
    const res = await client.createChatCompletionStream({
      messages: [{ role: 'user', content: 'Genera rúbrica' }],
      onRateLimitWait,
    });

    expect(calls).toBe(2);
    expect(onRateLimitWait).toHaveBeenCalledTimes(1);
    expect(onRateLimitWait).toHaveBeenCalledWith(1, 1, 2);
    expect(res.choices[0].message.content).toBe('OK tras 503');
  });

  it('limita a máximo 2 reintentos ante HTTP 503 persistente y lanza ServiceUnavailableError', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      headers: new Headers(),
      json: async () => ({
        error: { message: 'This model is currently experiencing high demand.' },
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const client = new OpenAiClient(mockConfig, 0, 1, 3);
    let caught: unknown;
    try {
      await client.createChatCompletion({
        messages: [{ role: 'user', content: 'Genera rúbrica' }],
      });
    } catch (err) {
      caught = err;
    }

    // 1 intento inicial + máximo 2 reintentos = 3 llamadas totales
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(caught).toBeInstanceOf(ServiceUnavailableError);
    expect(isServiceUnavailableError(caught)).toBe(true);
  });
});
