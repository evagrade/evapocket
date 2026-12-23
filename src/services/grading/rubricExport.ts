import type { RubricAttachment } from '../../types/conversation';

export interface RubricExportLabels {
  heading: string;
  colCriterion: string;
  colDescription: string;
  colWeight: string;
  total: string;
  extraSuffix: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function calculateTotalWeight(rubric: RubricAttachment): number {
  return Math.round(
    rubric.criteria
      .filter((c) => !c.extra)
      .reduce((sum, c) => sum + (Number(c.weight) || 0), 0)
  );
}

/**
 * Formatea una rúbrica como tabla HTML semántica (Bootstrap 5 / Moodle)
 * lista para pegar en "Instrucciones de actividad" de una tarea de Moodle.
 */
export function formatRubricForMoodleHtml(
  rubric: RubricAttachment,
  labels: RubricExportLabels
): string {
  const totalWeight = calculateTotalWeight(rubric);
  const rows = rubric.criteria
    .map((c) => {
      const extraTag = c.extra
        ? ` <span class="badge bg-secondary">${escapeHtml(labels.extraSuffix.trim())}</span>`
        : '';
      const nameHtml = `<strong>${escapeHtml(c.name)}</strong>${extraTag}`;
      const descHtml = escapeHtml(c.description || '—');
      const weightHtml = `${Number(c.weight) || 0}%`;
      return `      <tr>
        <td>${nameHtml}</td>
        <td>${descHtml}</td>
        <td style="text-align:right;white-space:nowrap;"><strong>${weightHtml}</strong></td>
      </tr>`;
    })
    .join('\n');

  return `<div class="evapocket-rubric">
  <h4>${escapeHtml(labels.heading)}</h4>
  <table class="table table-bordered table-sm">
    <thead>
      <tr>
        <th>${escapeHtml(labels.colCriterion)}</th>
        <th>${escapeHtml(labels.colDescription)}</th>
        <th style="text-align:right;">${escapeHtml(labels.colWeight)}</th>
      </tr>
    </thead>
    <tbody>
${rows}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="2"><strong>${escapeHtml(labels.total)}</strong></td>
        <td style="text-align:right;"><strong>${totalWeight}%</strong></td>
      </tr>
    </tfoot>
  </table>
</div>`;
}

/**
 * Representación en texto plano (fallback cuando el destino no acepta HTML).
 */
export function formatRubricForMoodleText(
  rubric: RubricAttachment,
  labels: RubricExportLabels
): string {
  const totalWeight = calculateTotalWeight(rubric);
  const lines = [
    `${labels.heading}: ${rubric.taskTitle}`,
    ...rubric.criteria.map((c) => {
      const extra = c.extra ? labels.extraSuffix : '';
      const desc = c.description ? ` — ${c.description}` : '';
      return `- ${c.name}${extra} (${Number(c.weight) || 0}%)${desc}`;
    }),
    `${labels.total}: ${totalWeight}%`,
  ];
  return lines.join('\n');
}

/**
 * Copia la rúbrica al portapapeles priorizando formato enriquecido (`text/html` + `text/plain`)
 * para que se pegue directamente como tabla en el editor TinyMCE/Atto de Moodle.
 */
export async function copyRubricForMoodle(
  rubric: RubricAttachment,
  labels: RubricExportLabels
): Promise<'rich' | 'html' | 'fallback'> {
  const html = formatRubricForMoodleHtml(rubric, labels);
  const plainText = formatRubricForMoodleText(rubric, labels);

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plainText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return 'rich';
    } catch {
      // Fallback a writeText si el WebView/navegador restringe ClipboardItem
    }
  }

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    await navigator.clipboard.writeText(html);
    return 'html';
  }

  // Fallback clásico con textarea oculto
  const textarea = document.createElement('textarea');
  textarea.value = html;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
  return 'fallback';
}
