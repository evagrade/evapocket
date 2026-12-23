import { Capacitor } from '@capacitor/core';

export interface DesktopDevAiEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  discoverModels?: boolean;
}

declare global {
  interface Window {
    evapocketDesktop?: {
      isElectron?: boolean;
      platform?: string;
      devAiEndpoint?: DesktopDevAiEndpoint;
    };
  }
}

/**
 * Detecta si la app se ejecuta dentro de la aplicación de escritorio Electron
 * (Linux, Windows o macOS).
 */
export function isElectronDesktop(): boolean {
  if (typeof window !== 'undefined' && window.evapocketDesktop?.isElectron === true) {
    return true;
  }
  if (typeof navigator !== 'undefined' && /\bElectron\//i.test(navigator.userAgent || '')) {
    return true;
  }
  return false;
}

/**
 * En Android nativo (CapacitorHttp) y escritorio Electron (webRequest CORS),
 * las peticiones van directas al destino sin pasar por /api-proxy.
 * En el navegador web (desarrollo con Vite), redirige URLs externas a través
 * del proxy de desarrollo /api-proxy para evitar el bloqueo CORS del navegador.
 */
export function resolveApiUrl(targetUrl: string): string {
  if (Capacitor.isNativePlatform() || isElectronDesktop()) {
    return targetUrl;
  }

  if (targetUrl.startsWith('https://') || targetUrl.startsWith('http://')) {
    return `/api-proxy?url=${encodeURIComponent(targetUrl)}`;
  }

  return targetUrl;
}
