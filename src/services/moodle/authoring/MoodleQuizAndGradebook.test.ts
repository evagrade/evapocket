import { describe, expect, it } from 'vitest';
import {
  extractImportedBankUrl,
  extractQuestionIdsFromBankHtml,
  parseQuizEditQuestionsHtml,
} from './MoodleQuizAndGradebook';
import { parseMoodleModEditForm } from './MoodleFormParser';

describe('parseQuizEditQuestionsHtml', () => {
  it('parses Moodle 4.x quiz edit page with multiple question slots', () => {
    const html = `
      <div class="mod-quiz-edit-content">
        <span class="mod_quiz_summarks">10,00</span>
        <ul class="slots">
          <li class="pagenumber activity yui3-dd-drop page" id="page-1">Página 1</li>
          <li class="activity multichoice qtype_multichoice slot" id="slot-1">
            <span class="slotnumber">1</span>
            <span class="questionname">¿Qué etiqueta define el encabezado principal?</span>
            <span class="instancemaxmark decimalplaces_2">5,00</span>
          </li>
          <li class="activity truefalse qtype_truefalse slot" id="slot-2">
            <span class="slotnumber">2</span>
            <span class="questionname">&lt;main&gt; representa el contenido principal</span>
            <span class="instancemaxmark decimalplaces_2">5,00</span>
          </li>
        </ul>
      </div>
    `;

    const res = parseQuizEditQuestionsHtml(html);
    expect(res.isEmpty).toBe(false);
    expect(res.questionCount).toBe(2);
    expect(res.totalMarks).toBe('10,00');
    expect(res.questions).toEqual([
      {
        slot: 1,
        name: '¿Qué etiqueta define el encabezado principal?',
        type: 'multichoice',
        mark: '5,00',
      },
      {
        slot: 2,
        name: '<main> representa el contenido principal',
        type: 'truefalse',
        mark: '5,00',
      },
    ]);
  });

  it('returns isEmpty=true when quiz has no questions', () => {
    const html = `
      <div class="mod-quiz-edit-content">
        <span class="mod_quiz_summarks">0,00</span>
        <div class="alert">Aún no se han agregado preguntas</div>
      </div>
    `;

    const res = parseQuizEditQuestionsHtml(html);
    expect(res.isEmpty).toBe(true);
    expect(res.questionCount).toBe(0);
    expect(res.totalMarks).toBe('0,00');
    expect(res.questions).toEqual([]);
  });

  it('falls back to instancename stripping accesshide in older Moodle markup', () => {
    const html = `
      <ul class="slots">
        <li class="activity shortanswer qtype_shortanswer slot" id="slot-1">
          <span class="instancename">Etiqueta de enlace<span class="accesshide"> Respuesta corta</span></span>
          <span class="instancemaxmark">2.00</span>
        </li>
      </ul>
    `;

    const res = parseQuizEditQuestionsHtml(html);
    expect(res.questionCount).toBe(1);
    expect(res.questions[0]).toEqual({
      slot: 1,
      name: 'Etiqueta de enlace',
      type: 'shortanswer',
      mark: '2.00',
    });
  });

  it('parseMoodleModEditForm prefers import.php form over unrelated form#mform1', () => {
    const html = `
      <form id="mform1" action="/search/index.php"><input name="q" value="" /></form>
      <form id="mform2" class="mform" action="https://moodle.test/question/bank/importquestions/import.php">
        <input type="hidden" name="sesskey" value="abc123" />
        <input type="hidden" name="newfile" value="987654" />
      </form>
    `;
    const parsed = parseMoodleModEditForm(html, 'https://moodle.test/question/bank/importquestions/import.php');
    expect(parsed.fields.sesskey).toBe('abc123');
    expect(parsed.fields.newfile).toBe('987654');
  });

  it('extractImportedBankUrl parses Moodle 4.x continue_button form with cat param', () => {
    const html = `
      <div class="continuebutton">
        <form method="get" action="https://aules.edu.gva.es/docent/question/edit.php">
          <input type="hidden" name="courseid" value="139033" />
          <input type="hidden" name="cat" value="54321,99887" />
          <button type="submit">Continuar</button>
        </form>
      </div>
    `;
    const url = extractImportedBankUrl(html, 'https://aules.edu.gva.es/docent', 139033);
    expect(url).toBe('https://aules.edu.gva.es/docent/question/edit.php?courseid=139033&cat=54321%2C99887');
  });

  it('extractQuestionIdsFromBankHtml extracts IDs from name=q, checkq and data-questionid', () => {
    const html = `
      <input type="checkbox" name="q101" id="checkq101" />
      <tr data-questionid="102"><input type="checkbox" id="checkq102" /></tr>
    `;
    expect(extractQuestionIdsFromBankHtml(html)).toEqual(['101', '102']);
  });
});
