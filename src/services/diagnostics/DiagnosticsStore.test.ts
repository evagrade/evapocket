import { describe, it, expect, beforeEach } from 'vitest';
import {
  buildDiagnosticReport,
  clearDiagnosticEvents,
  getDiagnosticEvents,
  recordDiagnostic,
  sanitizeDiagnosticText,
} from './DiagnosticsStore';

describe('DiagnosticsStore', () => {
  beforeEach(() => {
    clearDiagnosticEvents();
  });

  it('sanitiza tokens, API keys, contraseñas y correos electrónicos', () => {
    const dirty =
      'Error HTTP 401 con Authorization: Bearer eyJhbGciOi.12345, wstoken=abc999, api_key=secret123, sk-proj-1234567890abcdef, gsk_abcdef1234567890, AIzaSyD1234567890abcdef12345 y alumno@ies.edu';
    const clean = sanitizeDiagnosticText(dirty);

    expect(clean).not.toContain('eyJhbGciOi');
    expect(clean).not.toContain('abc999');
    expect(clean).not.toContain('secret123');
    expect(clean).not.toContain('sk-proj-1234567890abcdef');
    expect(clean).not.toContain('gsk_abcdef1234567890');
    expect(clean).not.toContain('AIzaSyD1234567890abcdef12345');
    expect(clean).not.toContain('alumno@ies.edu');
    expect(clean).toContain('[REDACTED]');
    expect(clean).toContain('[API_KEY]');
    expect(clean).toContain('[EMAIL]');
  });

  it('mantiene un ring buffer acotado y construye un informe limpio sin exponer claves', () => {
    for (let i = 0; i < 35; i++) {
      recordDiagnostic('error', 'ai', `Error #${i} con token=secreto${i}`);
    }

    expect(getDiagnosticEvents()).toHaveLength(30);

    const report = buildDiagnosticReport({
      aiModel: 'gemini-2.5-flash',
      aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      moodleRelease: '4.3.2',
    });

    expect(report).toContain('=== EvaPocket Diagnostic Report ===');
    expect(report).toContain('AI Model: gemini-2.5-flash (generativelanguage.googleapis.com)');
    expect(report).toContain('Moodle: 4.3.2');
    expect(report).toContain('Error #34 con token=[REDACTED]');
    expect(report).not.toContain('secreto34');
    expect(report).toContain('No student PII');
  });
});
