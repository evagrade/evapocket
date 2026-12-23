import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { SubmissionAnalyzer } from './SubmissionAnalyzer';

describe('PresentationAnalyzer (.pptx y .odp)', () => {
  it('extrae diapositivas en orden de presentaciones PowerPoint .pptx', async () => {
    const slide1 = `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <a:p><a:r><a:t>Redes Locales y TCP/IP</a:t></a:r></a:p>
      <a:p><a:r><a:t>Alumno: Lucía Gómez</a:t></a:r></a:p>
    </p:sld>`;
    const slide2 = `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <a:p><a:r><a:t>Dirección IP y máscara de subred</a:t></a:r></a:p>
    </p:sld>`;
    const slide10 = `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <a:p><a:r><a:t>Conclusiones finales</a:t></a:r></a:p>
    </p:sld>`;

    const pptxBytes = zipSync({
      'ppt/presentation.xml': strToU8('<p:presentation/>'),
      'ppt/slides/slide10.xml': strToU8(slide10),
      'ppt/slides/slide1.xml': strToU8(slide1),
      'ppt/slides/slide2.xml': strToU8(slide2),
    });

    const result = await SubmissionAnalyzer.analyzeFile('redes.pptx', pptxBytes);
    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('pptx');
      expect(result.readability).toBe('full');
      expect(result.content).toContain('Redes Locales y TCP/IP');
      expect(result.content).toContain('Dirección IP y máscara de subred');
      expect(result.content).toContain('Conclusiones finales');
      // Verificar orden numérico (slide 2 antes de slide 10)
      expect(result.content.indexOf('Dirección IP')).toBeLessThan(
        result.content.indexOf('Conclusiones finales')
      );
    }
  });

  it('marca como unreadable un .pptx sin texto (solo imágenes)', async () => {
    const emptySlide = `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:pic/></p:sld>`;
    const pptxBytes = zipSync({
      'ppt/presentation.xml': strToU8('<p:presentation/>'),
      'ppt/slides/slide1.xml': strToU8(emptySlide),
    });

    const result = await SubmissionAnalyzer.analyzeFile('solo_fotos.pptx', pptxBytes);
    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('pptx');
      expect(result.readability).toBe('unreadable');
      expect(result.readabilityWarning).toContain('sin texto extraíble');
    }
  });

  it('extrae diapositivas de presentaciones LibreOffice Impress .odp incluso sin extensión', async () => {
    const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body>
    <office:presentation>
      <draw:page draw:name="page1">
        <text:p>Seguridad en Internet</text:p>
        <text:p>Contraseñas seguras &amp; 2FA</text:p>
      </draw:page>
      <draw:page draw:name="page2">
        <text:p>Phishing e ingeniería social</text:p>
      </draw:page>
    </office:presentation>
  </office:body>
</office:document-content>`;

    const odpBytes = zipSync({
      'content.xml': strToU8(contentXml),
    });

    const result = await SubmissionAnalyzer.analyzeFile('Presentacion sin extension', odpBytes);
    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('odp');
      expect(result.readability).toBe('full');
      expect(result.content).toContain('--- Diapositiva 1 ---');
      expect(result.content).toContain('Contraseñas seguras & 2FA');
      expect(result.content).toContain('--- Diapositiva 2 ---');
      expect(result.content).toContain('Phishing e ingeniería social');
    }
  });
});
