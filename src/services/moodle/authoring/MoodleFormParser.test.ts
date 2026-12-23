import { describe, it, expect } from 'vitest';
import {
  applyAssignmentFields,
  applyForumFields,
  applyLabelFields,
  applyPageFields,
  applySectionFields,
  applyUrlFields,
  extractLoginToken,
  extractMoodleFormErrors,
  extractSesskey,
  parseMoodleModEditForm,
} from './MoodleFormParser';
import type { PendingContentPublish } from '../../../types/conversation';

const SAMPLE_MODEDIT_ASSIGN_HTML = `
<html><body>
<form id="mform1" action="https://moodle.test/course/modedit.php" method="post">
  <input type="hidden" name="course" value="10" />
  <input type="hidden" name="section" value="2" />
  <input type="hidden" name="sesskey" value="abc123XYZ" />
  <input type="hidden" name="modulename" value="assign" />
  <input type="hidden" name="add" value="assign" />
  <input type="text" name="name" value="" />
  <textarea name="introeditor[text]"></textarea>
  <input type="checkbox" name="assignsubmission_file_enabled" value="1" checked />
  <input type="checkbox" name="assignsubmission_onlinetext_enabled" value="1" />
  <select name="visible">
    <option value="1" selected>Mostrar</option>
    <option value="0">Ocultar</option>
  </select>
  <input type="submit" name="submitbutton2" value="Save" />
</form>
</body></html>
`;

describe('MoodleFormParser', () => {
  it('extrae logintoken y sesskey del HTML de Moodle', () => {
    expect(
      extractLoginToken('<input type="hidden" name="logintoken" value="tok_987">')
    ).toBe('tok_987');
    expect(extractSesskey('M.cfg = {"sesskey":"sk_555","wwwroot":"https://moodle.test"};')).toBe(
      'sk_555'
    );
  });

  it('parsea dinámicamente mform1 y aplica campos de tarea y página', () => {
    const parsed = parseMoodleModEditForm(
      SAMPLE_MODEDIT_ASSIGN_HTML,
      'https://moodle.test/course/modedit.php'
    );
    expect(parsed.fields.sesskey).toBe('abc123XYZ');
    expect(parsed.fields.course).toBe('10');
    expect(parsed.fields.assignsubmission_file_enabled).toBe('1');
    expect(parsed.fields.assignsubmission_onlinetext_enabled).toBeUndefined();

    const assignDraft: PendingContentPublish = {
      id: 'd1',
      kind: 'assignment',
      courseId: 10,
      section: 2,
      title: 'Práctica 1',
      introHtml: '<p>Entrega el código</p>',
      dueDateIso: '2026-12-28T23:55',
      maxGrade: 10,
      submissionTypes: { file: true, onlineText: true },
      visible: false,
      status: 'pending',
    };

    const assignFields = applyAssignmentFields(parsed.fields, assignDraft);
    expect(assignFields.name).toBe('Práctica 1');
    expect(assignFields.visible).toBe('0');
    expect(assignFields['duedate[enabled]']).toBe('1');
    expect(assignFields['duedate[year]']).toBe('2026');
    expect(assignFields['duedate[month]']).toBe('12');
    expect(assignFields['duedate[day]']).toBe('28');
    expect(assignFields['duedate[hour]']).toBe('23');
    expect(assignFields['duedate[minute]']).toBe('55');
    expect(assignFields.assignsubmission_onlinetext_enabled).toBe('1');

    const pageDraft: PendingContentPublish = {
      id: 'd2',
      kind: 'page',
      courseId: 10,
      section: 2,
      title: 'Guía HTML',
      introHtml: '<p>Resumen</p>',
      pageHtml: '<h2>Etiquetas</h2><p>Contenido</p>',
      visible: false,
      status: 'pending',
    };
    const pageFields = applyPageFields(parsed.fields, pageDraft);
    expect(pageFields.name).toBe('Guía HTML');
    expect(pageFields['page[text]']).toBe('<h2>Etiquetas</h2><p>Contenido</p>');
    expect(pageFields.visible).toBe('0');
  });

  it('extrae errores de validación cuando Moodle devuelve modedit.php', () => {
    const errHtml =
      '<div class="invalid-feedback">Falta el nombre de la tarea</div><div class="alert alert-danger">Fecha no válida</div>';
    expect(extractMoodleFormErrors(errHtml)).toEqual([
      'Falta el nombre de la tarea',
      'Fecha no válida',
    ]);
  });

  it('parsea editsection.php y aplica título personalizado (name[customize] + name[value]) y resumen HTML', () => {
    const editSectionHtml = `
      <html><body>
      <form id="mform1" action="https://moodle.test/course/editsection.php" method="post">
        <input type="hidden" name="id" value="42" />
        <input type="hidden" name="sesskey" value="sk_sec_1" />
        <input type="checkbox" name="name[customize]" value="1" />
        <input type="text" name="name[value]" value="" />
        <textarea name="summary_editor[text]"></textarea>
      </form>
      </body></html>
    `;
    const parsed = parseMoodleModEditForm(
      editSectionHtml,
      'https://moodle.test/course/editsection.php'
    );
    const sectionDraft: PendingContentPublish = {
      id: 'd-sec-1',
      kind: 'section',
      sectionMode: 'create',
      courseId: 10,
      section: 3,
      title: 'Unidad 3: HTML5 y CSS3',
      introHtml: '<p>Introducción al desarrollo web</p>',
      visible: false,
      status: 'pending',
    };

    const fields = applySectionFields(parsed.fields, sectionDraft);
    expect(fields.id).toBe('42');
    expect(fields.sesskey).toBe('sk_sec_1');
    expect(fields['name[customize]']).toBe('1');
    expect(fields['name[value]']).toBe('Unidad 3: HTML5 y CSS3');
    expect(fields['summary_editor[text]']).toBe('<p>Introducción al desarrollo web</p>');
    expect(fields['summary_editor[format]']).toBe('1');
  });

  it('aplica campos de enlace (mod_url), foro (mod_forum) y etiqueta (mod_label)', () => {
    const base = { sesskey: 'sk_1', course: '10', section: '1' };

    const urlFields = applyUrlFields(base, {
      id: 'u1',
      kind: 'url',
      courseId: 10,
      section: 1,
      title: 'Documentación MDN',
      externalUrl: 'https://developer.mozilla.org/es/',
      introHtml: '<p>Referencia oficial</p>',
      visible: false,
      status: 'pending',
    });
    expect(urlFields.name).toBe('Documentación MDN');
    expect(urlFields.externalurl).toBe('https://developer.mozilla.org/es/');
    expect(urlFields.visible).toBe('0');

    const forumFields = applyForumFields(base, {
      id: 'f1',
      kind: 'forum',
      courseId: 10,
      section: 1,
      title: 'Foro de dudas HTML5',
      forumType: 'qanda',
      introHtml: '<p>Pregunta aquí</p>',
      visible: true,
      status: 'pending',
    });
    expect(forumFields.name).toBe('Foro de dudas HTML5');
    expect(forumFields.type).toBe('qanda');
    expect(forumFields.visible).toBe('1');

    const labelFields = applyLabelFields(base, {
      id: 'l1',
      kind: 'label',
      courseId: 10,
      section: 1,
      title: 'Objetivos',
      introHtml: '<h4>Objetivos de la unidad</h4>',
      visible: false,
      status: 'pending',
    });
    expect(labelFields['introeditor[text]']).toBe('<h4>Objetivos de la unidad</h4>');
    expect(labelFields.name).toBeUndefined();
    expect(labelFields.visible).toBe('0');
  });

  it('omite completiongradeitemnumber y completionpassgrade cuando completionusegrade no está activado (foros en cursos con finalización)', () => {
    const forumWithCompletionHtml = `
      <form id="mform1" action="modedit.php" method="post">
        <input type="hidden" name="sesskey" value="sk_1" />
        <input type="text" name="name" value="" />
        <input type="checkbox" name="completionusegrade" value="1" />
        <select name="completiongradeitemnumber">
          <option value="0" selected>Valoració</option>
          <option value="1">Fòrum sencer</option>
        </select>
        <input type="radio" name="completionpassgrade" value="1" checked />
      </form>
    `;
    const parsed = parseMoodleModEditForm(forumWithCompletionHtml, 'https://aules.test/course/modedit.php');
    expect(parsed.fields['completiongradeitemnumber']).toBeUndefined();
    expect(parsed.fields['completionpassgrade']).toBeUndefined();
  });
});
