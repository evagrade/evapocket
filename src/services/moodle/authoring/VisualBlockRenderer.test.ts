import { describe, expect, it, vi } from 'vitest';
import {
  buildMicrobitSvg,
  extractBlockMeta,
  hasVisualBlocks,
  renderVisualBlocksToHtml,
  sanitizeSvgMarkup,
} from './VisualBlockRenderer';

const FAKE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('VisualBlockRenderer', () => {
  it('detecta correctamente bloques visuales soportados e ignora otros lenguajes', () => {
    expect(hasVisualBlocks('<p>Texto normal</p>')).toBe(false);
    expect(hasVisualBlocks('```python\nprint("hola")\n```')).toBe(false);
    expect(hasVisualBlocks('```mermaid\ngraph TD; A-->B;\n```')).toBe(true);
    expect(hasVisualBlocks('```scratchblocks es\nal presionar bandera verde\n```')).toBe(true);
    expect(hasVisualBlocks('```microbit\n.#.#.\n#####\n#####\n.###.\n..#..\n```')).toBe(true);
    expect(hasVisualBlocks('```svg\n<svg width="10" height="10"></svg>\n```')).toBe(true);
  });

  it('extrae caption e idioma desde la cabecera del bloque o comentario inicial', () => {
    const a = extractBlockMeta(' es caption="Bucle principal"', 'por siempre\nfin');
    expect(a.extraLang).toBe('es');
    expect(a.caption).toBe('Bucle principal');
    expect(a.body).toBe('por siempre\nfin');

    const b = extractBlockMeta('', '%% caption: Flujo de red\ngraph LR\nA-->B');
    expect(b.caption).toBe('Flujo de red');
    expect(b.body).toBe('graph LR\nA-->B');

    const c = extractBlockMeta('ca', '# caption: Corazón LED\n.#.#.');
    expect(c.extraLang).toBe('ca');
    expect(c.caption).toBe('Corazón LED');
    expect(c.body).toBe('.#.#.');
  });

  it('construye un SVG válido de Micro:bit con LEDs encendidos y título escapado', () => {
    const svg = buildMicrobitSvg(`title: Corazón <5x5>
.#.#.
#####
#####
.###.
..#..`);

    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('Corazón &lt;5x5&gt;');
    // 2 + 5 + 5 + 3 + 1 = 16 LEDs encendidos en rojo #ff2e4c
    expect(svg.match(/fill="#ff2e4c"/g)).toHaveLength(16);
    // 9 LEDs apagados
    expect(svg.match(/fill="#2d333b"/g)).toHaveLength(9);
  });

  it('sanitiza SVG eliminando scripts y atributos on* e inyectando xmlns si falta', () => {
    const dirty = '<svg width="50" height="50" onclick="alert(1)"><script>evil()</script><circle cx="25" cy="25" r="10"/></svg>';
    const clean = sanitizeSvgMarkup(dirty);
    expect(clean).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).toContain('<circle');

    expect(() => sanitizeSvgMarkup('<div>No es SVG</div>')).toThrow(/no contiene una etiqueta <svg>/i);
  });

  it('renderiza múltiples bloques visuales (microbit, svg, mermaid, scratchblocks) a <figure><img ...></figure>', async () => {
    const rasterizeSpy = vi.fn(async () => FAKE_PNG_DATA_URL);
    const mermaidSpy = vi.fn(async () => '<svg width="100" height="60"><rect width="100" height="60"/></svg>');
    const scratchSpy = vi.fn(async () => '<svg width="120" height="40"><rect width="120" height="40"/></svg>');

    const input = [
      '<h3>Reto de la semana</h3>',
      '```microbit caption="Patrón inicial"',
      '.#.#.',
      '#####',
      '#####',
      '.###.',
      '..#..',
      '```',
      '<p>Algoritmo:</p>',
      '```mermaid caption="Diagrama de flujo"',
      'graph TD; Inicio-->Fin;',
      '```',
      '```scratchblocks es caption="Programa en Scratch"',
      'al presionar bandera verde',
      'mover (10) pasos',
      '```',
      '```svg',
      '<svg width="80" height="40"><rect width="80" height="40" fill="#2563eb"/></svg>',
      '```',
    ].join('\n');

    const res = await renderVisualBlocksToHtml(input, {
      rasterizeSvg: rasterizeSpy,
      renderMermaidSvg: mermaidSpy,
      renderScratchblocksSvg: scratchSpy,
    });

    expect(res.renderedCount).toBe(4);
    expect(res.warnings).toEqual([]);
    expect(rasterizeSpy).toHaveBeenCalledTimes(4);
    expect(mermaidSpy).toHaveBeenCalledWith('graph TD; Inicio-->Fin;');
    expect(scratchSpy).toHaveBeenCalledWith(
      'al presionar bandera verde\nmover (10) pasos',
      'es'
    );
    expect(res.html).toContain('<h3>Reto de la semana</h3>');
    expect(res.html).toContain('<figcaption class="figure-caption text-muted mt-1">Patrón inicial</figcaption>');
    expect(res.html).toContain('<figcaption class="figure-caption text-muted mt-1">Diagrama de flujo</figcaption>');
    expect(res.html).toContain('<figcaption class="figure-caption text-muted mt-1">Programa en Scratch</figcaption>');
    expect(res.html.match(/data:image\/png;base64,/g)).toHaveLength(4);
    expect(hasVisualBlocks(res.html)).toBe(false);
  });

  it('degrada con elegancia si un bloque falla sin impedir renderizar los demás', async () => {
    const input = [
      '```mermaid',
      'sintaxis rota %%%%',
      '```',
      '```microbit caption="LED OK"',
      '#####',
      '.....',
      '.....',
      '.....',
      '.....',
      '```',
    ].join('\n');

    const res = await renderVisualBlocksToHtml(input, {
      rasterizeSvg: async () => FAKE_PNG_DATA_URL,
      renderMermaidSvg: async () => {
        throw new Error('Parse error');
      },
    });

    expect(res.renderedCount).toBe(1);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain('mermaid');
    expect(res.html).toContain('sintaxis rota');
    expect(res.html).toContain('LED OK');
  });
});
