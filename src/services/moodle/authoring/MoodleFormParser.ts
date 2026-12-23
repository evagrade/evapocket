import type { PendingContentPublish } from '../../../types/conversation';

export interface ParsedMoodleForm {
  action: string;
  fields: Record<string, string>;
}

/** Extrae el `logintoken` oculto de `/login/index.php`. */
export function extractLoginToken(html: string): string | null {
  const m =
    html.match(/name=["']logintoken["'][^>]*value=["']([^"']+)["']/i) ||
    html.match(/value=["']([^"']+)["'][^>]*name=["']logintoken["']/i);
  return m ? m[1] : null;
}

/** Extrae el `sesskey` activo de cualquier página autenticada de Moodle. */
export function extractSesskey(html: string): string | null {
  const m =
    html.match(/"sesskey"\s*:\s*"([^"]+)"/) ||
    html.match(/name=["']sesskey["'][^>]*value=["']([^"']+)["']/i) ||
    html.match(/sesskey=([A-Za-z0-9_-]{6,})/);
  return m ? m[1] : null;
}

/**
 * Parsea dinámicamente el formulario `<form id="mform1">` de `/course/modedit.php`
 * preservando todos los campos ocultos y valores por defecto de la versión concreta de Moodle.
 */
export function parseMoodleModEditForm(html: string, fallbackAction: string): ParsedMoodleForm {
  if (typeof DOMParser === 'undefined') {
    throw new Error('DOMParser no disponible para analizar el formulario de Moodle');
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const form =
    doc.querySelector('form[action*="modedit.php"]') ||
    doc.querySelector('form[action*="editsection.php"]') ||
    doc.querySelector('form[action*="category.php"]') ||
    doc.querySelector('form[action*="import.php"]') ||
    doc.querySelector('form[action*="edit.php"]') ||
    doc.querySelector('form#mform1') ||
    doc.querySelector('form.mform');

  if (!form) {
    throw new Error(
      'No se encontró el formulario de edición de Moodle (modedit.php). Comprueba que tienes permisos de profesor editor en este curso.'
    );
  }

  const action = form.getAttribute('action')?.trim() || fallbackAction;
  const fields: Record<string, string> = {};

  form.querySelectorAll('input').forEach((input) => {
    const name = input.getAttribute('name');
    if (!name || input.disabled) return;
    const type = (input.getAttribute('type') || 'text').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'reset' || type === 'file' || type === 'image') {
      return;
    }
    if ((type === 'checkbox' || type === 'radio') && !input.checked) {
      return;
    }
    fields[name] = input.value ?? '';
  });

  form.querySelectorAll('textarea').forEach((ta) => {
    const name = ta.getAttribute('name');
    if (!name || ta.disabled) return;
    fields[name] = ta.value ?? ta.textContent ?? '';
  });

  form.querySelectorAll('select').forEach((sel) => {
    const name = sel.getAttribute('name');
    if (!name || sel.disabled || sel.multiple) return;
    const selectedOption =
      Array.from(sel.options).find((o) => o.selected) || sel.options[0];
    if (selectedOption) {
      fields[name] = selectedOption.value;
    }
  });

  // En cursos con seguimiento de finalización activo (como Aules), Moodle desactiva por JS
  // `completiongradeitemnumber` y `completionpassgrade` cuando `completionusegrade` no está
  // marcado. Sin JS, enviar `completiongradeitemnumber=0` en un foro sin valoración provoca
  // el error de servidor `badcompletiongradeitemnumber`.
  if (fields['completionusegrade'] !== '1') {
    delete fields['completiongradeitemnumber'];
    delete fields['completionpassgrade'];
  }

  return { action, fields };
}

/** Extrae mensajes de error de validación cuando Moodle devuelve `modedit.php` sin redirigir. */
export function extractMoodleFormErrors(html: string): string[] {
  if (typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const errors: string[] = [];
  const selectors = [
    '.form-control-feedback.invalid-feedback',
    '.invalid-feedback',
    'span.error',
    '.errormessage',
    '.notifyproblem',
    '[data-rel="fatalerror"]',
    '.alert.alert-danger',
  ];
  const seen = new Set<string>();
  for (const sel of selectors) {
    doc.querySelectorAll(sel).forEach((el) => {
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt && txt.length > 2 && !seen.has(txt)) {
        seen.add(txt);
        errors.push(txt);
      }
    });
  }
  return errors.slice(0, 5);
}

/** Aplica los campos de una Sección (`/course/editsection.php`) sobre el formulario parseado de Moodle. */
export function applySectionFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish
): Record<string, string> {
  const fields: Record<string, string> = {
    ...baseFields,
    'summary_editor[text]': draft.introHtml || '',
    'summary_editor[format]': '1',
    submitbutton: 'Guardar cambios',
  };

  const trimmedTitle = draft.title.trim();
  if (!draft.keepDefaultTitle && trimmedTitle) {
    const usesCustomNameGroup =
      'name[value]' in baseFields || 'name[customize]' in baseFields || !('name' in baseFields);

    if (usesCustomNameGroup) {
      fields['name[customize]'] = '1';
      fields['name[value]'] = trimmedTitle;
    } else {
      fields['name'] = trimmedTitle;
    }
  }

  return fields;
}

/** Aplica los campos de un Enlace externo (`mod_url`) sobre el formulario parseado de Moodle. */
export function applyUrlFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish
): Record<string, string> {
  return {
    ...baseFields,
    name: draft.title.trim(),
    externalurl: (draft.externalUrl || '').trim(),
    'introeditor[text]': draft.introHtml || '',
    'introeditor[format]': '1',
    visible: draft.visible ? '1' : '0',
    submitbutton2: 'Guardar cambios y regresar al curso',
  };
}

/** Aplica los campos de un Foro (`mod_forum`) sobre el formulario parseado de Moodle. */
export function applyForumFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish
): Record<string, string> {
  return {
    ...baseFields,
    name: draft.title.trim(),
    type: draft.forumType || 'general',
    'introeditor[text]': draft.introHtml || '',
    'introeditor[format]': '1',
    visible: draft.visible ? '1' : '0',
    submitbutton2: 'Guardar cambios y regresar al curso',
  };
}

/** Aplica los campos de una Etiqueta / Área de texto y medios (`mod_label`) sobre el formulario parseado de Moodle. */
export function applyLabelFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish
): Record<string, string> {
  const html = draft.introHtml?.trim() || `<p>${draft.title.trim()}</p>`;
  return {
    ...baseFields,
    'introeditor[text]': html,
    'introeditor[format]': '1',
    visible: draft.visible ? '1' : '0',
    submitbutton2: 'Guardar cambios y regresar al curso',
  };
}

/** Aplica los campos de una Página (`mod_page`) sobre el formulario parseado de Moodle. */
export function applyPageFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish
): Record<string, string> {
  return {
    ...baseFields,
    name: draft.title.trim(),
    'introeditor[text]': draft.introHtml || '',
    'introeditor[format]': '1',
    'page[text]': draft.pageHtml || draft.introHtml || '',
    'page[format]': '1',
    visible: draft.visible ? '1' : '0',
    submitbutton2: 'Guardar cambios y regresar al curso',
  };
}

/**
 * Busca el valor (`option.value`) de una categoría de calificación dentro de `<select name="gradecat">`
 * por ID numérico o por coincidencia de nombre (case-insensitive).
 */
export function resolveGradeCategoryValue(
  formHtml: string | undefined,
  categoryQuery: string | undefined
): string | null {
  const query = categoryQuery?.trim();
  if (!formHtml || !query || typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(formHtml, 'text/html');
  const sel = doc.querySelector('select[name="gradecat"]');
  if (!sel) return null;
  const options = Array.from(sel.querySelectorAll('option'));
  const byValue = options.find((o) => o.value === query);
  if (byValue) return byValue.value;
  const norm = query.toLowerCase();
  const exactName = options.find((o) => (o.textContent || '').trim().toLowerCase() === norm);
  if (exactName) return exactName.value;
  const partialName = options.find((o) => (o.textContent || '').trim().toLowerCase().includes(norm));
  return partialName ? partialName.value : null;
}

/** Aplica los campos de un Archivo descargable (`mod_resource`) sobre el formulario parseado. */
export function applyResourceFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish
): Record<string, string> {
  return {
    ...baseFields,
    name: draft.title.trim(),
    'introeditor[text]': draft.introHtml || '',
    'introeditor[format]': '1',
    visible: draft.visible ? '1' : '0',
    submitbutton2: 'Guardar cambios y regresar al curso',
  };
}

/** Aplica los campos de Ajustes del curso (`/course/edit.php`) sobre el formulario parseado. */
export function applyCourseSettingsFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish
): Record<string, string> {
  const fields: Record<string, string> = {
    ...baseFields,
    visible: draft.visible ? '1' : '0',
    saveanddisplay: 'Guardar cambios y mostrar',
  };

  if (draft.title.trim()) {
    fields['fullname'] = draft.title.trim();
  }
  if (draft.courseFormat === 'topics' || draft.courseFormat === 'weeks') {
    fields['format'] = draft.courseFormat;
  }
  if (draft.courseStartDateIso) {
    const m = draft.courseStartDateIso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
    if (m) {
      fields['startdate[year]'] = String(Number(m[1]));
      fields['startdate[month]'] = String(Number(m[2]));
      fields['startdate[day]'] = String(Number(m[3]));
      fields['startdate[hour]'] = String(Number(m[4] ?? 8));
      fields['startdate[minute]'] = String(Number(m[5] ?? 0));
    }
  }

  return fields;
}

/** Aplica los campos de una Categoría de calificación (`/grade/edit/tree/category.php`). */
export function applyGradeCategoryFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish
): Record<string, string> {
  const fields: Record<string, string> = {
    ...baseFields,
    fullname: draft.title.trim(),
    submitbutton: 'Guardar cambios',
  };

  if (typeof draft.categoryWeight === 'number' && !Number.isNaN(draft.categoryWeight)) {
    fields['grade_item_weightoverride'] = '1';
    fields['grade_item_aggregationcoef2'] = String(Math.max(0, Math.min(100, draft.categoryWeight)));
  }

  return fields;
}

/** Aplica los campos de un Cuestionario (`mod_quiz`) sobre el formulario parseado de Moodle. */
export function applyQuizFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish,
  formHtml?: string
): Record<string, string> {
  const fields: Record<string, string> = {
    ...baseFields,
    name: draft.title.trim(),
    'introeditor[text]': draft.introHtml || '',
    'introeditor[format]': '1',
    visible: draft.visible ? '1' : '0',
    grade: String(draft.maxGrade ?? 10),
    attempts: String(draft.quizAttempts ?? 0),
    submitbutton2: 'Guardar cambios y regresar al curso',
  };

  const resolvedCat = resolveGradeCategoryValue(formHtml, draft.gradeCategory);
  if (resolvedCat) {
    fields['gradecat'] = resolvedCat;
  }

  if (draft.dueDateIso) {
    const m = draft.dueDateIso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
    if (m) {
      fields['timeclose[enabled]'] = '1';
      fields['timeclose[year]'] = String(Number(m[1]));
      fields['timeclose[month]'] = String(Number(m[2]));
      fields['timeclose[day]'] = String(Number(m[3]));
      fields['timeclose[hour]'] = String(Number(m[4] ?? 23));
      fields['timeclose[minute]'] = String(Number(m[5] ?? 59));
    }
  } else {
    delete fields['timeclose[enabled]'];
  }

  return fields;
}

/** Aplica los campos de una Tarea (`mod_assign`) sobre el formulario parseado de Moodle. */
export function applyAssignmentFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish,
  formHtml?: string
): Record<string, string> {
  const fields: Record<string, string> = {
    ...baseFields,
    name: draft.title.trim(),
    'introeditor[text]': draft.introHtml || '',
    'introeditor[format]': '1',
    visible: draft.visible ? '1' : '0',
    'grade[modgrade_type]': draft.maxGrade === 0 ? 'none' : 'point',
    'grade[modgrade_point]': String(draft.maxGrade ?? 10),
    advancedgradingmethod_submissions: '',
    submitbutton2: 'Guardar cambios y regresar al curso',
  };

  const resolvedCat = resolveGradeCategoryValue(formHtml, draft.gradeCategory);
  if (resolvedCat) {
    fields['gradecat'] = resolvedCat;
  }

  if (draft.submissionTypes) {
    if (draft.submissionTypes.file) {
      fields['assignsubmission_file_enabled'] = '1';
    } else {
      delete fields['assignsubmission_file_enabled'];
    }
    if (draft.submissionTypes.onlineText) {
      fields['assignsubmission_onlinetext_enabled'] = '1';
    } else {
      delete fields['assignsubmission_onlinetext_enabled'];
    }
  }

  if (draft.dueDateIso) {
    const m = draft.dueDateIso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
    if (m) {
      fields['duedate[enabled]'] = '1';
      fields['duedate[year]'] = String(Number(m[1]));
      fields['duedate[month]'] = String(Number(m[2]));
      fields['duedate[day]'] = String(Number(m[3]));
      fields['duedate[hour]'] = String(Number(m[4] ?? 23));
      fields['duedate[minute]'] = String(Number(m[5] ?? 59));
    }
  } else {
    delete fields['duedate[enabled]'];
  }

  return fields;
}
