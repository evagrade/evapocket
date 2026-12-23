import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { analyzeSpreadsheet } from './SheetAnalyzer';

function buildXlsxBytes(cells: Record<string, XLSX.CellObject>, ref: string): Uint8Array {
  const ws: XLSX.WorkSheet = { ...cells, '!ref': ref };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Presupuesto');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(buf);
}

describe('SheetAnalyzer', () => {
  it('detecta fórmulas y calcula métricas en archivos .xlsx', async () => {
    const bytes = buildXlsxBytes(
      {
        A1: { t: 's', v: 'Concepto' },
        B1: { t: 's', v: 'Importe' },
        A2: { t: 's', v: 'Ratón' },
        B2: { t: 'n', v: 15 },
        A3: { t: 's', v: 'Teclado' },
        B3: { t: 'n', v: 25 },
        A4: { t: 's', v: 'Total' },
        B4: { t: 'n', v: 40, f: 'SUM(B2:B3)' },
      },
      'A1:B4'
    );

    const result = await analyzeSpreadsheet(bytes);

    expect(result.success).toBe(true);
    expect(result.metrics?.totalSheets).toBe(1);
    expect(result.metrics?.totalFormulas).toBe(1);
    expect(result.metrics?.formulaTypes).toContain('SUM');
    expect(result.summaryText).toContain('=SUM(B2:B3)');
    expect(result.summaryText).not.toContain('ALERTA PEDAGÓGICA');
  });

  it('emite alerta pedagógica si solo hay constantes numéricas sin fórmulas', async () => {
    const bytes = buildXlsxBytes(
      {
        A1: { t: 'n', v: 10 },
        A2: { t: 'n', v: 20 },
        A3: { t: 'n', v: 30 },
      },
      'A1:A3'
    );

    const result = await analyzeSpreadsheet(bytes);

    expect(result.success).toBe(true);
    expect(result.metrics?.totalFormulas).toBe(0);
    expect(result.metrics?.totalNumericConstants).toBe(3);
    expect(result.summaryText).toContain('ALERTA PEDAGÓGICA');
  });

  it('devuelve error controlado con entrada vacía', async () => {
    const result = await analyzeSpreadsheet(new Uint8Array(0));
    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
  });
});
