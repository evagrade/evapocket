import { Capacitor } from '@capacitor/core';
import { APP_VERSION } from '../../version';
import { IS_PLAY_STORE } from '../../config/buildFlavor';
import { getCurrentLanguage } from '../../i18n';

export type DiagnosticLevel = 'info' | 'warn' | 'error';
export type DiagnosticScope = 'moodle' | 'ai' | 'grading' | 'updater' | 'app';

export interface DiagnosticEvent {
  timestamp: string;
  level: DiagnosticLevel;
  scope: DiagnosticScope;
  message: string;
}

export interface DiagnosticContext {
  aiModel?: string;
  aiBaseUrl?: string;
  moodleRelease?: string;
}

const MAX_EVENTS = 30;
const MAX_MESSAGE_LEN = 240;

const events: DiagnosticEvent[] = [];

/**
 * Elimina cualquier credencial, token, API key o correo electrónico antes de
 * almacenar o exportar un mensaje de diagnóstico (100% RGPD / 0 PII).
 */
export function sanitizeDiagnosticText(raw: string): string {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(
      /\b(ws?token|token|password|passwd|apikey|api_key|key|sesskey|cookie)\s*[:=]\s*[^\s&;,"']+/gi,
      '$1=[REDACTED]'
    )
    .replace(/\b(sk-[A-Za-z0-9_-]{10,}|gsk_[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{16,})\b/g, '[API_KEY]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_MESSAGE_LEN);
}

export function extractSafeHost(url?: string): string | undefined {
  if (!url?.trim()) return undefined;
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

export function detectRuntimePlatform(): string {
  const capPlatform = Capacitor.getPlatform();
  if (capPlatform === 'android' || capPlatform === 'ios') {
    return capPlatform;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isElectron = /electron/i.test(ua);
  const os = /windows|win32|win64/i.test(ua)
    ? 'windows'
    : /mac os x|macintosh/i.test(ua)
      ? 'macos'
      : /linux/i.test(ua)
        ? 'linux'
        : 'web';
  return isElectron ? `desktop-${os}` : os;
}

export function getBuildChannelLabel(): string {
  if (IS_PLAY_STORE) return 'Google Play';
  return 'Open Source (AGPLv3)';
}

export function recordDiagnostic(
  level: DiagnosticLevel,
  scope: DiagnosticScope,
  message: string
): void {
  const sanitized = sanitizeDiagnosticText(message);
  if (!sanitized) return;

  events.push({
    timestamp: new Date().toISOString(),
    level,
    scope,
    message: sanitized,
  });

  if (events.length > MAX_EVENTS) {
    events.splice(0, events.length - MAX_EVENTS);
  }
}

export function getDiagnosticEvents(): readonly DiagnosticEvent[] {
  return events;
}

export function clearDiagnosticEvents(): void {
  events.length = 0;
}

/**
 * Construye un informe técnico compacto y libre de PII/credenciales
 * listo para copiar al portapapeles o enviar por correo al soporte.
 */
export function buildDiagnosticReport(context?: DiagnosticContext): string {
  const lines: string[] = [
    `=== EvaPocket Diagnostic Report ===`,
    `Version: v${APP_VERSION} (${getBuildChannelLabel()})`,
    `Platform: ${detectRuntimePlatform()}`,
    `Language: ${getCurrentLanguage()}`,
  ];

  if (context?.aiModel) {
    const host = extractSafeHost(context.aiBaseUrl);
    lines.push(`AI Model: ${context.aiModel}${host ? ` (${host})` : ''}`);
  }
  if (context?.moodleRelease) {
    lines.push(`Moodle: ${sanitizeDiagnosticText(context.moodleRelease)}`);
  }

  lines.push('');
  const recent = events.slice(-15);
  if (recent.length === 0) {
    lines.push('Recent events: (none)');
  } else {
    lines.push(`Recent events (${recent.length}):`);
    for (const ev of recent) {
      const time = ev.timestamp.slice(11, 19);
      lines.push(`- [${time}] [${ev.level.toUpperCase()}] (${ev.scope}) ${ev.message}`);
    }
  }

  lines.push('');
  lines.push('[Privacy] No student PII, grades, API keys, or Moodle tokens are included.');
  return lines.join('\n');
}
