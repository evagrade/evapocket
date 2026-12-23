import { unzipSync } from 'fflate';
import type { AnalyzedSubmission, TextAnalysis } from './SubmissionAnalyzer';

const MAX_ANALYZED_INNER_FILES = 12;
const MAX_INNER_FILE_CHARS = 2500;
const MAX_TOTAL_ZIP_CHARS = 12_000;

const IGNORED_PATH_PATTERNS: readonly RegExp[] = [
  /(?:^|\/)__MACOSX(?:\/|$)/i,
  /(?:^|\/)\.DS_Store$/i,
  /(?:^|\/)Thumbs\.db$/i,
  /(?:^|\/)node_modules(?:\/|$)/i,
  /(?:^|\/)\.git(?:\/|$)/i,
  /(?:^|\/)__pycache__(?:\/|$)/i,
];

function isIgnoredZipEntry(path: string, bytes: Uint8Array): boolean {
  if (!path || path.endsWith('/')) return true;
  if (bytes.byteLength === 0) return true;
  return IGNORED_PATH_PATTERNS.some((re) => re.test(path));
}

function formatInnerAnalysis(path: string, result: AnalyzedSubmission): string {
  if (result.isScratch) {
    return `=== ${path} (Scratch) ===\n${result.summary}`;
  }
  const parts: string[] = [`=== ${path} (${result.fileType}) ===`];
  if (result.codeAnalysis) {
    parts.push(result.codeAnalysis.summaryText);
  }
  const snippet =
    result.content.length > MAX_INNER_FILE_CHARS
      ? `${result.content.slice(0, MAX_INNER_FILE_CHARS)}\n...(truncado)`
      : result.content;
  parts.push(snippet);
  return parts.join('\n');
}

/**
 * Analiza el contenido interno de un archivo `.zip` genérico (por ejemplo un proyecto web
 * HTML/CSS/JS o un paquete de scripts Python/documentos), delegando cada archivo interno
 * en el analizador proporcionado (evitando recursión infinita en `.zip` anidados).
 */
export async function analyzeGenericZipFile(
  fileName: string,
  fileBytes: Uint8Array,
  analyzeInnerFile: (
    innerName: string,
    innerBytes: Uint8Array
  ) => AnalyzedSubmission | Promise<AnalyzedSubmission>,
  preUnzipped?: Record<string, Uint8Array>
): Promise<TextAnalysis> {
  try {
    const unzipped = preUnzipped || unzipSync(fileBytes);
    const validEntries = Object.entries(unzipped)
      .filter(([path, bytes]) => !isIgnoredZipEntry(path, bytes))
      .sort(([a], [b]) => a.localeCompare(b));

    if (validEntries.length === 0) {
      return {
        isScratch: false,
        fileName,
        fileType: 'zip',
        content: `[Archivo ZIP "${fileName}" vacío o sin archivos útiles].`,
        lineCount: 1,
        readability: 'unreadable',
        readabilityWarning: 'Archivo ZIP vacío o sin archivos analizables.',
      };
    }

    const fileNames = validEntries.map(([path]) => path);
    const header = `Archivo ZIP "${fileName}" con ${fileNames.length} archivo(s): ${fileNames.slice(0, 20).join(', ')}${fileNames.length > 20 ? '...' : ''}`;

    const sections: string[] = [header];
    let totalChars = header.length;
    let readableCount = 0;
    let partialCount = 0;
    let unreadableCount = 0;
    const unreadableFiles: string[] = [];

    const toInspect = validEntries.slice(0, MAX_ANALYZED_INNER_FILES);

    for (const [path, bytes] of toInspect) {
      // Evitar recursión infinita con ZIPs anidados
      if (path.toLowerCase().endsWith('.zip')) {
        partialCount++;
        sections.push(`=== ${path} (zip anidado no expandido) ===`);
        continue;
      }

      const analyzed = await analyzeInnerFile(path, bytes);
      const readability = analyzed.readability ?? 'full';

      if (readability === 'unreadable') {
        unreadableCount++;
        unreadableFiles.push(path);
        continue;
      }

      if (readability === 'partial') {
        partialCount++;
      } else {
        readableCount++;
      }

      const block = formatInnerAnalysis(path, analyzed);
      if (totalChars + block.length <= MAX_TOTAL_ZIP_CHARS) {
        sections.push(block);
        totalChars += block.length;
      } else {
        const remaining = MAX_TOTAL_ZIP_CHARS - totalChars;
        if (remaining > 120) {
          sections.push(`${block.slice(0, remaining)}\n...(ZIP truncado por tamaño)`);
          totalChars = MAX_TOTAL_ZIP_CHARS;
        }
        break;
      }
    }

    if (unreadableFiles.length > 0) {
      sections.push(
        `Archivos no legibles dentro del ZIP (${unreadableFiles.length}): ${unreadableFiles.slice(0, 10).join(', ')}${unreadableFiles.length > 10 ? '...' : ''}`
      );
    }

    if (validEntries.length > MAX_ANALYZED_INNER_FILES) {
      sections.push(
        `(${validEntries.length - MAX_ANALYZED_INNER_FILES} archivo(s) adicional(es) omitido(s) del detalle).`
      );
    }

    const content = sections.join('\n\n');

    if (readableCount === 0 && partialCount === 0) {
      return {
        isScratch: false,
        fileName,
        fileType: 'zip',
        content,
        lineCount: content.split('\n').length,
        readability: 'unreadable',
        readabilityWarning: `El archivo ZIP solo contiene archivos no legibles (${unreadableFiles.slice(0, 5).join(', ')}).`,
      };
    }

    const hasIncompleteParts =
      unreadableCount > 0 ||
      partialCount > 0 ||
      validEntries.length > MAX_ANALYZED_INNER_FILES;

    return {
      isScratch: false,
      fileName,
      fileType: 'zip',
      content,
      lineCount: content.split('\n').length,
      readability: hasIncompleteParts ? 'partial' : 'full',
      ...(hasIncompleteParts
        ? {
            readabilityWarning:
              unreadableCount > 0
                ? `ZIP analizado parcialmente (${readableCount + partialCount} archivo(s) legible(s), ${unreadableCount} no soportado(s)).`
                : 'ZIP analizado parcialmente (contiene archivos con soporte parcial o adicionales truncados).',
          }
        : {}),
    };
  } catch (err) {
    return {
      isScratch: false,
      fileName,
      fileType: 'zip',
      content: `Error al descomprimir archivo ZIP: ${err instanceof Error ? err.message : String(err)}`,
      lineCount: 0,
      readability: 'unreadable',
      readabilityWarning: 'No se pudo descomprimir el archivo ZIP.',
    };
  }
}
