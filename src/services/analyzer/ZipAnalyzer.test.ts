import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { SubmissionAnalyzer } from './SubmissionAnalyzer';

describe('ZipAnalyzer (análisis profundo de archivos .zip)', () => {
  it('descomprime y analiza un proyecto web HTML/CSS/JS filtrando basura de macOS', async () => {
    const zipBytes = zipSync({
      '__MACOSX/._index.html': strToU8('basura mac'),
      '.DS_Store': new Uint8Array([0, 1, 2, 3]),
      'proyecto/index.html': strToU8('<!DOCTYPE html><html><head><title>Mi Web</title></head><body><h1>Hola</h1></body></html>'),
      'proyecto/styles.css': strToU8('body { color: #333; }'),
      'proyecto/app.js': strToU8('function saludar() { console.log("ok"); }'),
    });

    const result = await SubmissionAnalyzer.analyzeFile('entrega_web.zip', zipBytes, 'application/zip');
    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('zip');
      expect(result.readability).toBe('full');
      expect(result.content).not.toContain('__MACOSX');
      expect(result.content).not.toContain('.DS_Store');
      expect(result.content).toContain('=== proyecto/index.html (html) ===');
      expect(result.content).toContain('<h1>Hola</h1>');
      expect(result.content).toContain('=== proyecto/styles.css (css) ===');
      expect(result.content).toContain('=== proyecto/app.js (js) ===');
    }
  });

  it('marca como unreadable un ZIP que solo contiene binarios no soportados (ej. .dwg)', async () => {
    const fakeDwg = new Uint8Array([0x41, 0x43, 0x31, 0x30, 0x00, 0x00, 0x01]);
    const zipBytes = zipSync({
      'plano_planta.dwg': fakeDwg,
      'plano_alzado.dwg': fakeDwg,
    });

    const result = await SubmissionAnalyzer.analyzeFile('planos_autocad.zip', zipBytes);
    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('zip');
      expect(result.readability).toBe('unreadable');
      expect(result.readabilityWarning).toContain('plano_planta.dwg');
    }
  });

  it('marca como partial un ZIP mixto con código legible y un binario no soportado', async () => {
    const fakeDwg = new Uint8Array([0x41, 0x43, 0x31, 0x30, 0x00, 0x00, 0x01]);
    const zipBytes = zipSync({
      'main.py': strToU8('print("hola mundo")\n'),
      'modelo.dwg': fakeDwg,
    });

    const result = await SubmissionAnalyzer.analyzeFile('entrega_mixta.zip', zipBytes);
    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('zip');
      expect(result.readability).toBe('partial');
      expect(result.content).toContain('print("hola mundo")');
      expect(result.content).toContain('modelo.dwg');
    }
  });
});
