import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { isElectronDesktop } from '../../network/apiUrl';

export type MoodleMultipartEntry =
  | { type: 'string'; key: string; value: string }
  | {
      type: 'base64File';
      key: string;
      value: string;
      fileName: string;
      contentType: string;
    };

export interface MoodleWebRequestParams {
  sessionKey: string;
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /** Envío multipart binario (compatible con Electron Buffer y CapacitorHttp Android). */
  multipart?: MoodleMultipartEntry[];
}

export interface MoodleWebResponse {
  status: number;
  url: string;
  body: string;
  redirected: boolean;
}

export interface MoodleWebTransport {
  request(params: MoodleWebRequestParams): Promise<MoodleWebResponse>;
  clearSession(sessionKey: string): Promise<void>;
}

declare global {
  interface Window {
    evapocketMoodleWeb?: {
      request(params: MoodleWebRequestParams): Promise<MoodleWebResponse>;
      clearSession(sessionKey: string): Promise<void>;
    };
  }
}

/** Devuelve true cuando el entorno soporta sesiones web con cookies (Android nativo o Electron). */
export function isMoodleWebAuthoringSupported(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  if (typeof window !== 'undefined' && Boolean(window.evapocketMoodleWeb)) return true;
  return isElectronDesktop() && typeof window !== 'undefined' && Boolean(window.evapocketMoodleWeb);
}

const nativeCookieJars = new Map<string, Map<string, string>>();

function getNativeJar(sessionKey: string): Map<string, string> {
  let jar = nativeCookieJars.get(sessionKey);
  if (!jar) {
    jar = new Map();
    nativeCookieJars.set(sessionKey, jar);
  }
  return jar;
}

function absorbNativeSetCookies(jar: Map<string, string>, headers: Record<string, string>): void {
  for (const [k, rawVal] of Object.entries(headers || {})) {
    if (k.toLowerCase() !== 'set-cookie' || !rawVal) continue;
    // CapacitorHttp puede unir varios Set-Cookie separados por coma o salto de línea
    const parts = String(rawVal).split(/\r?\n|,(?=\s*[^;,\s]+=)/);
    for (const part of parts) {
      const pair = part.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (!name) continue;
      if (!value || value === 'deleted') jar.delete(name);
      else jar.set(name, value);
    }
  }
}

function getHeaderCI(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

/** Transporte HTTP con cookies para Android (CapacitorHttp) y escritorio (Electron IPC). */
export function createMoodleWebTransport(): MoodleWebTransport {
  if (typeof window !== 'undefined' && window.evapocketMoodleWeb) {
    const bridge = window.evapocketMoodleWeb;
    return {
      request: (params) => bridge.request(params),
      clearSession: (sessionKey) => bridge.clearSession(sessionKey),
    };
  }

  if (Capacitor.isNativePlatform()) {
    return {
      async request(params: MoodleWebRequestParams): Promise<MoodleWebResponse> {
        const jar = getNativeJar(params.sessionKey);
        let currentUrl = params.url;
        let currentMethod = (params.method || 'GET').toUpperCase();
        let currentBody = params.body;
        let currentMultipart = params.multipart;

        for (let hop = 0; hop <= 8; hop++) {
          const reqHeaders: Record<string, string> = { ...(params.headers || {}) };
          const cookieHeader = Array.from(jar.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
          if (cookieHeader) reqHeaders.Cookie = cookieHeader;

          const hasMultipart =
            currentMethod !== 'GET' && Array.isArray(currentMultipart) && currentMultipart.length > 0;
          if (hasMultipart && !getHeaderCI(reqHeaders, 'content-type')) {
            reqHeaders['Content-Type'] = 'multipart/form-data';
          }

          const res = await CapacitorHttp.request({
            url: currentUrl,
            method: currentMethod,
            headers: reqHeaders,
            data: hasMultipart
              ? currentMultipart
              : currentMethod === 'GET'
                ? undefined
                : currentBody,
            ...(hasMultipart ? { dataType: 'formData' as const } : {}),
            disableRedirects: true,
            responseType: 'text',
            connectTimeout: 20000,
            readTimeout: 30000,
          });

          absorbNativeSetCookies(jar, res.headers || {});
          const location = getHeaderCI(res.headers || {}, 'location');
          if (res.status >= 300 && res.status < 400 && location && hop < 8) {
            currentUrl = new URL(location, currentUrl).toString();
            if (res.status === 301 || res.status === 302 || res.status === 303) {
              currentMethod = 'GET';
              currentBody = undefined;
              currentMultipart = undefined;
            }
            continue;
          }

          return {
            status: res.status,
            url: res.url || currentUrl,
            body: typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? ''),
            redirected: hop > 0,
          };
        }

        throw new Error('Demasiadas redirecciones en la sesión web de Moodle');
      },
      async clearSession(sessionKey: string): Promise<void> {
        nativeCookieJars.delete(sessionKey);
      },
    };
  }

  throw new Error(
    'La publicación directa de tareas y páginas en Moodle solo está disponible en Android y Escritorio (Electron). Usa "Copiar HTML" como alternativa.'
  );
}
