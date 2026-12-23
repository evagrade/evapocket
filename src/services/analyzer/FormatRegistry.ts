import {
  SubmissionAnalyzer,
  MAX_INLINE_IMAGE_BYTES,
  type AnalyzedSubmission,
} from './SubmissionAnalyzer';

export type FormatSupportLevel = 'full' | 'partial' | 'unsupported';

export type FormatAssessmentReasonCode =
  | 'supported'
  | 'pdf_text_only'
  | 'image_requires_vision'
  | 'image_too_large'
  | 'zip_names_only'
  | 'unknown_no_extension'
  | 'unsupported_format';

export interface FileAssessment {
  fileName: string;
  extension: string;
  handlerId: string | null;
  support: FormatSupportLevel;
  reasonCode: FormatAssessmentReasonCode;
  requiresVision?: boolean;
}

export interface FormatHandler {
  /** Identificador único del módulo/formato (ej: 'scratch', 'pdf', 'autocad-dxf'). */
  readonly id: string;
  /** Nombre legible del formato o familia. */
  readonly label: string;
  /** Nivel de soporte por defecto de este módulo ('full' o 'partial'). */
  readonly capability: 'full' | 'partial';
  /** Extensiones soportadas en minúsculas con o sin punto (ej: ['sb3'] o ['.sb3']). */
  readonly extensions: readonly string[];
  /** Patrones parciales de MIME type (en minúsculas). */
  readonly mimePatterns?: readonly string[];
  /** Indica si la evaluación completa depende de capacidad de visión del modelo. */
  readonly requiresVision?: boolean;
  /** Código de motivo por defecto cuando `capability === 'partial'`. */
  readonly partialReasonCode?: FormatAssessmentReasonCode;
  /** Evaluación opcional por metadatos (sin descargar bytes, 0 tokens). */
  assessMeta?(
    fileName: string,
    mimeType?: string,
    fileSize?: number
  ): {
    support: FormatSupportLevel;
    reasonCode: FormatAssessmentReasonCode;
    requiresVision?: boolean;
  };
  /** Detección opcional por firma binaria (magic bytes) cuando falta extensión. */
  matchesBytes?(fileBytes: Uint8Array, fileName: string, mimeType?: string): boolean;
  /** Analizador real del contenido descargado (puede ser síncrono o asíncrono para carga diferida). */
  analyze(
    fileName: string,
    fileBytes: Uint8Array,
    mimeType?: string
  ): AnalyzedSubmission | Promise<AnalyzedSubmission>;
}

export function normalizeExtension(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('.')) return trimmed.slice(1);
  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot === -1 || lastDot === trimmed.length - 1) return '';
  return trimmed.slice(lastDot + 1);
}

/**
 * Registro extensible de formatos soportados por EvaPocket.
 *
 * Única fuente de verdad (Single Source of Truth) tanto para:
 * - Evaluar viabilidad a 0 tokens / 0 bytes (`assessFile`, `assessExtension`)
 * - Ejecutar el analizador adecuado tras descargar un archivo (`analyzeFile`)
 *
 * Para soportar un formato nuevo en el futuro (ej. `.pptx`, `.ipynb`, `.dxf`, PDF con OCR),
 * basta con registrar un `FormatHandler` con `register(...)`.
 */
export class FormatRegistry {
  private readonly handlers: FormatHandler[] = [];

  constructor(initialHandlers: FormatHandler[] = []) {
    for (const handler of initialHandlers) {
      this.register(handler);
    }
  }

  /**
   * Registra (o reemplaza por id) un handler de formato.
   * Si `prepend` es true, tiene prioridad sobre los handlers existentes (útil para
   * módulos avanzados que mejoran un formato existente, como un PDF con OCR/visión).
   */
  register(handler: FormatHandler, options?: { prepend?: boolean }): void {
    const idx = this.handlers.findIndex((h) => h.id === handler.id);
    if (idx !== -1) {
      this.handlers[idx] = handler;
      return;
    }
    if (options?.prepend) {
      this.handlers.unshift(handler);
    } else {
      this.handlers.push(handler);
    }
  }

  unregister(handlerId: string): boolean {
    const idx = this.handlers.findIndex((h) => h.id === handlerId);
    if (idx === -1) return false;
    this.handlers.splice(idx, 1);
    return true;
  }

  getHandlers(): readonly FormatHandler[] {
    return this.handlers;
  }

  /**
   * Busca el handler que cubre un archivo según extensión o MIME type (sin descargar bytes).
   */
  findHandlerByMeta(fileName: string, mimeType?: string): FormatHandler | undefined {
    const ext = normalizeExtension(fileName);
    const mime = (mimeType || '').toLowerCase();

    if (ext) {
      const byExt = this.handlers.find((h) =>
        h.extensions.some((e) => normalizeExtension(`.${e}`) === ext)
      );
      if (byExt) return byExt;
    }

    if (mime) {
      const byMime = this.handlers.find((h) =>
        h.mimePatterns?.some((pattern) => mime.includes(pattern.toLowerCase()))
      );
      if (byMime) return byMime;
    }

    return undefined;
  }

  /**
   * Evalúa si un archivo es corregible usando únicamente sus metadatos (0 bytes, 0 tokens).
   */
  assessFile(fileName: string, mimeType?: string, fileSize?: number): FileAssessment {
    const ext = normalizeExtension(fileName);
    const handler = this.findHandlerByMeta(fileName, mimeType);

    if (handler) {
      if (handler.assessMeta) {
        const custom = handler.assessMeta(fileName, mimeType, fileSize);
        return {
          fileName,
          extension: ext,
          handlerId: handler.id,
          support: custom.support,
          reasonCode: custom.reasonCode,
          requiresVision: custom.requiresVision ?? handler.requiresVision,
        };
      }
      return {
        fileName,
        extension: ext,
        handlerId: handler.id,
        support: handler.capability,
        reasonCode:
          handler.capability === 'full'
            ? 'supported'
            : handler.partialReasonCode ?? 'unsupported_format',
        requiresVision: handler.requiresVision,
      };
    }

    // Archivo sin extensión ni MIME conocido: podría ser un documento sin extensión
    // detectable por magic bytes al descargar (ej. LibreOffice guardado sin ".odt").
    if (!ext && !mimeType) {
      return {
        fileName,
        extension: '',
        handlerId: null,
        support: 'partial',
        reasonCode: 'unknown_no_extension',
      };
    }

    return {
      fileName,
      extension: ext,
      handlerId: null,
      support: 'unsupported',
      reasonCode: 'unsupported_format',
    };
  }

  /**
   * Evalúa una extensión suelta (por ejemplo procedente de `filetypeslist` en Moodle, ej. ".dwg").
   */
  assessExtension(extOrPattern: string): FileAssessment {
    const cleaned = extOrPattern.trim().toLowerCase();
    // Comodines de Moodle (ej. "document", "image", "*")
    if (cleaned === '*' || cleaned === '.*') {
      return {
        fileName: cleaned,
        extension: '*',
        handlerId: null,
        support: 'full',
        reasonCode: 'supported',
      };
    }
    const fakeName = cleaned.startsWith('.') ? `file${cleaned}` : `file.${cleaned}`;
    return this.assessFile(fakeName);
  }

  /**
   * Analiza los bytes de un archivo usando el handler registrado adecuado.
   * Los handlers personalizados registrados tienen prioridad; si ninguno coincide por
   * metadatos o magic bytes, delega en `SubmissionAnalyzer.analyzeFile`.
   */
  async analyzeFile(
    fileName: string,
    fileBytes: Uint8Array,
    mimeType?: string
  ): Promise<AnalyzedSubmission> {
    const byMeta = this.findHandlerByMeta(fileName, mimeType);
    if (byMeta) {
      return await byMeta.analyze(fileName, fileBytes, mimeType);
    }

    const byBytes = this.handlers.find((h) => h.matchesBytes?.(fileBytes, fileName, mimeType));
    if (byBytes) {
      return await byBytes.analyze(fileName, fileBytes, mimeType);
    }

    return await SubmissionAnalyzer.analyzeFile(fileName, fileBytes, mimeType);
  }
}

const BUILTIN_FORMAT_HANDLERS: FormatHandler[] = [
  {
    id: 'scratch',
    label: 'Scratch (.sb3)',
    capability: 'full',
    extensions: ['sb3'],
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
  {
    id: 'spreadsheet',
    label: 'Hojas de cálculo (.ods, .xlsx, .xls, .csv)',
    capability: 'full',
    extensions: ['ods', 'xlsx', 'xls', 'csv'],
    mimePatterns: ['spreadsheet', 'ms-excel', 'text/csv'],
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
  {
    id: 'odt',
    label: 'LibreOffice Writer (.odt)',
    capability: 'full',
    extensions: ['odt'],
    mimePatterns: ['opendocument.text'],
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
  {
    id: 'docx',
    label: 'Microsoft Word (.docx)',
    capability: 'full',
    extensions: ['docx'],
    mimePatterns: ['wordprocessingml'],
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
  {
    id: 'presentation',
    label: 'Presentaciones (.pptx, .odp)',
    capability: 'full',
    extensions: ['pptx', 'odp'],
    mimePatterns: ['presentationml', 'opendocument.presentation'],
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
  {
    id: 'code',
    label: 'Código fuente (.py, .js, .ts, .html, .css, .sh)',
    capability: 'full',
    extensions: ['py', 'js', 'jsx', 'ts', 'tsx', 'html', 'htm', 'css', 'sh', 'bash'],
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
  {
    id: 'plain-text',
    label: 'Texto plano y código genérico',
    capability: 'full',
    extensions: [
      'txt',
      'md',
      'markdown',
      'json',
      'xml',
      'yaml',
      'yml',
      'sql',
      'java',
      'c',
      'cpp',
      'cc',
      'h',
      'hpp',
      'cs',
      'php',
      'rb',
      'go',
      'rs',
      'kt',
      'swift',
      'r',
      'ino',
      'tex',
      'log',
      'ini',
      'cfg',
      'svg',
    ],
    mimePatterns: ['text/plain', 'text/markdown', 'application/json', 'application/xml', 'text/xml'],
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
  {
    id: 'pdf',
    label: 'Documentos PDF (solo texto)',
    capability: 'partial',
    extensions: ['pdf'],
    mimePatterns: ['application/pdf'],
    partialReasonCode: 'pdf_text_only',
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
  {
    id: 'image',
    label: 'Imágenes (.png, .jpg, .webp, .gif)',
    capability: 'partial',
    extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
    mimePatterns: ['image/'],
    requiresVision: true,
    partialReasonCode: 'image_requires_vision',
    assessMeta: (_fileName, _mimeType, fileSize) => {
      if (typeof fileSize === 'number' && fileSize > MAX_INLINE_IMAGE_BYTES) {
        return {
          support: 'unsupported',
          reasonCode: 'image_too_large',
          requiresVision: true,
        };
      }
      return {
        support: 'partial',
        reasonCode: 'image_requires_vision',
        requiresVision: true,
      };
    },
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
  {
    id: 'zip',
    label: 'Archivo ZIP genérico',
    capability: 'partial',
    extensions: ['zip'],
    mimePatterns: ['application/zip', 'x-zip-compressed'],
    partialReasonCode: 'zip_names_only',
    analyze: (fileName, bytes, mimeType) =>
      SubmissionAnalyzer.analyzeFile(fileName, bytes, mimeType),
  },
];

export function createDefaultFormatRegistry(): FormatRegistry {
  return new FormatRegistry(BUILTIN_FORMAT_HANDLERS);
}

/** Instancia global por defecto compartida por el analizador y el comprobador de viabilidad. */
export const defaultFormatRegistry = createDefaultFormatRegistry();
