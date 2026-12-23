import type { MoodleAssignment, MoodleSubmission } from '../../types/moodle';
import { tr } from '../../i18n';
import {
  defaultFormatRegistry,
  FormatRegistry,
  type FormatSupportLevel,
} from './FormatRegistry';
import { modelSupportsVision } from '../../utils/modelCapabilities';

export type TaskFeasibilityLevel = 'supported' | 'partial' | 'unsupported';

export type FeasibilityIssueCode =
  | 'no_submissions'
  | 'unsupported_configured_formats'
  | 'partial_configured_formats'
  | 'unsupported_submitted_files'
  | 'partial_submitted_files'
  | 'pdf_annotations_not_supported'
  | 'vision_required';

export interface FeasibilityIssue {
  code: FeasibilityIssueCode;
  severity: 'warning' | 'error';
  message: string;
  formats?: string[];
}

export interface TaskFeasibilityStats {
  totalSubmitted: number;
  supportedCount: number;
  partialCount: number;
  unsupportedCount: number;
  unsupportedFormats: string[];
  partialFormats: string[];
}

export interface TaskFeasibilityReport {
  level: TaskFeasibilityLevel;
  issues: FeasibilityIssue[];
  stats: TaskFeasibilityStats;
  /** Mensaje resumido listo para mostrar en UI (banners / GradeApprovalCard) o undefined si es 100% compatible. */
  warningMessage?: string;
}

const PDF_ANNOTATION_HINT_RE =
  /\b(anota(?:r|ci[oó]n|ciones)?|subraya(?:r|do)?|marca(?:r|s)?|dibuja(?:r)?|edita(?:r)?|rellena(?:r)?|annotate|markup|highlight)\b[\s\S]{0,40}\bpdf\b|\bpdf\b[\s\S]{0,40}\b(anota(?:r|ci[oó]n|ciones)?|subraya(?:r|do)?|marca(?:r|s)?|editable|rellenable|annotate|markup)\b/i;

/** Grupos de tipos de archivo propios de Moodle (`filetypeslist`). */
const MOODLE_FILETYPE_GROUPS: Record<string, FormatSupportLevel> = {
  video: 'unsupported',
  audio: 'unsupported',
  presentation: 'full',
  archive: 'partial',
  image: 'partial',
  web_image: 'partial',
  document: 'partial',
  spreadsheet: 'full',
  web_file: 'full',
  sourcecode: 'full',
};

function stripHtmlSimple(html?: string): string {
  return (html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function getConfigValue(
  assignment: MoodleAssignment | undefined,
  subtype: string,
  plugin: string,
  name: string
): string | undefined {
  const cfg = assignment?.configs?.find(
    (c) => c.subtype === subtype && c.plugin === plugin && c.name === name
  );
  return cfg?.value;
}

function parseFileTypesList(raw?: string): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(/[\s,;]+/)
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
}

function hasSubmissionOnlineText(sub: MoodleSubmission): boolean {
  if (!sub.plugins) return false;
  for (const plugin of sub.plugins) {
    if (plugin.type === 'onlinetext' && plugin.editorfields) {
      for (const field of plugin.editorfields) {
        if (stripHtmlSimple(field.text).length > 0) {
          return true;
        }
      }
    }
  }
  return false;
}

function extractSubmissionFiles(
  sub: MoodleSubmission
): Array<{ filename: string; mimetype?: string; filesize?: number }> {
  const files: Array<{ filename: string; mimetype?: string; filesize?: number }> = [];
  if (!sub.plugins) return files;
  for (const plugin of sub.plugins) {
    if (plugin.type === 'file' && plugin.fileareas) {
      for (const area of plugin.fileareas) {
        if (area.files) {
          for (const f of area.files) {
            files.push({
              filename: f.filename,
              mimetype: f.mimetype,
              filesize: f.filesize,
            });
          }
        }
      }
    }
  }
  return files;
}

function formatExtLabel(ext: string): string {
  if (!ext) return '(sin extensión)';
  if (ext.startsWith('.') || MOODLE_FILETYPE_GROUPS[ext]) return ext;
  return `.${ext}`;
}

export interface AssessTaskFeasibilityOptions {
  registry?: FormatRegistry;
  modelName?: string;
}

/**
 * Evalúa a 0 tokens y 0 bytes descargados si EvaPocket puede corregir correctamente una tarea
 * consultando exclusivamente:
 * 1. Los metadatos/configuración de Moodle (`assignment.configs`, `nosubmissions`, `intro`).
 * 2. Los nombres/MIME/tamaños de los archivos realmente entregados (`submissions`).
 * 3. El `FormatRegistry` activo (única fuente de verdad extensible) y la capacidad de visión del modelo.
 */
export function assessTaskFeasibility(
  assignment: MoodleAssignment | undefined,
  submissions: MoodleSubmission[] = [],
  registryOrOptions: FormatRegistry | AssessTaskFeasibilityOptions = defaultFormatRegistry
): TaskFeasibilityReport {
  const registry =
    registryOrOptions instanceof FormatRegistry
      ? registryOrOptions
      : registryOrOptions.registry ?? defaultFormatRegistry;
  const modelName =
    registryOrOptions instanceof FormatRegistry ? undefined : registryOrOptions.modelName;
  const issues: FeasibilityIssue[] = [];
  let level: TaskFeasibilityLevel = 'supported';
  const elevate = (next: TaskFeasibilityLevel) => {
    if (next === 'unsupported') level = 'unsupported';
    else if (next === 'partial' && level === 'supported') level = 'partial';
  };

  // 1. Tarea sin entregas digitales
  if (assignment?.nosubmissions === 1) {
    elevate('unsupported');
    issues.push({
      code: 'no_submissions',
      severity: 'error',
      message: tr('grading.feasibilityNoSubmissions'),
    });
  }

  // 2. Tipos de archivo configurados en Moodle (assignsubmission_file -> filetypeslist)
  const filePluginEnabled =
    getConfigValue(assignment, 'assignsubmission', 'file', 'enabled') !== '0';
  const rawFileTypes = filePluginEnabled
    ? getConfigValue(assignment, 'assignsubmission', 'file', 'filetypeslist')
    : undefined;
  const configuredTokens = parseFileTypesList(rawFileTypes);

  if (configuredTokens.length > 0) {
    const unsupportedCfg = new Set<string>();
    const partialCfg = new Set<string>();
    let supportedCfgCount = 0;

    for (const token of configuredTokens) {
      const groupSupport = MOODLE_FILETYPE_GROUPS[token];
      if (groupSupport) {
        if (groupSupport === 'unsupported') unsupportedCfg.add(token);
        else if (groupSupport === 'partial') partialCfg.add(token);
        else supportedCfgCount++;
        continue;
      }

      const assessment = registry.assessExtension(token);
      if (assessment.support === 'unsupported') {
        unsupportedCfg.add(formatExtLabel(assessment.extension || token));
      } else if (assessment.support === 'partial') {
        partialCfg.add(formatExtLabel(assessment.extension || token));
      } else {
        supportedCfgCount++;
      }
    }

    if (unsupportedCfg.size > 0) {
      const formats = Array.from(unsupportedCfg);
      const allUnsupported = supportedCfgCount === 0 && partialCfg.size === 0;
      elevate(allUnsupported ? 'unsupported' : 'partial');
      issues.push({
        code: 'unsupported_configured_formats',
        severity: allUnsupported ? 'error' : 'warning',
        formats,
        message: tr('grading.feasibilityUnsupportedConfig', {
          formats: formats.join(', '),
        }),
      });
    }

    if (partialCfg.size > 0) {
      const formats = Array.from(partialCfg);
      elevate('partial');
      issues.push({
        code: 'partial_configured_formats',
        severity: 'warning',
        formats,
        message: tr('grading.feasibilityPartialConfig', {
          formats: formats.join(', '),
        }),
      });
    }
  }

  // 3. Anotaciones gráficas sobre PDF (Moodle assignfeedback_editpdf + pista en enunciado)
  const introText = stripHtmlSimple(assignment?.intro);
  if (introText && PDF_ANNOTATION_HINT_RE.test(introText)) {
    elevate('partial');
    issues.push({
      code: 'pdf_annotations_not_supported',
      severity: 'warning',
      message: tr('grading.feasibilityPdfAnnotations'),
    });
  }

  // 4. Inspección de entregas reales (sin descargar bytes)
  const submitted = submissions.filter((s) => s.status === 'submitted');
  let supportedCount = 0;
  let partialCount = 0;
  let unsupportedCount = 0;
  const unsupportedFormatsSet = new Set<string>();
  const partialFormatsSet = new Set<string>();
  let requiresVisionAny = false;

  for (const sub of submitted) {
    const files = extractSubmissionFiles(sub);
    const hasOnlineText = hasSubmissionOnlineText(sub);

    if (files.length === 0) {
      // Solo texto en línea (o entrega vacía que BatchGrader ya resuelve a 0 tokens)
      supportedCount++;
      continue;
    }

    let subHasSupported = hasOnlineText;
    let subHasPartial = false;
    let subHasUnsupported = false;

    for (const file of files) {
      const assessment = registry.assessFile(file.filename, file.mimetype, file.filesize);
      if (assessment.requiresVision) requiresVisionAny = true;

      if (assessment.support === 'full') {
        subHasSupported = true;
      } else if (assessment.support === 'partial') {
        subHasPartial = true;
        partialFormatsSet.add(formatExtLabel(assessment.extension));
      } else {
        subHasUnsupported = true;
        unsupportedFormatsSet.add(formatExtLabel(assessment.extension));
      }
    }

    if (subHasUnsupported && !subHasSupported && !subHasPartial) {
      unsupportedCount++;
    } else if (subHasUnsupported || subHasPartial) {
      partialCount++;
    } else {
      supportedCount++;
    }
  }

  const unsupportedFormats = Array.from(unsupportedFormatsSet);
  const partialFormats = Array.from(partialFormatsSet);

  if (submitted.length > 0 && unsupportedCount > 0) {
    const allUnsupported = unsupportedCount === submitted.length;
    elevate(allUnsupported ? 'unsupported' : 'partial');
    issues.push({
      code: 'unsupported_submitted_files',
      severity: allUnsupported ? 'error' : 'warning',
      formats: unsupportedFormats,
      message: tr('grading.feasibilityUnsupportedSubmitted', {
        count: unsupportedCount,
        total: submitted.length,
        formats: unsupportedFormats.join(', '),
      }),
    });
  }

  if (submitted.length > 0 && partialCount > 0 && partialFormats.length > 0) {
    elevate('partial');
    issues.push({
      code: 'partial_submitted_files',
      severity: 'warning',
      formats: partialFormats,
      message: tr('grading.feasibilityPartialSubmitted', {
        count: partialCount,
        total: submitted.length,
        formats: partialFormats.join(', '),
      }),
    });
  }

  if (requiresVisionAny && !issues.some((i) => i.code === 'vision_required')) {
    const visionSupport = modelSupportsVision(modelName);
    if (visionSupport === false) {
      elevate('partial');
      issues.push({
        code: 'vision_required',
        severity: 'error',
        message: tr('grading.feasibilityModelNoVision', { model: modelName || '' }),
      });
    } else if (visionSupport === 'unknown') {
      issues.push({
        code: 'vision_required',
        severity: 'warning',
        message: tr('grading.feasibilityVisionRequired'),
      });
    }
  }

  const warningMessage =
    issues.length > 0 ? issues.map((i) => i.message).join(' ') : undefined;

  return {
    level,
    issues,
    stats: {
      totalSubmitted: submitted.length,
      supportedCount,
      partialCount,
      unsupportedCount,
      unsupportedFormats,
      partialFormats,
    },
    ...(warningMessage ? { warningMessage } : {}),
  };
}
