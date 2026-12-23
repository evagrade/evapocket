import { unzipSync, strFromU8 } from 'fflate';
import type { TextAnalysis } from './SubmissionAnalyzer';

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Extrae texto de un XML de diapositiva de PowerPoint (`ppt/slides/slideN.xml`).
 */
export function extractTextFromPptxSlideXml(xmlStr: string): string {
  const paragraphs: string[] = [];
  const pMatches = xmlStr.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/gi) || [];

  for (const p of pMatches) {
    const runs = p.match(/<a:t\b[^>]*>[\s\S]*?<\/a:t>/gi) || [];
    const line = runs
      .map((r) => decodeXmlEntities(r.replace(/<[^>]+>/g, '')))
      .join('')
      .trim();
    if (line) {
      paragraphs.push(line);
    }
  }

  return paragraphs.join('\n').trim();
}

/**
 * Extrae diapositivas de `content.xml` en presentaciones LibreOffice Impress `.odp`.
 */
export function extractSlidesFromOdpXml(xmlStr: string): string[] {
  const pageMatches = xmlStr.match(/<draw:page\b[^>]*>[\s\S]*?<\/draw:page>/gi) || [];
  const slides: string[] = [];

  for (const page of pageMatches) {
    const text = page
      .replace(/<text:h[^>]*>([\s\S]*?)<\/text:h>/gi, '\n# $1\n')
      .replace(/<text:p[^>]*>([\s\S]*?)<\/text:p>/gi, '\n$1\n')
      .replace(/<text:line-break\s*\/?>/gi, '\n')
      .replace(/<text:tab\s*\/?>/gi, '\t')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n');
    const cleaned = decodeXmlEntities(text).trim();
    slides.push(cleaned);
  }

  return slides;
}

/**
 * Analiza presentaciones PowerPoint (`.pptx`) extrayendo el texto por diapositiva.
 */
export function analyzePptxFile(
  fileName: string,
  fileBytes: Uint8Array,
  preUnzipped?: Record<string, Uint8Array>
): TextAnalysis {
  try {
    const unzipped = preUnzipped || unzipSync(fileBytes);
    const slideEntries = Object.keys(unzipped)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml$/i)?.[1] || 0);
        const nb = Number(b.match(/slide(\d+)\.xml$/i)?.[1] || 0);
        return na - nb;
      });

    if (slideEntries.length === 0) {
      return {
        isScratch: false,
        fileName,
        fileType: 'pptx',
        content: `[Presentación PowerPoint "${fileName}" sin diapositivas legibles].`,
        lineCount: 1,
        readability: 'unreadable',
        readabilityWarning: 'Presentación .pptx sin diapositivas legibles.',
      };
    }

    const sections: string[] = [];
    let slidesWithText = 0;

    for (let idx = 0; idx < slideEntries.length; idx++) {
      const xml = strFromU8(unzipped[slideEntries[idx]]);
      const slideText = extractTextFromPptxSlideXml(xml);
      if (slideText) {
        slidesWithText++;
        sections.push(`--- Diapositiva ${idx + 1} ---\n${slideText}`);
      } else {
        sections.push(`--- Diapositiva ${idx + 1} ---\n[Sin texto (posible imagen o gráfico)]`);
      }
    }

    const header = `Presentación PowerPoint (${slideEntries.length} diapositivas, ${slidesWithText} con texto):`;
    const content = `${header}\n\n${sections.join('\n\n')}`;

    return {
      isScratch: false,
      fileName,
      fileType: 'pptx',
      content,
      lineCount: content.split('\n').length,
      readability: slidesWithText > 0 ? 'full' : 'unreadable',
      ...(slidesWithText === 0
        ? {
            readabilityWarning:
              'Presentación .pptx sin texto extraíble (posiblemente compuesta solo por imágenes).',
          }
        : {}),
    };
  } catch (err) {
    return {
      isScratch: false,
      fileName,
      fileType: 'pptx',
      content: `Error al procesar presentación PowerPoint .pptx: ${err instanceof Error ? err.message : String(err)}`,
      lineCount: 0,
      readability: 'unreadable',
      readabilityWarning: 'No se pudo descomprimir la presentación .pptx.',
    };
  }
}

/**
 * Analiza presentaciones LibreOffice Impress (`.odp`) extrayendo el texto por diapositiva.
 */
export function analyzeOdpFile(
  fileName: string,
  fileBytes: Uint8Array,
  preUnzipped?: Record<string, Uint8Array>
): TextAnalysis {
  try {
    const unzipped = preUnzipped || unzipSync(fileBytes);
    const contentXml = unzipped['content.xml'];
    if (!contentXml) {
      throw new Error('El archivo no contiene content.xml válido.');
    }

    const xmlStr = strFromU8(contentXml);
    const slides = extractSlidesFromOdpXml(xmlStr);

    if (slides.length === 0) {
      return {
        isScratch: false,
        fileName,
        fileType: 'odp',
        content: `[Presentación LibreOffice Impress "${fileName}" sin diapositivas legibles].`,
        lineCount: 1,
        readability: 'unreadable',
        readabilityWarning: 'Presentación .odp sin diapositivas legibles.',
      };
    }

    let slidesWithText = 0;
    const sections = slides.map((text, idx) => {
      if (text) {
        slidesWithText++;
        return `--- Diapositiva ${idx + 1} ---\n${text}`;
      }
      return `--- Diapositiva ${idx + 1} ---\n[Sin texto (posible imagen o gráfico)]`;
    });

    const header = `Presentación LibreOffice Impress (${slides.length} diapositivas, ${slidesWithText} con texto):`;
    const content = `${header}\n\n${sections.join('\n\n')}`;

    return {
      isScratch: false,
      fileName,
      fileType: 'odp',
      content,
      lineCount: content.split('\n').length,
      readability: slidesWithText > 0 ? 'full' : 'unreadable',
      ...(slidesWithText === 0
        ? {
            readabilityWarning:
              'Presentación .odp sin texto extraíble (posiblemente compuesta solo por imágenes).',
          }
        : {}),
    };
  } catch (err) {
    return {
      isScratch: false,
      fileName,
      fileType: 'odp',
      content: `Error al procesar presentación LibreOffice .odp: ${err instanceof Error ? err.message : String(err)}`,
      lineCount: 0,
      readability: 'unreadable',
      readabilityWarning: 'No se pudo procesar la presentación .odp.',
    };
  }
}
