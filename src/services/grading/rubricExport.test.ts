import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  formatRubricForMoodleHtml,
  formatRubricForMoodleText,
  copyRubricForMoodle,
  type RubricExportLabels,
} from './rubricExport';
import type { RubricAttachment } from '../../types/conversation';

const LABELS: RubricExportLabels = {
  heading: 'Rúbrica de evaluación',
  colCriterion: 'Criterio',
  colDescription: 'Descripción',
  colWeight: 'Peso',
  total: 'Total',
  extraSuffix: ' (Extra)',
};

const SAMPLE_RUBRIC: RubricAttachment = {
  courseId: 385144,
  assignmentId: 42,
  taskTitle: 'Práctica HTML & CSS',
  status: 'draft',
  criteria: [
    {
      name: 'Semántica <header> & <main>',
      description: 'Usa etiquetas semánticas "limpias" sin <div> innecesarios.',
      weight: 60,
    },
    {
      name: 'Estilos CSS',
      description: 'Diseño responsive y legible.',
      weight: 40,
    },
    {
      name: 'Modo oscuro',
      description: 'Soporte opcional con variables CSS.',
      weight: 10,
      extra: true,
    },
  ],
};

describe('rubricExport', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('genera tabla HTML semántica escapando caracteres especiales y excluyendo extras del total', () => {
    const html = formatRubricForMoodleHtml(SAMPLE_RUBRIC, LABELS);

    expect(html).toContain('<table class="table table-bordered table-sm">');
    expect(html).toContain('<h4>Rúbrica de evaluación</h4>');
    expect(html).toContain('Semántica &lt;header&gt; &amp; &lt;main&gt;');
    expect(html).toContain('&quot;limpias&quot; sin &lt;div&gt; innecesarios.');
    expect(html).toContain('<span class="badge bg-secondary">(Extra)</span>');
    expect(html).toContain('<strong>100%</strong>');
    expect(html).not.toContain('<script');
  });

  it('genera texto plano limpio con criterios y total', () => {
    const text = formatRubricForMoodleText(SAMPLE_RUBRIC, LABELS);

    expect(text).toContain('Rúbrica de evaluación: Práctica HTML & CSS');
    expect(text).toContain('- Semántica <header> & <main> (60%) — Usa etiquetas semánticas "limpias" sin <div> innecesarios.');
    expect(text).toContain('- Modo oscuro (Extra) (10%) — Soporte opcional con variables CSS.');
    expect(text).toContain('Total: 100%');
  });

  it('usa navigator.clipboard.writeText cuando ClipboardItem no está disponible', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const mode = await copyRubricForMoodle(SAMPLE_RUBRIC, LABELS);

    expect(mode).toBe('html');
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('<table class="table table-bordered table-sm">');
  });
});
