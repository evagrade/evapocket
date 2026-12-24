import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'module';
import { MoodleClient } from '../MoodleClient';
import {
  inspectMoodleQuizQuestions,
  publishMoodleContentDraft,
  resetMoodleWebSessionCache,
} from './MoodleWebAuthoring';
import { buildCourseBlueprintInMoodle } from './CourseBuilderService';
import type { PendingCourseBlueprint } from '../../../types/courseBlueprint';
import type { MoodleWebTransport } from './MoodleWebTransport';
import type { MoodleProfile } from '../../../types/moodle';

const require = createRequire(import.meta.url);
const {
  moodleWebRequest,
  clearMoodleWebSession,
} = require('../../../../electron/moodleWebSession.cjs') as {
  moodleWebRequest: (params: {
    sessionKey: string;
    url: string;
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
  }) => Promise<{ status: number; url: string; body: string; redirected: boolean }>;
  clearMoodleWebSession: (sessionKey?: string) => void;
};

const MOODLE_URL = (process.env.MOODLE_INTEGRATION_URL || '').trim().replace(/\/+$/, '');
const USERNAME = process.env.MOODLE_INTEGRATION_USER || 'teacher';
const PASSWORD = process.env.MOODLE_INTEGRATION_PASS || 'Teacher123!';

const realTransport: MoodleWebTransport = {
  request: (params) => moodleWebRequest(params),
  clearSession: async (sessionKey) => {
    clearMoodleWebSession(sessionKey);
  },
};

describe.skipIf(!MOODLE_URL)('MoodleAuthoring integración real (moodle-docker)', () => {
  let profile: MoodleProfile;
  let client: MoodleClient;
  let topicsCourseId: number;
  let weeksCourseId: number;
  const runSuffix = String(Date.now()).slice(-6);

  beforeAll(async () => {
    // Evitar que resolveApiUrl reescriba a /api-proxy en jsdom
    (window as unknown as { evapocketDesktop?: { isElectron: boolean } }).evapocketDesktop = {
      isElectron: true,
    };

    resetMoodleWebSessionCache();

    const tokenRes = await fetch(
      `${MOODLE_URL}/login/token.php?username=${encodeURIComponent(USERNAME)}&password=${encodeURIComponent(PASSWORD)}&service=moodle_mobile_app`
    );
    const tokenJson = (await tokenRes.json()) as { token?: string; error?: string };
    if (!tokenJson.token) {
      throw new Error(`No se pudo obtener token REST de ${MOODLE_URL}: ${tokenJson.error || 'sin token'}`);
    }

    profile = {
      id: `integration-${runSuffix}`,
      name: 'Moodle Local Integration',
      baseUrl: MOODLE_URL,
      authType: 'credentials',
      credentials: {
        username: USERNAME,
        password: PASSWORD,
        token: tokenJson.token,
      },
    };
    client = new MoodleClient(profile);

    const courses = await client.getCourses();
    const topics = courses.find((c) => c.shortname === 'EVAPOCKET_TOPICS');
    const weeks = courses.find((c) => c.shortname === 'EVAPOCKET_WEEKS');
    if (!topics || !weeks) {
      throw new Error('Faltan los cursos EVAPOCKET_TOPICS y/o EVAPOCKET_WEEKS en Moodle local');
    }
    topicsCourseId = topics.id;
    weeksCourseId = weeks.id;
  }, 30000);

  it('crea una nueva sección oculta con título personalizado y resumen HTML en el curso de temas', async () => {
    const title = `Unidad Integración ${runSuffix}`;
    const res = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `sec-create-${runSuffix}`,
        kind: 'section',
        sectionMode: 'create',
        courseId: topicsCourseId,
        section: 99,
        title,
        introHtml: '<p>Resumen generado por test de integración</p>',
        visible: false,
        status: 'pending',
      },
      realTransport
    );

    expect(res.verified).toBe(true);
    expect(res.sectionNumber).toBeGreaterThanOrEqual(1);

    const sections = await client.getCourseSections(topicsCourseId);
    const created = sections.find((s) => s.section === res.sectionNumber);
    expect(created?.name).toBe(title);
    expect(created?.visible).toBe(false);
  }, 30000);

  it('oculta y vuelve a mostrar una semana en formato weeks conservando su título automático', async () => {
    const before = await client.getCourseSections(weeksCourseId);
    const week1 = before.find((s) => s.section === 1);
    expect(week1).toBeDefined();
    const originalTitle = week1!.name;

    const hideRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `week-hide-${runSuffix}`,
        kind: 'section',
        sectionMode: 'edit',
        keepDefaultTitle: true,
        courseId: weeksCourseId,
        section: 1,
        title: originalTitle,
        introHtml: '',
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(hideRes.verified).toBe(true);

    const afterHide = await client.getCourseSections(weeksCourseId);
    expect(afterHide.find((s) => s.section === 1)?.visible).toBe(false);
    expect(afterHide.find((s) => s.section === 1)?.name).toBe(originalTitle);

    const showRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `week-show-${runSuffix}`,
        kind: 'section',
        sectionMode: 'edit',
        keepDefaultTitle: true,
        courseId: weeksCourseId,
        section: 1,
        title: originalTitle,
        introHtml: '',
        visible: true,
        status: 'pending',
      },
      realTransport
    );
    expect(showRes.verified).toBe(true);

    const afterShow = await client.getCourseSections(weeksCourseId);
    expect(afterShow.find((s) => s.section === 1)?.visible).toBe(true);
    expect(afterShow.find((s) => s.section === 1)?.name).toBe(originalTitle);
  }, 30000);

  it('crea y verifica página, tarea, enlace (URL), foro y etiqueta (label) en Moodle real', async () => {
    const pageRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `page-${runSuffix}`,
        kind: 'page',
        courseId: topicsCourseId,
        section: 1,
        title: `Página Test ${runSuffix}`,
        introHtml: '<p>Intro página</p>',
        pageHtml: '<h3>Contenido HTML5</h3><p>Texto de prueba.</p>',
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(pageRes.verified).toBe(true);
    expect(pageRes.cmid).toBeGreaterThan(0);

    const assignRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `assign-${runSuffix}`,
        kind: 'assignment',
        courseId: topicsCourseId,
        section: 1,
        title: `Tarea Test ${runSuffix}`,
        introHtml: '<p>Entrega tu práctica en PDF.</p>',
        dueDateIso: '2026-12-30T23:55',
        maxGrade: 10,
        submissionTypes: { file: true, onlineText: true },
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(assignRes.verified).toBe(true);
    expect(assignRes.cmid).toBeGreaterThan(0);

    const urlRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `url-${runSuffix}`,
        kind: 'url',
        courseId: topicsCourseId,
        section: 1,
        title: `Enlace MDN ${runSuffix}`,
        externalUrl: 'https://developer.mozilla.org/es/',
        introHtml: '<p>Documentación oficial</p>',
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(urlRes.verified).toBe(true);
    expect(urlRes.cmid).toBeGreaterThan(0);

    const forumRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `forum-${runSuffix}`,
        kind: 'forum',
        courseId: topicsCourseId,
        section: 1,
        title: `Foro Dudas ${runSuffix}`,
        forumType: 'qanda',
        introHtml: '<p>Plantea aquí tus dudas</p>',
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(forumRes.verified).toBe(true);
    expect(forumRes.cmid).toBeGreaterThan(0);

    const labelRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `label-${runSuffix}`,
        kind: 'label',
        courseId: topicsCourseId,
        section: 1,
        title: 'Objetivos',
        introHtml: `<div class="alert alert-info">Objetivos integración ${runSuffix}</div>`,
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(labelRes.verified).toBe(true);
    expect(labelRes.cmid).toBeGreaterThan(0);
  }, 60000);

  it('construye un plan multi-sección por lotes y al re-ejecutarlo garantiza 100% idempotencia sin duplicados', async () => {
    const blueprint: PendingCourseBlueprint = {
      id: `bp-int-${runSuffix}`,
      courseId: topicsCourseId,
      courseName: 'Curso Prueba Temas',
      title: `Plan Integración ${runSuffix}`,
      courseFormat: 'topics',
      defaultVisible: false,
      status: 'pending',
      sections: [
        {
          tempId: 's1',
          mode: 'create',
          title: `Bloque Lote A ${runSuffix}`,
          summaryHtml: '<p>Resumen bloque A</p>',
          visible: false,
          enabled: true,
          items: [
            {
              tempId: 's1-i1',
              kind: 'page',
              title: `Guía Lote A ${runSuffix}`,
              brief: 'Contenidos introductorios del bloque A',
              visible: false,
              enabled: true,
            },
            {
              tempId: 's1-i2',
              kind: 'assignment',
              title: `Práctica Lote A ${runSuffix}`,
              brief: 'Entrega el ejercicio del bloque A',
              maxGrade: 10,
              visible: false,
              enabled: true,
            },
          ],
        },
        {
          tempId: 's2',
          mode: 'create',
          title: `Bloque Lote B ${runSuffix}`,
          visible: false,
          enabled: true,
          items: [
            {
              tempId: 's2-i1',
              kind: 'url',
              title: `Recurso MDN ${runSuffix}`,
              brief: 'Documentación de apoyo',
              externalUrl: 'https://developer.mozilla.org/',
              visible: false,
              enabled: true,
            },
            {
              tempId: 's2-i2',
              kind: 'forum',
              title: `Foro Lote B ${runSuffix}`,
              brief: 'Resuelve tus dudas aquí',
              forumType: 'general',
              visible: false,
              enabled: true,
            },
          ],
        },
      ],
    };

    // 1ª ejecución: crea 2 secciones + 4 elementos = 6 creados, 0 omitidos, 0 fallidos
    const firstRun = await buildCourseBlueprintInMoodle(profile, client, blueprint, {
      transport: realTransport,
    });
    expect(firstRun.status).toBe('completed');
    expect(firstRun.createdCount).toBe(6);
    expect(firstRun.skippedCount).toBe(0);
    expect(firstRun.failedCount).toBe(0);

    // 2ª ejecución idéntica: 0 creados, 6 omitidos por idempotencia, 0 fallidos
    const secondRun = await buildCourseBlueprintInMoodle(profile, client, blueprint, {
      transport: realTransport,
    });
    expect(secondRun.status).toBe('completed');
    expect(secondRun.createdCount).toBe(0);
    expect(secondRun.skippedCount).toBe(6);
    expect(secondRun.failedCount).toBe(0);
  }, 90000);

  it('crea una categoría de calificación y un cuestionario (mod_quiz) con preguntas GIFT importadas en Moodle real', async () => {
    const catName = `Cat Evaluación ${runSuffix}`;
    const catRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `cat-${runSuffix}`,
        kind: 'grade_category',
        courseId: topicsCourseId,
        section: 0,
        title: catName,
        introHtml: '',
        categoryWeight: 40,
        visible: true,
        status: 'pending',
      },
      realTransport
    );
    expect(catRes.verified).toBe(true);

    const giftText = [
      '::P1:: ¿HTML5 es un lenguaje de marcado? {TRUE}',
      '::P2:: ¿Qué etiqueta crea un enlace? { =<a> ~<div> ~<p> }',
      '::P3:: Siglas de Cascading Style Sheets: { =CSS =css }',
    ].join('\n\n');

    const quizRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `quiz-${runSuffix}`,
        kind: 'quiz',
        courseId: topicsCourseId,
        section: 1,
        title: `Quiz GIFT ${runSuffix}`,
        introHtml: '<p>Cuestionario de repaso autoevaluable</p>',
        giftText,
        maxGrade: 10,
        quizAttempts: 2,
        gradeCategory: catName,
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(quizRes.verified).toBe(true);
    expect(quizRes.cmid).toBeGreaterThan(0);
    expect(quizRes.importedQuestionsCount).toBe(3);

    // Verificar en /mod/quiz/edit.php que las 3 preguntas realmente están vinculadas al cuestionario
    const inspectedQuiz = await inspectMoodleQuizQuestions(profile, quizRes.cmid!, realTransport);
    expect(inspectedQuiz.isEmpty).toBe(false);
    expect(inspectedQuiz.questionCount).toBe(3);

    // Crear un cuestionario vacío, verificar isEmpty=true y luego inyectar 2 preguntas GIFT con targetQuizCmid
    const emptyQuizRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `quiz-empty-${runSuffix}`,
        kind: 'quiz',
        courseId: topicsCourseId,
        section: 1,
        title: `Quiz Vacío ${runSuffix}`,
        introHtml: '<p>Cuestionario inicialmente vacío</p>',
        maxGrade: 10,
        quizAttempts: 0,
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(emptyQuizRes.verified).toBe(true);
    expect(emptyQuizRes.cmid).toBeGreaterThan(0);

    const beforeInject = await inspectMoodleQuizQuestions(profile, emptyQuizRes.cmid!, realTransport);
    expect(beforeInject.isEmpty).toBe(true);
    expect(beforeInject.questionCount).toBe(0);

    const injectRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `quiz-inject-${runSuffix}`,
        kind: 'quiz',
        courseId: topicsCourseId,
        section: 1,
        title: `Quiz Vacío ${runSuffix}`,
        introHtml: '',
        targetQuizCmid: emptyQuizRes.cmid!,
        giftText: [
          '::Extra1:: ¿CSS sirve para dar estilo? {TRUE}',
          '::Extra2:: Etiqueta de párrafo en HTML: { =<p> ~<div> }',
        ].join('\n\n'),
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(injectRes.verified).toBe(true);
    expect(injectRes.importedQuestionsCount).toBe(2);

    const afterInject = await inspectMoodleQuizQuestions(profile, emptyQuizRes.cmid!, realTransport);
    expect(afterInject.isEmpty).toBe(false);
    expect(afterInject.questionCount).toBe(2);
  }, 90000);

  it('sube un archivo descargable (mod_resource) y actualiza ajustes del curso en Moodle real', async () => {
    const fileRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `file-${runSuffix}`,
        kind: 'file',
        courseId: topicsCourseId,
        section: 1,
        title: `Plantilla Python ${runSuffix}`,
        introHtml: '<p>Descarga esta plantilla base para la práctica.</p>',
        fileName: `plantilla_${runSuffix}.py`,
        fileContent: '# Plantilla EvaPocket\ndef saludar(nombre):\n    return f"Hola, {nombre}"\n',
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(fileRes.verified).toBe(true);
    expect(fileRes.cmid).toBeGreaterThan(0);

    const settingsRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `settings-${runSuffix}`,
        kind: 'course_settings',
        courseId: topicsCourseId,
        section: 0,
        title: 'Curso Prueba Temas',
        introHtml: '',
        courseFormat: 'topics',
        courseStartDateIso: '2026-09-07T08:00',
        visible: true,
        status: 'pending',
      },
      realTransport
    );
    expect(settingsRes.verified).toBe(true);
  }, 60000);

  it('sube una imagen PNG embebida (data URI) al área draft de una página y Moodle la persiste en pluginfile.php', async () => {
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const pageRes = await publishMoodleContentDraft(
      profile,
      client,
      {
        id: `page-img-${runSuffix}`,
        kind: 'page',
        courseId: topicsCourseId,
        section: 1,
        title: `Página Imagen Draft ${runSuffix}`,
        introHtml: '<p>Página con imagen binaria embebida</p>',
        pageHtml: `<h3>Esquema</h3><figure><img src="data:image/png;base64,${tinyPngBase64}" alt="Pixel de prueba"></figure>`,
        visible: false,
        status: 'pending',
      },
      realTransport
    );
    expect(pageRes.verified).toBe(true);
    expect(pageRes.cmid).toBeGreaterThan(0);

    const viewRes = await realTransport.request({
      sessionKey: profile.id,
      url: `${MOODLE_URL}/mod/page/view.php?id=${pageRes.cmid}`,
      method: 'GET',
    });
    expect(viewRes.status).toBe(200);
    expect(viewRes.body).toMatch(/pluginfile\.php\/\d+\/mod_page\/content\/\d+\/evapocket-img-/);
    expect(viewRes.body).not.toContain('data:image/png');
  }, 60000);
});
