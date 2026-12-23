import { describe, it, expect } from 'vitest';
import { formatFirstName, buildWelcomeText } from './greeting';

describe('formatFirstName', () => {
  it('normaliza mayúsculas y minúsculas', () => {
    expect(formatFirstName('RUBÉN')).toBe('Rubén');
    expect(formatFirstName('maría josé')).toBe('María José');
  });

  it('devuelve undefined si no hay nombre', () => {
    expect(formatFirstName('')).toBeUndefined();
    expect(formatFirstName('   ')).toBeUndefined();
    expect(formatFirstName(undefined)).toBeUndefined();
  });
});

describe('buildWelcomeText', () => {
  it('saluda de forma genérica sin nombre', () => {
    const text = buildWelcomeText();
    expect(text).toContain('¡Hola! 👋');
    expect(text).not.toContain('Rubén');
  });

  it('personaliza con el nombre de la cuenta conectada', () => {
    expect(buildWelcomeText('ANA')).toContain('¡Hola, Ana! 👋');
  });
});
