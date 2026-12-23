/**
 * Construye la respuesta modificada para `webRequest.onHeadersReceived` en Electron.
 *
 * - Inyecta cabeceras CORS permisivas para permitir peticiones directas a Moodle y APIs LLM.
 * - Si un servidor (como Ollama Cloud en https://ollama.com/v1) devuelve 405/4xx a un
 *   preflight CORS `OPTIONS`, fuerza `HTTP/1.1 200 OK` para que Chromium no aborte el `fetch`.
 */
function buildExternalCorsResponse(details, devServerUrl) {
  const responseHeaders = { ...(details.responseHeaders || {}) };

  // Eliminar cabeceras CORS previas (case-insensitive) para evitar duplicados
  for (const key of Object.keys(responseHeaders)) {
    const lower = key.toLowerCase();
    if (
      lower === 'access-control-allow-origin' ||
      lower === 'access-control-allow-methods' ||
      lower === 'access-control-allow-headers' ||
      lower === 'access-control-expose-headers'
    ) {
      delete responseHeaders[key];
    }
  }

  responseHeaders['Access-Control-Allow-Origin'] = ['*'];
  responseHeaders['Access-Control-Allow-Methods'] = ['GET, POST, PUT, PATCH, DELETE, OPTIONS'];
  responseHeaders['Access-Control-Allow-Headers'] = ['Authorization, Content-Type, Accept, *'];
  responseHeaders['Access-Control-Expose-Headers'] = ['*'];

  const isDevServer =
    typeof devServerUrl === 'string' &&
    devServerUrl.length > 0 &&
    typeof details.url === 'string' &&
    details.url.startsWith(devServerUrl);

  if (
    !isDevServer &&
    String(details.method || '').toUpperCase() === 'OPTIONS' &&
    typeof details.statusCode === 'number' &&
    details.statusCode >= 400
  ) {
    return { responseHeaders, statusLine: 'HTTP/1.1 200 OK' };
  }

  return { responseHeaders };
}

module.exports = { buildExternalCorsResponse };
