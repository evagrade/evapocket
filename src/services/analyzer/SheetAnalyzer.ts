import type * as XLSX from 'xlsx';

export interface SheetFormulaInfo {
  cell: string;
  formula: string;
  calculatedValue: string | number | boolean | null;
}

export interface AnalyzedSheet {
  name: string;
  range: string;
  totalCells: number;
  formulasCount: number;
  formulas: SheetFormulaInfo[];
  csv: string;
}

export interface SpreadsheetMetrics {
  totalSheets: number;
  totalCells: number;
  totalFormulas: number;
  totalNumericConstants: number;
  totalTextCells: number;
  formulaTypes: string[];
}

export interface SpreadsheetAnalysis {
  success: boolean;
  error?: string;
  metrics?: SpreadsheetMetrics;
  sheets?: AnalyzedSheet[];
  summaryText: string;
}

/**
 * Analiza un buffer de hoja de cálculo (.xlsx, .ods, .csv).
 * Inspecciona fórmulas nativas (=SUM, =IF, etc.), detecta si los cálculos se hicieron
 * con funciones o constantes fijas a mano y genera un resumen Markdown para el LLM.
 */
export async function analyzeSpreadsheet(
  bytes: Uint8Array | ArrayBuffer
): Promise<SpreadsheetAnalysis> {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!input || input.byteLength === 0) {
    return {
      success: false,
      error: 'Entrada vacía para hoja de cálculo.',
      summaryText: '[Error: Archivo de hoja de cálculo vacío]',
    };
  }

  const XLSX = await import('xlsx');

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(input, { type: 'array', cellFormula: true, cellHTML: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      error: `Error al leer libro de cálculo: ${msg}`,
      summaryText: `[Error al procesar hoja de cálculo: ${msg}]`,
    };
  }

  const sheetNames = workbook.SheetNames || [];
  if (sheetNames.length === 0) {
    return {
      success: true,
      metrics: {
        totalSheets: 0,
        totalCells: 0,
        totalFormulas: 0,
        totalNumericConstants: 0,
        totalTextCells: 0,
        formulaTypes: [],
      },
      sheets: [],
      summaryText: '[Hoja de cálculo vacía: No contiene hojas]',
    };
  }

  let totalFormulas = 0;
  let totalNumericConstants = 0;
  let totalTextCells = 0;
  const globalFormulaTypes = new Set<string>();

  const analyzedSheets: AnalyzedSheet[] = sheetNames.map((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || !sheet['!ref']) {
      return {
        name: sheetName,
        range: 'Vacía',
        totalCells: 0,
        formulasCount: 0,
        formulas: [],
        csv: '',
      };
    }

    const range = XLSX.utils.decode_range(sheet['!ref']);
    const formulas: SheetFormulaInfo[] = [];
    let sheetCellCount = 0;

    for (let R = range.s.r; R <= range.e.r; ++R) {
      for (let C = range.s.c; C <= range.e.c; ++C) {
        const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
        const cell = sheet[cellAddress] as XLSX.CellObject | undefined;
        if (!cell) continue;

        sheetCellCount++;

        if (cell.f) {
          totalFormulas++;
          const formulaStr = String(cell.f).trim();
          const val = cell.v;
          formulas.push({
            cell: cellAddress,
            formula: `=${formulaStr}`,
            calculatedValue:
              typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
                ? val
                : null,
          });

          const match = formulaStr.match(/^([A-Za-z_ÁÉÍÓÚÑ]+)\s*\(/);
          if (match?.[1]) {
            globalFormulaTypes.add(match[1].toUpperCase());
          }
        } else if (typeof cell.v === 'number') {
          totalNumericConstants++;
        } else if (typeof cell.v === 'string') {
          totalTextCells++;
        }
      }
    }

    const csvContent = XLSX.utils.sheet_to_csv(sheet) || '';

    return {
      name: sheetName,
      range: sheet['!ref'],
      totalCells: sheetCellCount,
      formulasCount: formulas.length,
      formulas,
      csv: csvContent.trim(),
    };
  });

  const totalCells = totalFormulas + totalNumericConstants + totalTextCells;
  const metrics: SpreadsheetMetrics = {
    totalSheets: sheetNames.length,
    totalCells,
    totalFormulas,
    totalNumericConstants,
    totalTextCells,
    formulaTypes: Array.from(globalFormulaTypes),
  };

  const analysis: SpreadsheetAnalysis = {
    success: true,
    metrics,
    sheets: analyzedSheets,
    summaryText: '',
  };

  analysis.summaryText = generateSpreadsheetMarkdownSummary(analysis);
  return analysis;
}

export function generateSpreadsheetMarkdownSummary(analysis: SpreadsheetAnalysis): string {
  if (!analysis.success || !analysis.metrics || !analysis.sheets) {
    return analysis.summaryText || '[No se pudo generar el resumen de hoja de cálculo]';
  }

  const { metrics, sheets } = analysis;
  const lines = [
    `### Análisis de Hoja de Cálculo`,
    `- Hojas (${metrics.totalSheets}): ${sheets.map((s) => s.name).join(', ')}`,
    `- Celdas con fórmulas: ${metrics.totalFormulas}`,
    `- Constantes numéricas fijas: ${metrics.totalNumericConstants}`,
    `- Funciones detectadas: ${metrics.formulaTypes.length > 0 ? metrics.formulaTypes.join(', ') : 'Ninguna (valores manuales)'}`,
  ];

  if (metrics.totalFormulas === 0 && metrics.totalNumericConstants > 0) {
    lines.push(
      `- ALERTA PEDAGÓGICA: No se detectó ninguna fórmula en el archivo. El alumno ha introducido todos los números manualmente sin usar funciones de cálculo.`
    );
  }

  for (const sheet of sheets) {
    lines.push(`\n#### Hoja: ${sheet.name} (Rango: ${sheet.range})`);
    if (sheet.formulas.length > 0) {
      lines.push(`Fórmulas aplicadas (${sheet.formulas.length}):`);
      for (const f of sheet.formulas.slice(0, 25)) {
        lines.push(`- ${f.cell}: \`${f.formula}\` -> ${f.calculatedValue}`);
      }
      if (sheet.formulas.length > 25) {
        lines.push(`- (y ${sheet.formulas.length - 25} fórmulas adicionales)`);
      }
    } else {
      lines.push(`Sin fórmulas calculadas en esta hoja.`);
    }

    if (sheet.csv) {
      lines.push(`\nTabla de valores:\n\`\`\`csv\n${sheet.csv.slice(0, 4000)}\n\`\`\``);
    }
  }

  return lines.join('\n');
}
