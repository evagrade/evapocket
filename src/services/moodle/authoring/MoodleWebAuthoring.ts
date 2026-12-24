import type { MoodleProfile } from '../../../types/moodle';
import type { PendingContentPublish } from '../../../types/conversation';
import type { MoodleClient } from '../MoodleClient';
import { recordDiagnostic } from '../../diagnostics/DiagnosticsStore';
import {
  applyAssignmentFields,
  applyForumFields,
  applyLabelFields,
  applyPageFields,
  applyQuizFields,
  applyResourceFields,
  applySectionFields,
  applyUrlFields,
  extractLoginToken,
  extractMoodleFormErrors,
  extractSesskey,
  parseMoodleModEditForm,
} from './MoodleFormParser';
import {
  extractClientId,
  extractUploadRepoId,
  importGiftQuestionsToQuiz,
  parseQuizEditQuestionsHtml,
  publishMoodleCourseSettingsDraft,
  publishMoodleGradeCategoryDraft,
  uploadDraftTextFile,
  type QuizQuestionsInspection,
} from './MoodleQuizAndGradebook';
import {
  extractEditorDraftItemId,
  replaceEmbeddedDataImagesWithDraftUrls,
} from './MoodleDraftMedia';
import { hasVisualBlocks, renderVisualBlocksToHtml } from './VisualBlockRenderer';
import {
  createMoodleWebTransport,
  type MoodleWebResponse,
  type MoodleWebTransport,
} from './MoodleWebTransport';

export interface PublishMoodleContentResult {
  cmid?: number;
  sectionNumber?: number;
  importedQuestionsCount?: number;
  url?: string;
  verified: boolean;
}

const activeSessions = new Set<string>();

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function isLoginPageUrl(url: string): boolean {
  return /\/login\/index\.php/i.test(url);
}

function extractPageTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

function formatPostDiagnostic(postRes: MoodleWebResponse): string {
  const title = extractPageTitle(postRes.body);
  let safeUrl = postRes.url;
  try {
    const u = new URL(postRes.url);
    safeUrl = `${u.pathname}${u.search}`;
  } catch {
    // keep raw
  }
  return `HTTP ${postRes.status} · url=${safeUrl} · redirected=${postRes.redirected}${title ? ` · title="${title}"` : ''}`;
}

function assertMoodlePostSucceeded(
  postRes: MoodleWebResponse,
  formScriptPattern: RegExp,
  contextLabel: string
): void {
  const errors = extractMoodleFormErrors(postRes.body);
  if (isLoginPageUrl(postRes.url)) {
    const msg = `La sesión web de Moodle redirigió al login al ${contextLabel} (${formatPostDiagnostic(postRes)}).`;
    recordDiagnostic('error', 'moodle', msg);
    throw new Error(msg);
  }
  if (postRes.status >= 400) {
    const detail = errors.length > 0 ? errors.join('; ') : formatPostDiagnostic(postRes);
    const msg = `Moodle devolvió error HTTP ${postRes.status} al ${contextLabel}: ${detail}`;
    recordDiagnostic('error', 'moodle', msg);
    throw new Error(msg);
  }
  if (formScriptPattern.test(postRes.url)) {
    const detail =
      errors.length > 0
        ? errors.join('; ')
        : `Moodle rechazó el formulario sin especificar el campo (${formatPostDiagnostic(postRes)}).`;
    const msg = `No se pudo guardar en Moodle: ${detail}`;
    recordDiagnostic('error', 'moodle', msg);
    throw new Error(msg);
  }
  if (errors.length > 0) {
    const msg = `Moodle mostró un error al ${contextLabel}: ${errors.join('; ')} (${formatPostDiagnostic(postRes)})`;
    recordDiagnostic('error', 'moodle', msg);
    throw new Error(msg);
  }
}

/**
 * Abre una sesión web autenticada en Moodle (cookie MoodleSession + sesskey)
 * usando usuario/contraseña locales del perfil.
 */
async function ensureWebSession(
  profile: MoodleProfile,
  transport: MoodleWebTransport,
  forceRelogin = false
): Promise<void> {
  const sessionKey = profile.id;
  if (!forceRelogin && activeSessions.has(sessionKey)) {
    return;
  }

  await transport.clearSession(sessionKey);
  activeSessions.delete(sessionKey);

  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  const username = profile.credentials.username?.trim();
  const password = profile.credentials.password;

  if (!username || !password) {
    throw new Error(
      'La creación directa en Moodle requiere un perfil conectado con usuario y contraseña (los perfiles solo con token/SSO no permiten abrir sesión web). Usa "Copiar HTML" para pegarlo en Moodle en 1 clic.'
    );
  }

  const loginUrl = `${baseUrl}/login/index.php`;
  const getLogin = await transport.request({ sessionKey, url: loginUrl, method: 'GET' });
  const loginToken = extractLoginToken(getLogin.body);

  const formBody = new URLSearchParams({
    username,
    password,
    ...(loginToken ? { logintoken: loginToken } : {}),
  }).toString();

  const postLogin = await transport.request({
    sessionKey,
    url: loginUrl,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody,
  });

  if (isLoginPageUrl(postLogin.url) || !extractSesskey(postLogin.body)) {
    const checkMy = await transport.request({
      sessionKey,
      url: `${baseUrl}/my/`,
      method: 'GET',
    });
    if (isLoginPageUrl(checkMy.url) || !extractSesskey(checkMy.body)) {
      throw new Error(
        'No se pudo iniciar sesión web en Moodle con las credenciales del perfil. Comprueba tu usuario/contraseña o usa "Copiar HTML".'
      );
    }
  }

  activeSessions.add(sessionKey);
}

async function fetchAuthenticatedPage(
  profile: MoodleProfile,
  transport: MoodleWebTransport,
  url: string
): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await ensureWebSession(profile, transport, attempt > 0);
    const res = await transport.request({
      sessionKey: profile.id,
      url,
      method: 'GET',
    });
    if (isLoginPageUrl(res.url)) {
      activeSessions.delete(profile.id);
      if (attempt === 0) continue;
      throw new Error('La sesión web de Moodle ha caducado. Inténtalo de nuevo.');
    }
    return res.body;
  }
  throw new Error('No se pudo cargar la página de edición de Moodle.');
}

/**
 * Crea una nueva sección al final del curso (o edita una existente) mediante
 * `/course/changenumsections.php` + `/course/editsection.php` y ajusta su visibilidad.
 */
async function publishMoodleSectionDraft(
  profile: MoodleProfile,
  moodleClient: MoodleClient,
  draft: PendingContentPublish,
  transport: MoodleWebTransport
): Promise<PublishMoodleContentResult> {
  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  const courseViewUrl = `${baseUrl}/course/view.php?id=${draft.courseId}`;
  const courseHtml = await fetchAuthenticatedPage(profile, transport, courseViewUrl);
  const sesskey = extractSesskey(courseHtml);
  if (!sesskey) {
    throw new Error('No se pudo obtener el token de sesión (sesskey) del curso en Moodle.');
  }

  const isEditMode = draft.sectionMode === 'edit';
  let targetSection:
    | { id?: number; section: number; name: string; visible: boolean }
    | undefined;

  if (!isEditMode) {
    const beforeSections = await moodleClient.getCourseSections(draft.courseId);
    const beforeNums = new Set(beforeSections.map((s) => s.section));

    await transport.request({
      sessionKey: profile.id,
      url: `${baseUrl}/course/changenumsections.php`,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        courseid: String(draft.courseId),
        increase: '1',
        insertsection: '0',
        sesskey,
      }).toString(),
    });

    const afterSections = await moodleClient.getCourseSections(draft.courseId);
    targetSection =
      afterSections.find((s) => !beforeNums.has(s.section)) ||
      (afterSections.length > beforeSections.length
        ? afterSections[afterSections.length - 1]
        : undefined);

    if (!targetSection) {
      throw new Error(
        'Moodle no permitió añadir una nueva sección automáticamente (comprueba el formato del curso y tus permisos de edición).'
      );
    }
  } else {
    const currentSections = await moodleClient.getCourseSections(draft.courseId);
    targetSection = currentSections.find((s) => s.section === draft.section);
    if (!targetSection) {
      throw new Error(`No se encontró la sección ${draft.section} en el curso.`);
    }
  }

  // Configurar título personalizado y resumen HTML vía /course/editsection.php?id=...
  // Si es solo un cambio de visibilidad (keepDefaultTitle sin resumen), evitamos abrir editsection.php.
  const shouldEditSectionForm =
    typeof targetSection.id === 'number' &&
    (!isEditMode || !draft.keepDefaultTitle || Boolean(draft.introHtml?.trim()));

  if (shouldEditSectionForm && typeof targetSection.id === 'number') {
    const editSectionUrl = `${baseUrl}/course/editsection.php?id=${targetSection.id}`;
    const editHtml = await fetchAuthenticatedPage(profile, transport, editSectionUrl);
    const parsed = parseMoodleModEditForm(editHtml, `${baseUrl}/course/editsection.php`);
    let effectiveDraft = draft;
    if (hasVisualBlocks(effectiveDraft.introHtml)) {
      const rendered = await renderVisualBlocksToHtml(effectiveDraft.introHtml);
      effectiveDraft = { ...effectiveDraft, introHtml: rendered.html };
    }
    if (effectiveDraft.introHtml?.includes('data:image/')) {
      const summaryItemId = extractEditorDraftItemId(parsed.fields, 'summary_editor', editHtml);
      const formSesskey = parsed.fields.sesskey || extractSesskey(editHtml) || sesskey;
      if (summaryItemId && formSesskey) {
        const uploaded = await replaceEmbeddedDataImagesWithDraftUrls({
          html: effectiveDraft.introHtml,
          baseUrl,
          sessionKey: profile.id,
          transport,
          sesskey: formSesskey,
          itemId: summaryItemId,
          formHtml: editHtml,
        });
        effectiveDraft = { ...effectiveDraft, introHtml: uploaded.html };
      }
    }
    const payloadFields = applySectionFields(parsed.fields, effectiveDraft);
    const postAction = new URL(parsed.action, editSectionUrl).toString();

    const postRes = await transport.request({
      sessionKey: profile.id,
      url: postAction,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(payloadFields).toString(),
    });

    assertMoodlePostSucceeded(postRes, /\/course\/editsection\.php/i, 'guardar la sección');
  }

  // Ajustar visibilidad (la sección 0 / General no se puede ocultar en Moodle)
  if (targetSection.section > 0 && targetSection.visible !== draft.visible) {
    const visParam = draft.visible ? 'show' : 'hide';
    await transport.request({
      sessionKey: profile.id,
      url: `${baseUrl}/course/view.php?id=${draft.courseId}&${visParam}=${targetSection.section}&sesskey=${encodeURIComponent(sesskey)}`,
      method: 'GET',
    });
  }

  // Verificación post-creación vía REST core_course_get_contents
  let verified = false;
  try {
    const verifiedSections = await moodleClient.getCourseSections(draft.courseId);
    const found = verifiedSections.find((s) => s.section === targetSection!.section);
    if (found) {
      const titleMatches =
        Boolean(draft.keepDefaultTitle) ||
        found.name.trim().toLowerCase() === draft.title.trim().toLowerCase();
      const visibilityMatches =
        targetSection.section === 0 || found.visible === draft.visible;
      verified = titleMatches && visibilityMatches;
    }
  } catch {
    // fallback silencioso
  }

  return {
    sectionNumber: targetSection.section,
    url: `${baseUrl}/course/view.php?id=${draft.courseId}#section-${targetSection.section}`,
    verified,
  };
}

function resolveModName(
  kind: Exclude<PendingContentPublish['kind'], 'section' | 'grade_category' | 'course_settings'>
): string {
  switch (kind) {
    case 'assignment':
      return 'assign';
    case 'page':
      return 'page';
    case 'url':
      return 'url';
    case 'forum':
      return 'forum';
    case 'label':
      return 'label';
    case 'quiz':
      return 'quiz';
    case 'file':
      return 'resource';
  }
}

function applyModuleFields(
  baseFields: Record<string, string>,
  draft: PendingContentPublish,
  formHtml?: string
): Record<string, string> {
  switch (draft.kind) {
    case 'assignment':
      return applyAssignmentFields(baseFields, draft, formHtml);
    case 'page':
      return applyPageFields(baseFields, draft);
    case 'url':
      return applyUrlFields(baseFields, draft);
    case 'forum':
      return applyForumFields(baseFields, draft);
    case 'label':
      return applyLabelFields(baseFields, draft);
    case 'quiz':
      return applyQuizFields(baseFields, draft, formHtml);
    case 'file':
      return applyResourceFields(baseFields, draft);
    default:
      return applyPageFields(baseFields, draft);
  }
}

/**
 * Crea una Tarea (`mod_assign`), Página (`mod_page`), Cuestionario (`mod_quiz` + GIFT),
 * Enlace (`mod_url`), Foro (`mod_forum`), Etiqueta (`mod_label`), Sección o Categoría
 * de calificación en Moodle enviando el formulario real parseado dinámicamente.
 */
export async function publishMoodleContentDraft(
  profile: MoodleProfile,
  moodleClient: MoodleClient,
  draft: PendingContentPublish,
  transport: MoodleWebTransport = createMoodleWebTransport()
): Promise<PublishMoodleContentResult> {
  if (draft.kind === 'section') {
    return publishMoodleSectionDraft(profile, moodleClient, draft, transport);
  }

  if (draft.kind === 'grade_category') {
    return publishMoodleGradeCategoryDraft({
      profile,
      draft,
      transport,
      auth: {
        fetchAuthenticatedPage: (url) => fetchAuthenticatedPage(profile, transport, url),
        assertPostSucceeded: assertMoodlePostSucceeded,
      },
    });
  }

  if (draft.kind === 'course_settings') {
    return publishMoodleCourseSettingsDraft({
      profile,
      draft,
      transport,
      auth: {
        fetchAuthenticatedPage: (url) => fetchAuthenticatedPage(profile, transport, url),
        assertPostSucceeded: assertMoodlePostSucceeded,
      },
    });
  }

  if (draft.kind === 'quiz' && draft.targetQuizCmid) {
    const giftText = draft.giftText?.trim() || '';
    if (!giftText) {
      throw new Error('Debes indicar preguntas en formato GIFT para añadirlas al cuestionario existente.');
    }
    const baseUrl = normalizeBaseUrl(profile.baseUrl);
    const imported = await importGiftQuestionsToQuiz({
      profile,
      courseId: draft.courseId,
      quizCmid: draft.targetQuizCmid,
      quizTitle: draft.title || `Cuestionario ${draft.targetQuizCmid}`,
      giftText,
      transport,
      auth: {
        fetchAuthenticatedPage: (url) => fetchAuthenticatedPage(profile, transport, url),
        assertPostSucceeded: assertMoodlePostSucceeded,
      },
    });
    return {
      cmid: draft.targetQuizCmid,
      importedQuestionsCount: imported.importedCount,
      url: `${baseUrl}/mod/quiz/edit.php?cmid=${draft.targetQuizCmid}`,
      verified: true,
    };
  }

  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  const modName = resolveModName(draft.kind);

  // Para mod_label (cuyo nombre genera Moodle a partir del HTML), registramos los IDs previos
  let beforeModIds: Set<number> | null = null;
  if (modName === 'label') {
    try {
      const beforeSections = await moodleClient.getCourseSections(draft.courseId);
      beforeModIds = new Set(
        beforeSections.flatMap((s) => s.modules).filter((m) => m.modname === 'label').map((m) => m.id)
      );
    } catch {
      beforeModIds = null;
    }
  }

  const editUrl = `${baseUrl}/course/modedit.php?add=${modName}&type=&course=${draft.courseId}&section=${draft.section}&return=0&sr=0`;
  const formHtml = await fetchAuthenticatedPage(profile, transport, editUrl);

  const parsed = parseMoodleModEditForm(formHtml, `${baseUrl}/course/modedit.php`);

  // Para mod_resource, subir el archivo al área draft `files` antes de enviar modedit.php
  if (draft.kind === 'file') {
    const draftItemId = parsed.fields.files;
    const sesskey = parsed.fields.sesskey || extractSesskey(formHtml);
    const fileName = (draft.fileName || `${draft.title.trim().replace(/\s+/g, '_')}.txt`).trim();
    const fileContent = draft.fileContent ?? '';
    if (!draftItemId || !sesskey) {
      throw new Error('No se pudo obtener el área draft (files/sesskey) del formulario de archivo.');
    }
    if (!fileContent.trim()) {
      throw new Error('El contenido del archivo está vacío.');
    }
    await uploadDraftTextFile({
      baseUrl,
      sessionKey: profile.id,
      transport,
      sesskey,
      itemId: draftItemId,
      repoId: extractUploadRepoId(formHtml),
      clientId: extractClientId(formHtml),
      env: 'filemanager',
      fileName,
      content: fileContent,
    });
  }

  // Renderizar bloques visuales cercados (```mermaid, ```scratchblocks, ```microbit, ```svg) a PNG
  let effectiveDraft = draft;
  if (hasVisualBlocks(effectiveDraft.introHtml)) {
    const renderedIntro = await renderVisualBlocksToHtml(effectiveDraft.introHtml);
    effectiveDraft = { ...effectiveDraft, introHtml: renderedIntro.html };
  }
  if (effectiveDraft.kind === 'page' && hasVisualBlocks(effectiveDraft.pageHtml)) {
    const renderedPage = await renderVisualBlocksToHtml(effectiveDraft.pageHtml!);
    effectiveDraft = { ...effectiveDraft, pageHtml: renderedPage.html };
  }

  // Subir imágenes embebidas (data:image/...;base64,...) a las áreas draft del editor
  const formSesskey = parsed.fields.sesskey || extractSesskey(formHtml);
  if (effectiveDraft.introHtml?.includes('data:image/')) {
    const introItemId = extractEditorDraftItemId(parsed.fields, 'introeditor', formHtml);
    if (!introItemId || !formSesskey) {
      throw new Error(
        'No se pudo obtener el área draft (introeditor[itemid]/sesskey) para subir las imágenes de la descripción.'
      );
    }
    const uploadedIntro = await replaceEmbeddedDataImagesWithDraftUrls({
      html: effectiveDraft.introHtml,
      baseUrl,
      sessionKey: profile.id,
      transport,
      sesskey: formSesskey,
      itemId: introItemId,
      formHtml,
    });
    effectiveDraft = { ...effectiveDraft, introHtml: uploadedIntro.html };
  }
  if (effectiveDraft.kind === 'page' && effectiveDraft.pageHtml?.includes('data:image/')) {
    const pageItemId = extractEditorDraftItemId(parsed.fields, 'page', formHtml);
    if (!pageItemId || !formSesskey) {
      throw new Error(
        'No se pudo obtener el área draft (page[itemid]/sesskey) para subir las imágenes de la página.'
      );
    }
    const uploadedPage = await replaceEmbeddedDataImagesWithDraftUrls({
      html: effectiveDraft.pageHtml,
      baseUrl,
      sessionKey: profile.id,
      transport,
      sesskey: formSesskey,
      itemId: pageItemId,
      formHtml,
    });
    effectiveDraft = { ...effectiveDraft, pageHtml: uploadedPage.html };
  }

  const payloadFields = applyModuleFields(parsed.fields, effectiveDraft, formHtml);

  const postAction = new URL(parsed.action, editUrl).toString();
  const postRes = await transport.request({
    sessionKey: profile.id,
    url: postAction,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(payloadFields).toString(),
  });

  assertMoodlePostSucceeded(postRes, /\/course\/modedit\.php/i, 'crear el contenido');

  // Verificación post-creación vía REST core_course_get_contents
  let restVerificationRan = false;
  try {
    const sections = await moodleClient.getCourseSections(draft.courseId);
    restVerificationRan = true;
    const targetSec = sections.find((s) => s.section === draft.section);
    const matchesModule = (m: { id: number; modname: string; name: string }) => {
      if (m.modname !== modName) return false;
      if (modName === 'label' && beforeModIds) {
        return !beforeModIds.has(m.id);
      }
      return m.name.trim().toLowerCase() === draft.title.trim().toLowerCase();
    };

    const inTarget = (targetSec?.modules || []).filter(matchesModule);
    const created =
      inTarget[inTarget.length - 1] ||
      sections.flatMap((s) => s.modules).filter(matchesModule).pop();

    if (created) {
      let importedQuestionsCount: number | undefined;
      if (draft.kind === 'quiz' && draft.giftText?.trim()) {
        const imported = await importGiftQuestionsToQuiz({
          profile,
          courseId: draft.courseId,
          quizCmid: created.id,
          quizTitle: draft.title,
          giftText: draft.giftText,
          transport,
          auth: {
            fetchAuthenticatedPage: (url) => fetchAuthenticatedPage(profile, transport, url),
            assertPostSucceeded: assertMoodlePostSucceeded,
          },
        });
        importedQuestionsCount = imported.importedCount;
      }

      return {
        cmid: created.id,
        ...(importedQuestionsCount !== undefined ? { importedQuestionsCount } : {}),
        url:
          created.url ||
          (modName === 'label'
            ? `${baseUrl}/course/view.php?id=${draft.courseId}#section-${draft.section}`
            : `${baseUrl}/mod/${modName}/view.php?id=${created.id}`),
        verified: true,
      };
    }
  } catch (err) {
    if (draft.kind === 'quiz' && draft.giftText?.trim() && restVerificationRan) {
      throw err;
    }
    // Si falla la verificación REST, devolvemos el enlace al curso sin afirmar verificación
  }

  if (restVerificationRan) {
    const diag = formatPostDiagnostic(postRes);
    const msg = `Moodle aceptó el envío pero el contenido no aparece en el curso tras verificar por API (${diag}).`;
    recordDiagnostic('error', 'moodle', msg);
    throw new Error(msg);
  }

  return {
    url: `${baseUrl}/course/view.php?id=${draft.courseId}#section-${draft.section}`,
    verified: false,
  };
}

export async function inspectMoodleQuizQuestions(
  profile: MoodleProfile,
  cmid: number,
  customTransport?: MoodleWebTransport
): Promise<QuizQuestionsInspection> {
  const transport = customTransport ?? createMoodleWebTransport();
  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  const editUrl = `${baseUrl}/mod/quiz/edit.php?cmid=${cmid}`;
  const html = await fetchAuthenticatedPage(profile, transport, editUrl);
  const parsed = parseQuizEditQuestionsHtml(html);
  return {
    ...parsed,
    editUrl,
  };
}

export async function fetchMoodleGradebookTreeHtml(
  profile: MoodleProfile,
  courseId: number,
  customTransport?: MoodleWebTransport
): Promise<string> {
  const transport = customTransport ?? createMoodleWebTransport();
  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  const treeUrl = `${baseUrl}/grade/edit/tree/index.php?id=${courseId}`;
  return fetchAuthenticatedPage(profile, transport, treeUrl);
}

export function resetMoodleWebSessionCache(): void {
  activeSessions.clear();
}
