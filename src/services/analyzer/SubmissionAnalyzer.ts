import { unzipSync, inflateSync, strFromU8 } from 'fflate';
import type { SpreadsheetAnalysis } from './SheetAnalyzer';
import { analyzeCode, isSupportedCodeFile, type CodeAnalysis } from './CodeAnalyzer';
import { analyzeOdpFile, analyzePptxFile } from './PresentationAnalyzer';
import { analyzeGenericZipFile } from './ZipAnalyzer';

export type SubmissionReadability = 'full' | 'partial' | 'unreadable';

export interface ScratchAnalysis {
  isScratch: true;
  totalBlocks: number;
  totalSprites: number;
  sprites: string[];
  variables: string[];
  blockCategories: Record<string, number>;
  keyBlocks: string[];
  summary: string;
  readability?: SubmissionReadability;
  readabilityWarning?: string;
}

export interface TextAnalysis {
  isScratch: false;
  fileName: string;
  fileType: string;
  content: string;
  lineCount: number;
  codeAnalysis?: CodeAnalysis;
  spreadsheetAnalysis?: SpreadsheetAnalysis;
  imageDataUrl?: string;
  readability?: SubmissionReadability;
  readabilityWarning?: string;
}

export type AnalyzedSubmission = ScratchAnalysis | TextAnalysis;

export const MAX_INLINE_IMAGE_BYTES = 1_500_000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function guessImageMime(fileName: string, fileBytes: Uint8Array, mimeType?: string): string {
  if (mimeType && mimeType.startsWith('image/')) return mimeType;
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (fileBytes.length >= 3 && fileBytes[0] === 0xff && fileBytes[1] === 0xd8 && fileBytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return 'image/png';
}

/**
 * Extrae texto legible de content.xml en archivos LibreOffice/OpenOffice .odt
 */
export function extractTextFromOdtXml(xmlStr: string): string {
  return xmlStr
    .replace(/<text:h[^>]*>(.*?)<\/text:h>/gi, '\n# $1\n')
    .replace(/<text:p[^>]*>(.*?)<\/text:p>/gi, '\n$1\n')
    .replace(/<text:line-break\s*\/?>/gi, '\n')
    .replace(/<text:tab\s*\/?>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extrae texto legible de word/document.xml en archivos Microsoft Word .docx
 */
export function extractTextFromDocxXml(xmlStr: string): string {
  return xmlStr
    .replace(/<w:p[^>]*>(.*?)<\/w:p>/gi, (match) => {
      const texts = match.match(/<w:t[^>]*>(.*?)<\/w:t>/gi) || [];
      const paragraphText = texts.map((t) => t.replace(/<[^>]+>/g, '')).join('');
      return `\n${paragraphText}\n`;
    })
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extrae texto de streams en archivos PDF estándar
 */
export function extractTextFromPdfBytes(fileBytes: Uint8Array): string {
  try {
    const textPieces: string[] = [];
    const len = fileBytes.length;
    let i = 0;
    let streamCount = 0;

    while (i < len && streamCount < 60) {
      // Buscar la secuencia 'stream'
      if (
        fileBytes[i] === 115 && // s
        fileBytes[i + 1] === 116 && // t
        fileBytes[i + 2] === 114 && // r
        fileBytes[i + 3] === 101 && // e
        fileBytes[i + 4] === 97 && // a
        fileBytes[i + 5] === 109 // m
      ) {
        let start = i + 6;
        if (fileBytes[start] === 13) start++; // \r
        if (fileBytes[start] === 10) start++; // \n

        // Buscar 'endstream'
        let end = start;
        while (end < len - 9) {
          if (
            fileBytes[end] === 101 && // e
            fileBytes[end + 1] === 110 && // n
            fileBytes[end + 2] === 100 && // d
            fileBytes[end + 3] === 115 && // s
            fileBytes[end + 4] === 116 && // t
            fileBytes[end + 5] === 114 && // r
            fileBytes[end + 6] === 101 && // e
            fileBytes[end + 7] === 97 && // a
            fileBytes[end + 8] === 109 // m
          ) {
            break;
          }
          end++;
        }

        let actualEnd = end;
        if (actualEnd > start && fileBytes[actualEnd - 1] === 10) actualEnd--;
        if (actualEnd > start && fileBytes[actualEnd - 1] === 13) actualEnd--;

        const streamBytes = fileBytes.subarray(start, actualEnd);
        streamCount++;

        let text = '';
        try {
          const inflated = inflateSync(streamBytes);
          text = strFromU8(inflated);
        } catch {
          try {
            text = strFromU8(streamBytes);
          } catch {
            // Ignorar stream no decodificable
          }
        }

        if (text) {
          const tjRegex = /\(([^)]+)\)\s*Tj/g;
          let m: RegExpExecArray | null;
          while ((m = tjRegex.exec(text)) !== null) {
            textPieces.push(m[1]);
          }

          const arrRegex = /\[(.*?)\]\s*TJ/g;
          while ((m = arrRegex.exec(text)) !== null) {
            const inReg = /\(([^)]+)\)/g;
            let im: RegExpExecArray | null;
            while ((im = inReg.exec(m[1])) !== null) {
              textPieces.push(im[1]);
            }
          }
        }

        i = end + 9;
      } else {
        i++;
      }
    }

    if (textPieces.length > 0) {
      return textPieces
        .join(' ')
        .replace(/\\([0-9]{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)))
        .replace(/\\([()nrtbf\\])/g, (_, esc) => {
          if (esc === 'n') return '\n';
          if (esc === 't') return '\t';
          return esc;
        })
        .replace(/\s+/g, ' ')
        .trim();
    }
  } catch {
    // Fallback silencioso
  }
  return '';
}

export class SubmissionAnalyzer {
  /**
   * Analiza un archivo entregado por un estudiante (Scratch .sb3, LibreOffice .odt, Word .docx, PDF, imágenes o código).
   * Identifica el tipo por extensión, MIME type y firmas binarias (magic numbers), permitiendo procesar
   * archivos donde el estudiante no puso extensión al guardarlo.
   */
  static async analyzeFile(
    fileName: string,
    fileBytes: Uint8Array,
    mimeType?: string
  ): Promise<AnalyzedSubmission> {
    const lowerName = fileName.toLowerCase();

    // 1. Detección de imágenes (capturas de pantalla, evidencias gráficas)
    const isImage =
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.webp') ||
      lowerName.endsWith('.gif') ||
      Boolean(mimeType && mimeType.startsWith('image/')) ||
      (fileBytes.length >= 8 &&
        fileBytes[0] === 0x89 &&
        fileBytes[1] === 0x50 &&
        fileBytes[2] === 0x4e &&
        fileBytes[3] === 0x47);

    if (isImage) {
      let imageDataUrl: string | undefined;
      if (fileBytes.byteLength > 0 && fileBytes.byteLength <= MAX_INLINE_IMAGE_BYTES) {
        try {
          const mime = guessImageMime(fileName, fileBytes, mimeType);
          imageDataUrl = `data:${mime};base64,${bytesToBase64(fileBytes)}`;
        } catch {
          // fallback sin base64
        }
      }
      return {
        isScratch: false,
        fileName,
        fileType: lowerName.split('.').pop() || 'imagen',
        content: `[Captura de pantalla o imagen adjunta: "${fileName}" (${fileBytes.byteLength} bytes). El alumno ha aportado esta imagen como evidencia gráfica de su práctica].`,
        lineCount: 1,
        imageDataUrl,
        readability: imageDataUrl ? 'partial' : 'unreadable',
        readabilityWarning: imageDataUrl
          ? 'Imagen adjunta: requiere un modelo con soporte de visión.'
          : `Imagen demasiado grande (${Math.round(fileBytes.byteLength / 1024)} KB > 1500 KB) para enviarla al modelo.`,
      };
    }

    // 1b. Hojas de cálculo directas (.csv, .xls)
    if (
      lowerName.endsWith('.csv') ||
      lowerName.endsWith('.xls') ||
      Boolean(mimeType && (mimeType.includes('text/csv') || mimeType.includes('ms-excel')))
    ) {
      return this.analyzeSpreadsheetFile(fileName, fileBytes);
    }

    // 2. Detección de contenedores ZIP (Scratch .sb3, LibreOffice .odt/.ods, Office .docx/.xlsx o .zip)
    // Se comprueba tanto por extensión/mimetype como por firma binaria (PK\x03\x04) para casos donde
    // el estudiante no puso extensión en el nombre del archivo.
    const hasZipMagic =
      fileBytes.length >= 4 &&
      fileBytes[0] === 0x50 &&
      fileBytes[1] === 0x4b &&
      (fileBytes[2] === 0x03 || fileBytes[2] === 0x05 || fileBytes[2] === 0x07);

    const isZipByExtOrMime =
      lowerName.endsWith('.sb3') ||
      lowerName.endsWith('.odt') ||
      lowerName.endsWith('.ods') ||
      lowerName.endsWith('.odp') ||
      lowerName.endsWith('.docx') ||
      lowerName.endsWith('.xlsx') ||
      lowerName.endsWith('.pptx') ||
      lowerName.endsWith('.zip') ||
      Boolean(
        mimeType &&
          (mimeType.includes('opendocument') ||
            mimeType.includes('openxmlformats') ||
            mimeType.includes('spreadsheet') ||
            mimeType.includes('presentation') ||
            mimeType.includes('zip'))
      );

    if (hasZipMagic || isZipByExtOrMime) {
      try {
        const unzipped = unzipSync(fileBytes);

        // Scratch 3: contiene project.json
        if (unzipped['project.json'] || lowerName.endsWith('.sb3')) {
          return this.analyzeScratchFile(fileBytes, unzipped);
        }

        // Excel .xlsx: contiene xl/workbook.xml
        if (
          unzipped['xl/workbook.xml'] ||
          lowerName.endsWith('.xlsx') ||
          Boolean(mimeType && mimeType.includes('spreadsheetml'))
        ) {
          return this.analyzeSpreadsheetFile(fileName, fileBytes);
        }

        // PowerPoint .pptx: contiene ppt/presentation.xml o diapositivas ppt/slides/slideN.xml
        if (
          unzipped['ppt/presentation.xml'] ||
          lowerName.endsWith('.pptx') ||
          Boolean(mimeType && mimeType.includes('presentationml')) ||
          Object.keys(unzipped).some((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        ) {
          return analyzePptxFile(fileName, fileBytes, unzipped);
        }

        // LibreOffice Impress .odp: content.xml con <office:presentation> o mimetype presentation
        const isOdpByMimeOrExt =
          lowerName.endsWith('.odp') ||
          Boolean(mimeType && mimeType.includes('opendocument.presentation'));
        const odtOrOdsContentXml = unzipped['content.xml'] ? strFromU8(unzipped['content.xml']) : '';
        if (isOdpByMimeOrExt || odtOrOdsContentXml.includes('<office:presentation')) {
          return analyzeOdpFile(fileName, fileBytes, unzipped);
        }

        // LibreOffice Calc .ods: content.xml con <office:spreadsheet> o mimetype spreadsheet
        const isOdsByMimeOrExt =
          lowerName.endsWith('.ods') ||
          Boolean(mimeType && mimeType.includes('opendocument.spreadsheet'));
        if (isOdsByMimeOrExt || odtOrOdsContentXml.includes('<office:spreadsheet')) {
          return this.analyzeSpreadsheetFile(fileName, fileBytes);
        }

        // LibreOffice / OpenOffice Writer .odt: contiene content.xml
        if (
          unzipped['content.xml'] ||
          lowerName.endsWith('.odt') ||
          Boolean(mimeType && mimeType.includes('opendocument.text'))
        ) {
          return this.analyzeOdtFile(fileName, fileBytes, unzipped);
        }

        // Microsoft Word: contiene word/document.xml
        if (
          unzipped['word/document.xml'] ||
          lowerName.endsWith('.docx') ||
          Boolean(mimeType && mimeType.includes('wordprocessingml'))
        ) {
          return this.analyzeDocxFile(fileName, fileBytes, unzipped);
        }

        // Archivo ZIP genérico: analiza en profundidad los archivos internos soportados
        return await analyzeGenericZipFile(
          fileName,
          fileBytes,
          (innerName, innerBytes) => this.analyzeFile(innerName, innerBytes),
          unzipped
        );
      } catch {
        // Si falló unzip, continuar con otros detectores
      }
    }

    // 3. Documentos PDF (%PDF)
    const isPdf =
      lowerName.endsWith('.pdf') ||
      Boolean(mimeType && mimeType.includes('pdf')) ||
      (fileBytes.length >= 4 &&
        fileBytes[0] === 0x25 &&
        fileBytes[1] === 0x50 &&
        fileBytes[2] === 0x44 &&
        fileBytes[3] === 0x46);

    if (isPdf) {
      return this.analyzePdfFile(fileName, fileBytes);
    }

    // 4. Archivos de texto o código fuente
    try {
      const textContent = strFromU8(fileBytes);
      if (textContent.includes('\u0000')) {
        const ext = lowerName.includes('.') ? lowerName.split('.').pop() || 'binario' : 'binario';
        return {
          isScratch: false,
          fileName,
          fileType: ext,
          content: `[Archivo binario no reconocido "${fileName}" (${fileBytes.byteLength} bytes)].`,
          lineCount: 1,
          readability: 'unreadable',
          readabilityWarning: `Formato binario (.${ext}) no soportado actualmente.`,
        };
      }

      const lines = textContent.split('\n');
      const codeAnalysis = isSupportedCodeFile(fileName)
        ? analyzeCode(textContent, fileName)
        : undefined;
      return {
        isScratch: false,
        fileName,
        fileType: lowerName.split('.').pop() || 'txt',
        content: textContent,
        lineCount: lines.length,
        codeAnalysis,
        readability: 'full',
      };
    } catch (err) {
      return {
        isScratch: false,
        fileName,
        fileType: 'error',
        content: `Error al leer archivo: ${err instanceof Error ? err.message : String(err)}`,
        lineCount: 0,
        readability: 'unreadable',
        readabilityWarning: `Error al leer archivo: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * Analiza hojas de cálculo (.xlsx, .ods, .csv) extrayendo fórmulas, valores y alertas pedagógicas
   */
  static async analyzeSpreadsheetFile(
    fileName: string,
    fileBytes: Uint8Array
  ): Promise<TextAnalysis> {
    const { analyzeSpreadsheet } = await import('./SheetAnalyzer');
    const spreadsheetAnalysis = await analyzeSpreadsheet(fileBytes);
    const ext = fileName.toLowerCase().split('.').pop() || 'ods';
    const content = spreadsheetAnalysis.summaryText;
    return {
      isScratch: false,
      fileName,
      fileType: ext,
      content,
      lineCount: content.split('\n').length,
      spreadsheetAnalysis,
      readability: spreadsheetAnalysis.success ? 'full' : 'unreadable',
      ...(spreadsheetAnalysis.success
        ? {}
        : { readabilityWarning: 'No se pudo leer la hoja de cálculo.' }),
    };
  }

  /**
   * Extrae el texto completo de un documento LibreOffice .odt
   */
  static analyzeOdtFile(
    fileName: string,
    fileBytes: Uint8Array,
    preUnzipped?: Record<string, Uint8Array>
  ): TextAnalysis {
    try {
      const unzipped = preUnzipped || unzipSync(fileBytes);
      const contentXmlBytes = unzipped['content.xml'];

      if (!contentXmlBytes) {
        throw new Error('El archivo no contiene content.xml válido.');
      }

      const xmlStr = strFromU8(contentXmlBytes);
      const textContent = extractTextFromOdtXml(xmlStr);
      const lines = textContent.split('\n');

      return {
        isScratch: false,
        fileName,
        fileType: 'odt',
        content: textContent || '[Documento .odt vacío o sin texto legible].',
        lineCount: lines.length,
        readability: textContent ? 'full' : 'unreadable',
        ...(textContent ? {} : { readabilityWarning: 'Documento .odt vacío o sin texto legible.' }),
      };
    } catch (err) {
      return {
        isScratch: false,
        fileName,
        fileType: 'odt',
        content: `Error al procesar documento LibreOffice .odt: ${err instanceof Error ? err.message : String(err)}`,
        lineCount: 0,
        readability: 'unreadable',
        readabilityWarning: 'No se pudo extraer texto del documento .odt.',
      };
    }
  }

  /**
   * Extrae el texto completo de un documento Microsoft Word .docx
   */
  static analyzeDocxFile(
    fileName: string,
    fileBytes: Uint8Array,
    preUnzipped?: Record<string, Uint8Array>
  ): TextAnalysis {
    try {
      const unzipped = preUnzipped || unzipSync(fileBytes);
      const docXmlBytes = unzipped['word/document.xml'];

      if (!docXmlBytes) {
        throw new Error('El archivo no contiene word/document.xml válido.');
      }

      const xmlStr = strFromU8(docXmlBytes);
      const textContent = extractTextFromDocxXml(xmlStr);
      const lines = textContent.split('\n');

      return {
        isScratch: false,
        fileName,
        fileType: 'docx',
        content: textContent || '[Documento .docx vacío o sin texto legible].',
        lineCount: lines.length,
        readability: textContent ? 'full' : 'unreadable',
        ...(textContent ? {} : { readabilityWarning: 'Documento .docx vacío o sin texto legible.' }),
      };
    } catch (err) {
      return {
        isScratch: false,
        fileName,
        fileType: 'docx',
        content: `Error al procesar documento Word .docx: ${err instanceof Error ? err.message : String(err)}`,
        lineCount: 0,
        readability: 'unreadable',
        readabilityWarning: 'No se pudo extraer texto del documento .docx.',
      };
    }
  }

  /**
   * Extrae el texto de un documento PDF
   */
  static analyzePdfFile(fileName: string, fileBytes: Uint8Array): TextAnalysis {
    try {
      const extracted = extractTextFromPdfBytes(fileBytes);
      const hasText = Boolean(extracted.trim());
      const content =
        extracted.trim() ||
        `[Documento PDF "${fileName}" (${fileBytes.byteLength} bytes) adjunto por el estudiante. No se detectó texto plano seleccionable (posible imagen o escaneo)].`;
      const lines = content.split('\n');

      return {
        isScratch: false,
        fileName,
        fileType: 'pdf',
        content,
        lineCount: lines.length,
        readability: hasText ? 'partial' : 'unreadable',
        readabilityWarning: hasText
          ? 'PDF: solo se extrae texto plano (no gráficos, diagramas ni imágenes incrustadas).'
          : 'PDF sin texto seleccionable (posible escaneo o imagen). Requiere revisión manual.',
      };
    } catch (err) {
      return {
        isScratch: false,
        fileName,
        fileType: 'pdf',
        content: `Error al procesar documento PDF: ${err instanceof Error ? err.message : String(err)}`,
        lineCount: 0,
        readability: 'unreadable',
        readabilityWarning: 'Error al leer el documento PDF.',
      };
    }
  }

  /**
   * Descomprime en memoria el archivo Scratch .sb3 y extrae el análisis de project.json
   */
  static analyzeScratchFile(
    fileBytes: Uint8Array,
    preUnzipped?: Record<string, Uint8Array>
  ): ScratchAnalysis {
    try {
      const unzipped = preUnzipped || unzipSync(fileBytes);
      const projectJsonBytes = unzipped['project.json'];

      if (!projectJsonBytes) {
        throw new Error('El archivo no contiene un project.json válido de Scratch.');
      }

      const jsonStr = strFromU8(projectJsonBytes);
      const project = JSON.parse(jsonStr);

      const targets = project.targets || [];
      const sprites: string[] = [];
      const variablesSet = new Set<string>();
      const categoryCounts: Record<string, number> = {};
      const keyBlocksFound = new Set<string>();
      let totalBlocks = 0;

      for (const target of targets) {
        if (!target.isStage) {
          sprites.push(target.name || 'Objeto');
        }

        // Variables
        if (target.variables) {
          for (const v of Object.values(target.variables)) {
            if (Array.isArray(v) && typeof v[0] === 'string') {
              variablesSet.add(v[0]);
            }
          }
        }

        // Bloques
        if (target.blocks) {
          for (const block of Object.values(target.blocks)) {
            if (block && typeof block === 'object' && 'opcode' in block) {
              totalBlocks++;
              const opcode = String(block.opcode);
              const category = opcode.split('_')[0] || 'otro';
              categoryCounts[category] = (categoryCounts[category] || 0) + 1;

              // Identificar bloques clave pedagógicos
              if (opcode.includes('whenflagclicked')) keyBlocksFound.add('Bandera verde (al inicio)');
              if (opcode.includes('whenkeypressed')) keyBlocksFound.add('Al presionar tecla');
              if (opcode.includes('repeat')) keyBlocksFound.add('Bucle repetir');
              if (opcode.includes('forever')) keyBlocksFound.add('Bucle por siempre');
              if (opcode.includes('if')) keyBlocksFound.add('Condicional si / si no');
              if (opcode.includes('touching')) keyBlocksFound.add('Sensor tocando objeto/color');
              if (opcode.includes('broadcast')) keyBlocksFound.add('Mensajes / difusión');
            }
          }
        }
      }

      const variables = Array.from(variablesSet);
      const keyBlocks = Array.from(keyBlocksFound);

      const summary = `Proyecto Scratch con ${totalBlocks} bloques en total en ${sprites.length} objetos (${sprites.join(', ') || 'sin objetos'}).
Categorías de bloques usadas: ${Object.entries(categoryCounts).map(([cat, count]) => `${cat} (${count})`).join(', ')}.
Estructuras algorítmicas detectadas: ${keyBlocks.join(', ') || 'ninguna'}.
Variables creadas: ${variables.join(', ') || 'ninguna'}.`;

      return {
        isScratch: true,
        totalBlocks,
        totalSprites: sprites.length,
        sprites,
        variables,
        blockCategories: categoryCounts,
        keyBlocks,
        summary,
        readability: 'full',
      };
    } catch (err) {
      return {
        isScratch: true,
        totalBlocks: 0,
        totalSprites: 0,
        sprites: [],
        variables: [],
        blockCategories: {},
        keyBlocks: [],
        summary: `Error al descomprimir el proyecto Scratch: ${err instanceof Error ? err.message : String(err)}`,
        readability: 'unreadable',
        readabilityWarning: 'No se pudo descomprimir el proyecto Scratch .sb3.',
      };
    }
  }

  /**
   * Limpia y formatea textos en línea (Moodle onlinetext)
   */
  static cleanOnlineText(html: string): string {
    return html
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim();
  }
}
