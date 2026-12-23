import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { buildExternalCorsResponse } = require('./corsHeaders.cjs');

describe('buildExternalCorsResponse', () => {
  it('convierte un preflight OPTIONS 405 de Ollama Cloud en 200 OK con cabeceras CORS', () => {
    const result = buildExternalCorsResponse(
      {
        url: 'https://ollama.com/v1/models',
        method: 'OPTIONS',
        statusCode: 405,
        responseHeaders: { 'content-type': ['text/plain'] },
      },
      'http://localhost:5173'
    );

    expect(result.statusLine).toBe('HTTP/1.1 200 OK');
    expect(result.responseHeaders['Access-Control-Allow-Origin']).toEqual(['*']);
    expect(result.responseHeaders['Access-Control-Allow-Headers']).toEqual([
      'Authorization, Content-Type, Accept, *',
    ]);
  });

  it('no modifica statusLine en peticiones GET/POST con error ni en el dev server', () => {
    const getError = buildExternalCorsResponse(
      {
        url: 'https://ollama.com/v1/models',
        method: 'GET',
        statusCode: 401,
        responseHeaders: {},
      },
      'http://localhost:5173'
    );
    expect(getError.statusLine).toBeUndefined();

    const devPreflight = buildExternalCorsResponse(
      {
        url: 'http://localhost:5173/api-proxy',
        method: 'OPTIONS',
        statusCode: 405,
        responseHeaders: {},
      },
      'http://localhost:5173'
    );
    expect(devPreflight.statusLine).toBeUndefined();
  });

  it('reemplaza cabeceras CORS previas sin duplicarlas', () => {
    const result = buildExternalCorsResponse(
      {
        url: 'https://api.openai.com/v1/models',
        method: 'GET',
        statusCode: 200,
        responseHeaders: {
          'access-control-allow-origin': ['https://example.com'],
        },
      },
      undefined
    );

    expect(result.responseHeaders['access-control-allow-origin']).toBeUndefined();
    expect(result.responseHeaders['Access-Control-Allow-Origin']).toEqual(['*']);
  });
});
