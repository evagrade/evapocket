import { describe, it, expect } from 'vitest';
import { analyzeCode, isSupportedCodeFile } from './CodeAnalyzer';

describe('CodeAnalyzer', () => {
  it('identifica extensiones de código soportadas', () => {
    expect(isSupportedCodeFile('reto.py')).toBe(true);
    expect(isSupportedCodeFile('index.html')).toBe(true);
    expect(isSupportedCodeFile('app.ts')).toBe(true);
    expect(isSupportedCodeFile('memoria.pdf')).toBe(false);
  });

  it('detecta errores sintácticos comunes en Python (falta : y mezcla tabs/espacios)', () => {
    const badPy = [
      'def calcular(x)',
      '\tif x > 0:',
      '    print(x',
    ].join('\n');

    const res = analyzeCode(badPy, 'ejercicio.py');

    expect(res.metrics.language).toBe('python');
    expect(res.syntax.valid).toBe(false);
    expect(res.syntax.issues.some((i) => i.includes("Falta ':'"))).toBe(true);
    expect(res.syntax.issues.some((i) => i.includes('tabuladores y espacios'))).toBe(true);
    expect(res.syntax.issues.some((i) => i.includes('Paréntesis desbalanceados'))).toBe(true);
  });

  it('valida código Python correcto y extrae funciones y bucles', () => {
    const goodPy = [
      '# Programa de prueba',
      'import math',
      'def doble(n):',
      '    for i in range(n):',
      '        if i > 0:',
      '            print(i * 2)',
    ].join('\n');

    const res = analyzeCode(goodPy, 'ok.py');

    expect(res.syntax.valid).toBe(true);
    expect(res.metrics.functionsCount).toBe(1);
    expect(res.metrics.loopsCount).toBe(1);
    expect(res.metrics.conditionalsCount).toBe(1);
    expect(res.metrics.commentLines).toBe(1);
  });

  it('analiza HTML5 detectando etiquetas semánticas y estructura faltante', () => {
    const html = '<html><body><header>Hola</header><main>Contenido</main></body></html>';
    const res = analyzeCode(html, 'web.html');

    expect(res.metrics.language).toBe('html');
    expect(res.syntax.valid).toBe(false);
    expect(res.syntax.issues.some((i) => i.includes('DOCTYPE'))).toBe(true);
    expect(res.structures.semanticTagsUsed).toEqual(['header', 'main']);
  });
});
