import { describe, it, expect } from 'vitest';
import { strToU8 } from 'fflate';
import { createDefaultFormatRegistry, type FormatHandler } from './FormatRegistry';

describe('FormatRegistry', () => {
  it('clasifica correctamente formatos soportados, parciales y no soportados sin descargar bytes', () => {
    const registry = createDefaultFormatRegistry();

    expect(registry.assessFile('algoritmo.py').support).toBe('full');
    expect(registry.assessFile('proyecto.sb3').support).toBe('full');
    expect(registry.assessFile('hoja.ods').support).toBe('full');
    expect(registry.assessFile('memoria.docx').support).toBe('full');

    const pdf = registry.assessFile('ejercicios.pdf', 'application/pdf');
    expect(pdf.support).toBe('partial');
    expect(pdf.reasonCode).toBe('pdf_text_only');

    const img = registry.assessFile('captura.png', 'image/png', 120_000);
    expect(img.support).toBe('partial');
    expect(img.requiresVision).toBe(true);

    const hugeImg = registry.assessFile('foto.jpg', 'image/jpeg', 3_000_000);
    expect(hugeImg.support).toBe('unsupported');
    expect(hugeImg.reasonCode).toBe('image_too_large');

    const dwg = registry.assessFile('plano_casa.dwg');
    expect(dwg.support).toBe('unsupported');
    expect(dwg.handlerId).toBeNull();
    expect(dwg.reasonCode).toBe('unsupported_format');

    expect(registry.assessFile('video_final.mp4').support).toBe('unsupported');
    expect(registry.assessFile('presentacion.pptx').support).toBe('full');
    expect(registry.assessFile('diapositivas.odp').support).toBe('full');
  });

  it('trata archivos sin extensión ni MIME como parciales (detectables por magic bytes)', () => {
    const registry = createDefaultFormatRegistry();
    const res = registry.assessFile('Preguntas del ram i cpu');
    expect(res.support).toBe('partial');
    expect(res.reasonCode).toBe('unknown_no_extension');
  });

  it('permite registrar módulos futuros y actualiza automáticamente evaluación y análisis', async () => {
    const registry = createDefaultFormatRegistry();
    expect(registry.assessFile('pieza.dxf').support).toBe('unsupported');

    const dxfHandler: FormatHandler = {
      id: 'cad-dxf',
      label: 'AutoCAD DXF',
      capability: 'full',
      extensions: ['dxf'],
      analyze: (fileName) => ({
        isScratch: false,
        fileName,
        fileType: 'dxf',
        content: 'Entidades CAD: 12 líneas, 3 círculos, 2 capas.',
        lineCount: 1,
        readability: 'full',
      }),
    };

    registry.register(dxfHandler);

    const assessed = registry.assessFile('pieza.dxf');
    expect(assessed.support).toBe('full');
    expect(assessed.handlerId).toBe('cad-dxf');

    const analyzed = await registry.analyzeFile('pieza.dxf', strToU8('0\nSECTION\n'));
    expect(analyzed.isScratch).toBe(false);
    if (!analyzed.isScratch) {
      expect(analyzed.fileType).toBe('dxf');
      expect(analyzed.readability).toBe('full');
      expect(analyzed.content).toContain('Entidades CAD');
    }
  });

  it('permite reemplazar un handler built-in (ej. mejorar PDF a soporte completo con OCR)', () => {
    const registry = createDefaultFormatRegistry();
    expect(registry.assessFile('examen.pdf').support).toBe('partial');

    registry.register({
      id: 'pdf',
      label: 'PDF Avanzado (OCR + Visión)',
      capability: 'full',
      extensions: ['pdf'],
      mimePatterns: ['application/pdf'],
      analyze: (fileName) => ({
        isScratch: false,
        fileName,
        fileType: 'pdf',
        content: 'Texto OCR completo',
        lineCount: 1,
        readability: 'full',
      }),
    });

    expect(registry.assessFile('examen.pdf').support).toBe('full');
  });

  it('soporta handlers asíncronos (carga diferida de librerías pesadas)', async () => {
    const registry = createDefaultFormatRegistry();
    registry.register({
      id: 'lazy-ipynb',
      label: 'Jupyter Notebook (.ipynb)',
      capability: 'full',
      extensions: ['ipynb'],
      analyze: async (fileName) => {
        await Promise.resolve();
        return {
          isScratch: false,
          fileName,
          fileType: 'ipynb',
          content: 'Celda 1: import pandas as pd',
          lineCount: 1,
          readability: 'full',
        };
      },
    });

    const analyzed = await registry.analyzeFile('practica.ipynb', strToU8('{}'));
    expect(analyzed.isScratch).toBe(false);
    if (!analyzed.isScratch) {
      expect(analyzed.fileType).toBe('ipynb');
      expect(analyzed.content).toContain('import pandas');
    }
  });
});
