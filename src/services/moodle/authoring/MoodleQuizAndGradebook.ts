import type { MoodleProfile } from '../../../types/moodle';
import type { PendingContentPublish } from '../../../types/conversation';
import {
  applyCourseSettingsFields,
  applyGradeCategoryFields,
  extractSesskey,
  parseMoodleModEditForm,
} from './MoodleFormParser';
import { ensureGiftWithCategory } from './GiftFormatter';
import type { MoodleWebResponse, MoodleWebTransport } from './MoodleWebTransport';

export interface AuthHelpers {
  fetchAuthenticatedPage: (url: string) => Promise<string>;
  assertPostSucceeded: (res: MoodleWebResponse, pattern: RegExp, label: string) => void;
}

function buildMultipartBody(
  fields: Record<string, string>,
  file: { fieldName: string; fileName: string; contentType: string; content: string }
): { body: string; contentType: string } {
  const boundary = `----EvaPocketBoundary${Date.now()}${Math.random().toString(16).slice(2, 8)}`;
  const chunks: string[] = [];

  for (const [k, v] of Object.entries(fields)) {
    chunks.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`
    );
  }
  chunks.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${file.fileName}"\r\nContent-Type: ${file.contentType}\r\n\r\n${file.content}\r\n`
  );
  chunks.push(`--${boundary}--\r\n`);

  return {
    body: chunks.join(''),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

export function extractUploadRepoId(html: string): string {
  // Moodle 3.9-4.5 incluye en el JSON del filepicker el objeto del repositorio "upload":
  // ej. "5":{"id":5,"name":"Upload a file","type":"upload",...}
  const m =
    html.match(/"id"\s*:\s*(\d+)\s*,[^{}]*?"type"\s*:\s*"upload"/) ||
    html.match(/"type"\s*:\s*"upload"\s*,[^{}]*?"id"\s*:\s*(\d+)/) ||
    html.match(/"(\d+)"\s*:\s*\{[^{}]*?"type"\s*:\s*"upload"/);
  return m ? m[1] : '5';
}

export function extractClientId(html: string): string {
  const m = html.match(/"client_id"\s*:\s*"([^"]+)"/);
  return m ? m[1] : '';
}

export function extractImportedBankUrl(html: string, baseUrl: string, courseId: number): string | null {
  // 1. Moodle $OUTPUT->continue_button() renderiza un <form method="get" action=".../question/edit.php">
  //    con inputs ocultos como courseid, cmid, cat (o category) y filter.
  const formMatch = html.match(
    /<form\b[^>]*action=["']([^"']*question\/edit\.php[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i
  );
  if (formMatch) {
    const rawAction = formMatch[1].replace(/&amp;/g, '&');
    const formBody = formMatch[2];
    try {
      const url = new URL(rawAction, `${baseUrl}/`);
      const inputRe = /<input\b[^>]*>/gi;
      let inputMatch: RegExpExecArray | null;
      while ((inputMatch = inputRe.exec(formBody)) !== null) {
        const tag = inputMatch[0];
        const nameM = tag.match(/\bname=["']([^"']+)["']/i);
        const valM = tag.match(/\bvalue=["']([^"']*)["']/i);
        if (nameM && valM) {
          url.searchParams.set(nameM[1], valM[1].replace(/&amp;/g, '&'));
        }
      }
      if (
        url.searchParams.has('cat') ||
        url.searchParams.has('category') ||
        url.searchParams.has('filter')
      ) {
        return url.toString();
      }
    } catch {
      // Continuar con fallbacks
    }
  }

  // 2. Enlace directo a question/edit.php con cat= o category=
  const hrefMatch = html.match(
    /href=["']([^"']*question\/edit\.php\?[^"']*(?:cat|category)=[^"']+)["']/i
  );
  if (hrefMatch) {
    try {
      return new URL(hrefMatch[1].replace(/&amp;/g, '&'), `${baseUrl}/`).toString();
    } catch {
      // Continuar con fallbacks
    }
  }

  // 3. Fallback por campo oculto cat / category
  const paramMatch =
    html.match(/name=["'](?:cat|category)["'][^>]*value=["'](\d+,\d+)["']/i) ||
    html.match(/value=["'](\d+,\d+)["'][^>]*name=["'](?:cat|category)["']/i) ||
    html.match(/[?&](?:cat|category)=([^"'&]+)/i);
  if (!paramMatch) return null;

  let catVal = paramMatch[1];
  try {
    catVal = decodeURIComponent(catVal).replace(/&amp;/g, '');
  } catch {
    // usar valor original
  }
  return `${baseUrl}/question/edit.php?courseid=${courseId}&cat=${encodeURIComponent(catVal)}&category=${encodeURIComponent(catVal)}`;
}

export function extractQuestionIdsFromBankHtml(html: string): string[] {
  const ids = new Set<string>();
  const patterns = [
    /name=["']q(\d+)["']/gi,
    /id=["']checkq(\d+)["']/gi,
    /data-questionid=["'](\d+)["']/gi,
  ];
  for (const re of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(html)) !== null) {
      ids.add(match[1]);
    }
  }
  return Array.from(ids);
}

/**
 * Sube un archivo de texto (ej. `.txt` GIFT) a un área draft (`itemid`) de Moodle
 * mediante `/repository/repository_ajax.php?action=upload`.
 */
export async function uploadDraftTextFile(params: {
  baseUrl: string;
  sessionKey: string;
  transport: MoodleWebTransport;
  sesskey: string;
  itemId: string;
  repoId: string;
  clientId?: string;
  env?: 'filepicker' | 'filemanager';
  fileName: string;
  content: string;
  contentType?: string;
}): Promise<void> {
  const { body, contentType } = buildMultipartBody(
    {
      repo_id: params.repoId,
      itemid: params.itemId,
      sesskey: params.sesskey,
      env: params.env || 'filepicker',
      savepath: '/',
      title: params.fileName,
      author: 'EvaPocket',
      license: 'unknown',
      ...(params.clientId ? { client_id: params.clientId } : {}),
    },
    {
      fieldName: 'repo_upload_file',
      fileName: params.fileName,
      contentType: params.contentType || 'text/plain',
      content: params.content,
    }
  );

  const res = await params.transport.request({
    sessionKey: params.sessionKey,
    url: `${params.baseUrl}/repository/repository_ajax.php?action=upload`,
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  });

  if (res.status >= 400) {
    throw new Error(`Error subiendo archivo GIFT a Moodle (HTTP ${res.status}).`);
  }
  try {
    const parsed = JSON.parse(res.body) as { error?: string };
    if (parsed.error) {
      throw new Error(`Moodle rechazó el archivo GIFT: ${parsed.error}`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Moodle rechazó')) {
      throw err;
    }
  }
}

/**
 * Importa preguntas en formato GIFT al banco del curso y las vincula al cuestionario (`cmid`).
 * Soporta Moodle 4.x (`/question/bank/importquestions/import.php`) y 3.9–3.11 (`/question/import.php`).
 */
export async function importGiftQuestionsToQuiz(params: {
  profile: MoodleProfile;
  courseId: number;
  quizCmid: number;
  quizTitle: string;
  giftText: string;
  transport: MoodleWebTransport;
  auth: AuthHelpers;
}): Promise<{ importedCount: number }> {
  const baseUrl = params.profile.baseUrl.trim().replace(/\/+$/, '');
  const batchStamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
  const normalizedGift = ensureGiftWithCategory(
    params.giftText,
    `${params.quizTitle} ${batchStamp}`
  );

  // Detectar ruta de importación según versión de Moodle (4.x vs 3.9-3.11)
  const candidates = [
    `${baseUrl}/question/bank/importquestions/import.php?courseid=${params.courseId}`,
    `${baseUrl}/question/bank/importquestions/import.php?cmid=${params.quizCmid}`,
    `${baseUrl}/question/import.php?courseid=${params.courseId}`,
    `${baseUrl}/question/import.php?cmid=${params.quizCmid}`,
  ];

  let importPageUrl = candidates[0];
  let importHtml = '';
  for (const candidateUrl of candidates) {
    try {
      const html = await params.auth.fetchAuthenticatedPage(candidateUrl);
      if (/name=["']newfile["']/i.test(html)) {
        importPageUrl = candidateUrl;
        importHtml = html;
        break;
      }
    } catch {
      // Probar siguiente ruta candidata
    }
  }

  if (!importHtml) {
    throw new Error('No se encontró el formulario de importación GIFT (newfile) en Moodle.');
  }

  const parsed = parseMoodleModEditForm(importHtml, importPageUrl);
  const sesskey = parsed.fields.sesskey || extractSesskey(importHtml);
  const newfileFallback =
    importHtml.match(/<input[^>]*name=["']newfile["'][^>]*value=["'](\d+)["']/i)?.[1] ||
    importHtml.match(/<input[^>]*value=["'](\d+)["'][^>]*name=["']newfile["']/i)?.[1] ||
    '';
  const draftItemId = parsed.fields.newfile || newfileFallback;
  if (!sesskey || !draftItemId) {
    throw new Error(
      `No se pudo obtener sesskey (${Boolean(sesskey)}) o draft itemid (${Boolean(draftItemId)}) del formulario de importación GIFT (${importPageUrl}).`
    );
  }

  const repoId = extractUploadRepoId(importHtml);
  const clientId = extractClientId(importHtml);

  await uploadDraftTextFile({
    baseUrl,
    sessionKey: params.profile.id,
    transport: params.transport,
    sesskey,
    itemId: draftItemId,
    repoId,
    clientId,
    fileName: `evapocket-quiz-${Date.now()}.txt`,
    content: normalizedGift,
  });

  const postFields: Record<string, string> = {
    ...parsed.fields,
    format: 'gift',
    catfromfile: '1',
    newfile: draftItemId,
    submitbutton: 'Importar',
  };

  const postAction = new URL(parsed.action, importPageUrl).toString();
  const importRes = await params.transport.request({
    sessionKey: params.profile.id,
    url: postAction,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(postFields).toString(),
  });

  if (importRes.status >= 400) {
    throw new Error(`Error importando preguntas GIFT en Moodle (HTTP ${importRes.status}).`);
  }

  const bankUrl = extractImportedBankUrl(importRes.body, baseUrl, params.courseId);
  if (!bankUrl) {
    throw new Error(
      'Moodle no devolvió la categoría importada tras subir el archivo GIFT. Revisa la sintaxis de las preguntas.'
    );
  }

  const bankHtml = await params.auth.fetchAuthenticatedPage(bankUrl);
  const questionIds = extractQuestionIdsFromBankHtml(bankHtml);

  if (questionIds.length === 0) {
    throw new Error(
      `No se encontraron preguntas importadas en la categoría del banco (${bankUrl}).`
    );
  }

  // Vincular todas las preguntas importadas al cuestionario vía /mod/quiz/edit.php
  // En Moodle (mod/quiz/edit.php): `if (optional_param('add', false, PARAM_BOOL) && confirm_sesskey())`
  const attachPayload = new URLSearchParams({
    cmid: String(params.quizCmid),
    add: '1',
    addonpage: '0',
    sesskey,
  });
  for (const qid of questionIds) {
    attachPayload.set(`q${qid}`, '1');
  }

  const attachRes = await params.transport.request({
    sessionKey: params.profile.id,
    url: `${baseUrl}/mod/quiz/edit.php`,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: attachPayload.toString(),
  });

  if (attachRes.status >= 400) {
    throw new Error(`Error añadiendo preguntas al cuestionario (HTTP ${attachRes.status}).`);
  }

  // Verificar que el cuestionario realmente contiene preguntas tras el POST
  const verifiedEditHtml =
    attachRes.body && /mod-quiz-edit-content|slot-\d+/i.test(attachRes.body)
      ? attachRes.body
      : await params.auth.fetchAuthenticatedPage(`${baseUrl}/mod/quiz/edit.php?cmid=${params.quizCmid}`);
  const inspected = parseQuizEditQuestionsHtml(verifiedEditHtml);
  if (inspected.isEmpty) {
    throw new Error(
      `Se importaron ${questionIds.length} preguntas al banco, pero Moodle no las vinculó al cuestionario (cmid=${params.quizCmid}).`
    );
  }

  return { importedCount: questionIds.length };
}

/**
 * Crea una nueva categoría en el libro de calificaciones del curso
 * (`/grade/edit/tree/category.php`) y verifica su aparición en el árbol.
 */
export async function publishMoodleGradeCategoryDraft(params: {
  profile: MoodleProfile;
  draft: PendingContentPublish;
  transport: MoodleWebTransport;
  auth: AuthHelpers;
}): Promise<{ url: string; verified: boolean }> {
  const baseUrl = params.profile.baseUrl.trim().replace(/\/+$/, '');
  const catFormUrl = `${baseUrl}/grade/edit/tree/category.php?courseid=${params.draft.courseId}`;
  const formHtml = await params.auth.fetchAuthenticatedPage(catFormUrl);

  const parsed = parseMoodleModEditForm(formHtml, `${baseUrl}/grade/edit/tree/category.php`);
  const payloadFields = applyGradeCategoryFields(parsed.fields, params.draft);
  const postAction = new URL(parsed.action, catFormUrl).toString();

  const postRes = await params.transport.request({
    sessionKey: params.profile.id,
    url: postAction,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(payloadFields).toString(),
  });

  params.auth.assertPostSucceeded(
    postRes,
    /\/grade\/edit\/tree\/category\.php/i,
    'crear la categoría de calificación'
  );

  const treeUrl = `${baseUrl}/grade/edit/tree/index.php?id=${params.draft.courseId}`;
  let verified = false;
  try {
    const treeHtml = await params.auth.fetchAuthenticatedPage(treeUrl);
    verified = treeHtml.toLowerCase().includes(params.draft.title.trim().toLowerCase());
  } catch {
    // fallback silencioso
  }

  return { url: treeUrl, verified };
}

/**
 * Actualiza los ajustes básicos de un curso (`/course/edit.php?id=...`):
 * formato (`topics`/`weeks`), fecha de inicio, visibilidad y nombre completo.
 */
export async function publishMoodleCourseSettingsDraft(params: {
  profile: MoodleProfile;
  draft: PendingContentPublish;
  transport: MoodleWebTransport;
  auth: AuthHelpers;
}): Promise<{ url: string; verified: boolean }> {
  const baseUrl = params.profile.baseUrl.trim().replace(/\/+$/, '');
  const editUrl = `${baseUrl}/course/edit.php?id=${params.draft.courseId}`;
  const formHtml = await params.auth.fetchAuthenticatedPage(editUrl);

  const parsed = parseMoodleModEditForm(formHtml, `${baseUrl}/course/edit.php`);
  const payloadFields = applyCourseSettingsFields(parsed.fields, params.draft);
  const postAction = new URL(parsed.action, editUrl).toString();

  const postRes = await params.transport.request({
    sessionKey: params.profile.id,
    url: postAction,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(payloadFields).toString(),
  });

  params.auth.assertPostSucceeded(
    postRes,
    /\/course\/edit\.php/i,
    'actualizar los ajustes del curso'
  );

  return {
    url: `${baseUrl}/course/view.php?id=${params.draft.courseId}`,
    verified: true,
  };
}

export interface InspectedQuizQuestion {
  slot: number;
  name: string;
  type?: string;
  mark?: string;
}

export interface QuizQuestionsInspection {
  questionCount: number;
  isEmpty: boolean;
  totalMarks?: string;
  questions: InspectedQuizQuestion[];
  editUrl?: string;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '));
}

/**
 * Extrae la lista de preguntas configuradas en `/mod/quiz/edit.php?cmid=<cmid>`
 * (compatible con Moodle 3.9–4.5, sin requerir ningún intento de alumno).
 */
export function parseQuizEditQuestionsHtml(html: string): QuizQuestionsInspection {
  const questions: InspectedQuizQuestion[] = [];
  const liRegex =
    /<li\b([^>]*\b(?:id=["']slot-\d+["']|class=["'][^"']*\bslot\b[^"']*["'])[^>]*)>([\s\S]*?)<\/li>/gi;

  let match: RegExpExecArray | null;
  let fallbackSlot = 1;
  while ((match = liRegex.exec(html)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';

    // Excluir cabeceras de página que no son preguntas
    if (/\bpage\b/i.test(attrs) && !/\bqtype_|questionname|instancename/i.test(attrs + ' ' + inner)) {
      continue;
    }

    const slotIdMatch = attrs.match(/\bid=["']slot-(\d+)["']/i);
    const slotNumMatch = inner.match(
      /<span[^>]*class=["'][^"']*\bslotnumber\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );
    const parsedSlot = slotIdMatch
      ? Number(slotIdMatch[1])
      : slotNumMatch
        ? Number(stripTags(slotNumMatch[1]).replace(/[^\d]/g, '')) || fallbackSlot
        : fallbackSlot;

    const innerNoAccessHide = inner.replace(
      /<span[^>]*class=["'][^"']*\baccesshide\b[^"']*["'][^>]*>[\s\S]*?<\/span>/gi,
      ''
    );

    const qNameMatch = innerNoAccessHide.match(
      /<span[^>]*class=["'][^"']*\bquestionname\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );
    const instNameMatch = innerNoAccessHide.match(
      /<span[^>]*class=["'][^"']*\binstancename\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );

    let name = '';
    if (qNameMatch) {
      name = stripTags(qNameMatch[1]);
    } else if (instNameMatch) {
      name = stripTags(instNameMatch[1]);
    }

    if (!name) {
      continue;
    }

    const qtypeMatch = attrs.match(/\bqtype_([a-z0-9_]+)\b/i);
    const markMatch = inner.match(
      /<span[^>]*class=["'][^"']*\binstancemaxmark\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );
    const mark = markMatch ? stripTags(markMatch[1]) : undefined;

    questions.push({
      slot: parsedSlot,
      name,
      ...(qtypeMatch ? { type: qtypeMatch[1] } : {}),
      ...(mark ? { mark } : {}),
    });
    fallbackSlot = parsedSlot + 1;
  }

  const totalMatch = html.match(
    /<span[^>]*class=["'][^"']*\bmod_quiz_summarks\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
  );
  const totalMarks = totalMatch ? stripTags(totalMatch[1]) : undefined;

  return {
    questionCount: questions.length,
    isEmpty: questions.length === 0,
    ...(totalMarks ? { totalMarks } : {}),
    questions,
  };
}
