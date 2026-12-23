export type GiftQuestionType = 'multichoice' | 'truefalse' | 'shortanswer';

export interface GiftQuestion {
  type: GiftQuestionType;
  title?: string;
  stem: string;
  /** Para multichoice: opciones (una o más correctas). */
  options?: Array<{ text: string; correct: boolean; feedback?: string }>;
  /** Para truefalse: respuesta correcta booleana. */
  correctBoolean?: boolean;
  /** Para shortanswer: respuestas aceptadas. */
  acceptedAnswers?: string[];
  feedback?: string;
}

/** Escapa los caracteres reservados de la sintaxis GIFT de Moodle. */
export function escapeGiftText(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/([~=#{}:])/g, '\\$1')
    .replace(/\r?\n/g, '\\n')
    .trim();
}

function sanitizeCategorySegment(name: string): string {
  return name.replace(/[/\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'EvaPocket';
}

/**
 * Convierte un array estructurado de preguntas en un bloque GIFT válido para Moodle.
 * Si se indica `categoryName`, añade `$CATEGORY: $course$/top/EvaPocket/<categoryName>`
 * para aislar el banco de preguntas de este cuestionario.
 */
export function formatQuestionsToGift(
  questions: GiftQuestion[],
  categoryName?: string
): string {
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('Se necesita al menos una pregunta para generar el formato GIFT.');
  }

  const blocks: string[] = [];

  if (categoryName?.trim()) {
    blocks.push(`$CATEGORY: $course$/top/EvaPocket/${sanitizeCategorySegment(categoryName)}`);
  }

  questions.forEach((q, idx) => {
    const stem = escapeGiftText(q.stem);
    if (!stem) {
      throw new Error(`La pregunta ${idx + 1} no tiene enunciado.`);
    }
    const header = q.title?.trim() ? `::${escapeGiftText(q.title)}:: ` : `::P${idx + 1}:: `;

    if (q.type === 'truefalse') {
      const answer = q.correctBoolean ? 'TRUE' : 'FALSE';
      const fb = q.feedback?.trim() ? ` #${escapeGiftText(q.feedback)}` : '';
      blocks.push(`${header}${stem} {${answer}${fb}}`);
      return;
    }

    if (q.type === 'shortanswer') {
      const answers = (q.acceptedAnswers || []).map((a) => a.trim()).filter(Boolean);
      if (answers.length === 0) {
        throw new Error(`La pregunta de respuesta corta ${idx + 1} no tiene respuestas válidas.`);
      }
      const body = answers.map((a) => `=${escapeGiftText(a)}`).join(' ');
      blocks.push(`${header}${stem} {${body}}`);
      return;
    }

    // multichoice
    const opts = (q.options || []).filter((o) => o.text?.trim());
    const correctCount = opts.filter((o) => o.correct).length;
    if (opts.length < 2 || correctCount === 0) {
      throw new Error(
        `La pregunta de opción múltiple ${idx + 1} requiere al menos 2 opciones y 1 correcta.`
      );
    }

    const lines = opts.map((o) => {
      const prefix = o.correct ? '=' : '~';
      const fb = o.feedback?.trim() ? ` #${escapeGiftText(o.feedback)}` : '';
      return `  ${prefix}${escapeGiftText(o.text)}${fb}`;
    });
    blocks.push(`${header}${stem} {\n${lines.join('\n')}\n}`);
  });

  return blocks.join('\n\n') + '\n';
}

/**
 * Normaliza un bloque GIFT ya redactado en texto plano (o le añade cabecera `$CATEGORY`
 * si no trae una) y comprueba que contiene al menos una pregunta con llaves `{...}`.
 */
export function ensureGiftWithCategory(rawGift: string, categoryName?: string): string {
  const trimmed = rawGift.trim();
  if (!trimmed || !/\{[\s\S]+?\}/.test(trimmed)) {
    throw new Error('El texto GIFT no contiene ninguna pregunta válida con respuestas entre llaves {...}.');
  }
  if (/^\$CATEGORY:/m.test(trimmed) || !categoryName?.trim()) {
    return `${trimmed}\n`;
  }
  return `$CATEGORY: $course$/top/EvaPocket/${sanitizeCategorySegment(categoryName)}\n\n${trimmed}\n`;
}
