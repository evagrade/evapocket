import { describe, it, expect } from 'vitest';
import { SubmissionAnalyzer } from './SubmissionAnalyzer';
import { zipSync, strToU8 } from 'fflate';

describe('SubmissionAnalyzer', () => {
  it('analiza archivos de texto plano o código Python', async () => {
    const pythonCode = 'def saludar():\n    print("Hola mundo")\n';
    const bytes = strToU8(pythonCode);

    const result = await SubmissionAnalyzer.analyzeFile('algoritmo.py', bytes);

    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileName).toBe('algoritmo.py');
      expect(result.fileType).toBe('py');
      expect(result.content).toBe(pythonCode);
      expect(result.lineCount).toBe(3);
    }
  });

  it('analiza proyectos Scratch .sb3 extrayendo bloques, sprites y variables', async () => {
    const mockProject = {
      targets: [
        {
          isStage: true,
          name: 'Stage',
          variables: {
            v1: ['puntos', 10],
          },
          blocks: {},
        },
        {
          isStage: false,
          name: 'Personaje 1',
          variables: {},
          blocks: {
            b1: { opcode: 'event_whenflagclicked', topLevel: true },
            b2: { opcode: 'control_forever', topLevel: false },
            b3: { opcode: 'motion_movesteps', topLevel: false },
            b4: { opcode: 'control_if', topLevel: false },
          },
        },
      ],
    };

    const zipBytes = zipSync({
      'project.json': strToU8(JSON.stringify(mockProject)),
    });

    const result = await SubmissionAnalyzer.analyzeFile('reto1.sb3', zipBytes);

    expect(result.isScratch).toBe(true);
    if (result.isScratch) {
      expect(result.totalBlocks).toBe(4);
      expect(result.totalSprites).toBe(1);
      expect(result.sprites).toContain('Personaje 1');
      expect(result.variables).toContain('puntos');
      expect(result.keyBlocks).toContain('Bandera verde (al inicio)');
      expect(result.keyBlocks).toContain('Bucle por siempre');
      expect(result.keyBlocks).toContain('Condicional si / si no');
      expect(result.summary).toContain('Personaje 1');
      expect(result.summary).toContain('puntos');
    }
  });

  it('limpia textos en línea HTML (onlinetext)', () => {
    const html = '<p>He realizado la actividad en este enlace: <a href="https://scratch.mit.edu">Scratch</a></p><br><p>&iquest;Est&aacute; bien?</p>';
    const cleaned = SubmissionAnalyzer.cleanOnlineText(html);

    expect(cleaned).toContain('He realizado la actividad en este enlace: Scratch');
  });

  it('analiza documentos LibreOffice .odt extrayendo títulos y párrafos de content.xml', async () => {
    const mockContentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body>
    <office:text>
      <text:h text:outline-level="1">Auditoria de la CPU a Linux</text:h>
      <text:p>Nombre del alumno: Haniel</text:p>
      <text:p>Comando ejecutado: lscpu &amp; cat /proc/cpuinfo</text:p>
      <text:p>La frecuencia máxima del procesador es 3.2GHz.</text:p>
    </office:text>
  </office:body>
</office:document-content>`;

    const zipBytes = zipSync({
      'content.xml': strToU8(mockContentXml),
    });

    const result = await SubmissionAnalyzer.analyzeFile('tarea_auditoria.odt', zipBytes);

    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('odt');
      expect(result.content).toContain('Auditoria de la CPU a Linux');
      expect(result.content).toContain('Haniel');
      expect(result.content).toContain('lscpu & cat /proc/cpuinfo');
      expect(result.content).toContain('3.2GHz');
      expect(result.lineCount).toBeGreaterThan(1);
    }
  });

  it('analiza documentos Microsoft Word .docx extrayendo párrafos de word/document.xml', async () => {
    const mockDocxXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r><w:t>Memoria RAM y Caché</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Resumen del ejercicio realizado en clase de Digitalización.</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;

    const zipBytes = zipSync({
      'word/document.xml': strToU8(mockDocxXml),
    });

    const result = await SubmissionAnalyzer.analyzeFile('ejercicio_memoria.docx', zipBytes);

    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('docx');
      expect(result.content).toContain('Memoria RAM y Caché');
      expect(result.content).toContain('Resumen del ejercicio realizado en clase de Digitalización.');
      expect(result.lineCount).toBeGreaterThan(1);
    }
  });

  it('detecta y extrae correctamente archivos ODT guardados SIN extensión (ej: Haniel)', async () => {
    const mockContentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body>
    <office:text>
      <text:h text:outline-level="1">Model comercial i arquitectura</text:h>
      <text:p>Architecture: x86_64</text:p>
      <text:p>Cores: 2 Thread: 1</text:p>
    </office:text>
  </office:body>
</office:document-content>`;

    const zipBytes = zipSync({
      'content.xml': strToU8(mockContentXml),
    });

    // Archivo con nombre literal "Preguntas del ram i cpu" sin ".odt"
    const result = await SubmissionAnalyzer.analyzeFile(
      'Preguntas del ram i cpu',
      zipBytes,
      'application/vnd.oasis.opendocument.text'
    );

    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('odt');
      expect(result.content).toContain('Architecture: x86_64');
      expect(result.content).toContain('Cores: 2 Thread: 1');
    }
  });

  it('identifica evidencias de capturas de pantalla o imágenes y genera data URL base64', async () => {
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0]);
    const result = await SubmissionAnalyzer.analyzeFile('screenshot lscpu.png', fakePng, 'image/png');

    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('png');
      expect(result.content).toContain('Captura de pantalla o imagen adjunta');
      expect(result.content).toContain('screenshot lscpu.png');
      expect(result.imageDataUrl).toMatch(/^data:image\/png;base64,/);
    }
  });

  it('adjunta diagnóstico estático de código a archivos Python', async () => {
    const badPy = 'def hola()\n    print("hi")\n';
    const result = await SubmissionAnalyzer.analyzeFile('script.py', strToU8(badPy));

    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.codeAnalysis?.syntax.valid).toBe(false);
      expect(result.codeAnalysis?.summaryText).toContain("Falta ':'");
    }
  });

  it('analiza hojas de cálculo CSV/Excel extrayendo valores y métricas', async () => {
    const csv = 'Producto,Precio\nManzana,2\nPera,3\n';
    const result = await SubmissionAnalyzer.analyzeFile('lista.csv', strToU8(csv), 'text/csv');

    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('csv');
      expect(result.spreadsheetAnalysis?.success).toBe(true);
      expect(result.content).toContain('Análisis de Hoja de Cálculo');
    }
  });

  it('identifica y procesa documentos PDF', async () => {
    const fakePdf = strToU8('%PDF-1.4\n1 0 obj\n<<\n>>\nendobj\ntrailer\n<<\n>>\n%%EOF');
    const result = await SubmissionAnalyzer.analyzeFile('informe.pdf', fakePdf, 'application/pdf');

    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('pdf');
      expect(result.content).toBeDefined();
      expect(result.readability).toBe('unreadable');
      expect(result.readabilityWarning).toContain('PDF sin texto seleccionable');
    }
  });

  it('marca archivos binarios no soportados (ej. AutoCAD .dwg) como unreadable', async () => {
    const fakeDwg = new Uint8Array([0x41, 0x43, 0x31, 0x30, 0x33, 0x32, 0x00, 0x00, 0x01, 0x02]);
    const result = await SubmissionAnalyzer.analyzeFile('plano.dwg', fakeDwg);

    expect(result.isScratch).toBe(false);
    if (!result.isScratch) {
      expect(result.fileType).toBe('dwg');
      expect(result.readability).toBe('unreadable');
      expect(result.readabilityWarning).toContain('.dwg');
    }
  });
});


