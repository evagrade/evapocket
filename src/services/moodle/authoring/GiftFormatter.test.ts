import { describe, it, expect } from 'vitest';
import {
  ensureGiftWithCategory,
  escapeGiftText,
  formatQuestionsToGift,
} from './GiftFormatter';

describe('GiftFormatter', () => {
  it('escapa caracteres especiales de GIFT correctamente', () => {
    expect(escapeGiftText('¿Qué hace {a: 1} ~ = #?')).toBe(
      '¿Qué hace \\{a\\: 1\\} \\~ \\= \\#?'
    );
  });

  it('genera GIFT válido con categoría para opción múltiple, V/F y respuesta corta', () => {
    const gift = formatQuestionsToGift(
      [
        {
          type: 'multichoice',
          title: 'Etiqueta HTML',
          stem: '¿Qué etiqueta define el encabezado principal?',
          options: [
            { text: '<h1>', correct: true, feedback: 'Correcto' },
            { text: '<p>', correct: false },
          ],
        },
        {
          type: 'truefalse',
          stem: 'HTML5 soporta la etiqueta <nav>.',
          correctBoolean: true,
        },
        {
          type: 'shortanswer',
          stem: 'Siglas de Cascading Style Sheets:',
          acceptedAnswers: ['CSS', 'css'],
        },
      ],
      'Quiz HTML5'
    );

    expect(gift).toContain('$CATEGORY: $course$/top/EvaPocket/Quiz HTML5');
    expect(gift).toContain('::Etiqueta HTML::');
    expect(gift).toContain('=<h1> #Correcto');
    expect(gift).toContain('~<p>');
    expect(gift).toContain('{TRUE}');
    expect(gift).toContain('{=CSS =css}');
  });

  it('añade categoría a GIFT en texto plano y rechaza texto sin preguntas', () => {
    const withCat = ensureGiftWithCategory('::P1:: ¿2+2=4? {TRUE}', 'Mate');
    expect(withCat).toContain('$CATEGORY: $course$/top/EvaPocket/Mate');
    expect(() => ensureGiftWithCategory('Texto sin llaves')).toThrow(/no contiene ninguna pregunta/i);
  });
});
