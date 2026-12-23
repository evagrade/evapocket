import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  publishMoodleContentDraft,
  resetMoodleWebSessionCache,
} from './MoodleWebAuthoring';
import type { MoodleWebTransport } from './MoodleWebTransport';
import type { MoodleProfile } from '../../../types/moodle';
import type { PendingContentPublish } from '../../../types/conversation';
import { MoodleClient } from '../MoodleClient';

const sampleProfile: MoodleProfile = {
  id: 'prof-1',
  name: 'Moodle Test',
  baseUrl: 'https://moodle.test',
  authType: 'credentials',
  credentials: { username: 'teacher', password: 'secret', token: 'tok' },
};

const MODEDIT_FORM_HTML = `
<html><body>
<form id="mform1" action="https://moodle.test/course/modedit.php" method="post">
  <input type="hidden" name="course" value="10" />
  <input type="hidden" name="section" value="2" />
  <input type="hidden" name="sesskey" value="sk_live_1" />
  <input type="hidden" name="modulename" value="assign" />
  <input type="text" name="name" value="" />
  <textarea name="introeditor[text]"></textarea>
  <select name="visible"><option value="1" selected>1</option><option value="0">0</option></select>
</form>
</body></html>
`;

describe('MoodleWebAuthoring', () => {
  beforeEach(() => {
    resetMoodleWebSessionCache();
  });

  it('inicia sesión web, envía modedit.php y verifica la creación vía core_course_get_contents', async () => {
    const moodleClient = new MoodleClient(sampleProfile);
    vi.spyOn(moodleClient, 'getCourseSections').mockResolvedValue([
      {
        section: 2,
        name: 'Semana 2',
        visible: true,
        modules: [
          {
            id: 777,
            name: 'Reto Bucles',
            modname: 'assign',
            url: 'https://moodle.test/mod/assign/view.php?id=777',
          },
        ],
      },
    ]);

    let postedBody = '';
    const transport: MoodleWebTransport = {
      clearSession: vi.fn().mockResolvedValue(undefined),
      request: vi.fn().mockImplementation(async (params) => {
        if (params.url.includes('/login/index.php') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: '<input type="hidden" name="logintoken" value="lt_1" />',
            redirected: false,
          };
        }
        if (params.url.includes('/login/index.php') && params.method === 'POST') {
          return {
            status: 200,
            url: 'https://moodle.test/my/',
            body: 'M.cfg = {"sesskey":"sk_live_1"};',
            redirected: true,
          };
        }
        if (params.url.includes('/course/modedit.php') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: MODEDIT_FORM_HTML,
            redirected: false,
          };
        }
        if (params.url.includes('/course/modedit.php') && params.method === 'POST') {
          postedBody = params.body || '';
          return {
            status: 200,
            url: 'https://moodle.test/course/view.php?id=10',
            body: '<html>Curso</html>',
            redirected: true,
          };
        }
        throw new Error(`Unexpected URL: ${params.url}`);
      }),
    };

    const draft: PendingContentPublish = {
      id: 'draft-assign-1',
      kind: 'assignment',
      courseId: 10,
      section: 2,
      title: 'Reto Bucles',
      introHtml: '<p>Resuelve el reto</p>',
      dueDateIso: '2026-12-30T23:59',
      maxGrade: 10,
      submissionTypes: { file: true, onlineText: false },
      visible: false,
      status: 'pending',
    };

    const result = await publishMoodleContentDraft(sampleProfile, moodleClient, draft, transport);

    expect(result).toEqual({
      cmid: 777,
      url: 'https://moodle.test/mod/assign/view.php?id=777',
      verified: true,
    });
    const sent = new URLSearchParams(postedBody);
    expect(sent.get('name')).toBe('Reto Bucles');
    expect(sent.get('visible')).toBe('0');
    expect(sent.get('sesskey')).toBe('sk_live_1');
    expect(sent.get('duedate[enabled]')).toBe('1');
  });

  it('devuelve un error claro cuando el perfil no tiene usuario y contraseña (solo token/SSO)', async () => {
    const tokenOnlyProfile: MoodleProfile = {
      id: 'prof-sso',
      name: 'Moodle SSO',
      baseUrl: 'https://moodle.sso',
      authType: 'token',
      credentials: { token: 'tok' },
    };
    const moodleClient = new MoodleClient(tokenOnlyProfile);
    const transport: MoodleWebTransport = {
      clearSession: vi.fn().mockResolvedValue(undefined),
      request: vi.fn(),
    };

    const draft: PendingContentPublish = {
      id: 'draft-page-1',
      kind: 'page',
      courseId: 10,
      section: 1,
      title: 'Guía',
      introHtml: '',
      pageHtml: '<p>Hola</p>',
      visible: false,
      status: 'pending',
    };

    await expect(
      publishMoodleContentDraft(tokenOnlyProfile, moodleClient, draft, transport)
    ).rejects.toThrow(/usuario y contraseña/i);
  });

  it('crea una nueva sección con changenumsections.php, edita su título en editsection.php y la oculta', async () => {
    const moodleClient = new MoodleClient(sampleProfile);
    const getSectionsSpy = vi
      .spyOn(moodleClient, 'getCourseSections')
      .mockResolvedValueOnce([
        { id: 100, section: 0, name: 'General', visible: true, modules: [] },
        { id: 101, section: 1, name: 'Tema 1', visible: true, modules: [] },
      ])
      .mockResolvedValueOnce([
        { id: 100, section: 0, name: 'General', visible: true, modules: [] },
        { id: 101, section: 1, name: 'Tema 1', visible: true, modules: [] },
        { id: 102, section: 2, name: 'Tema 2', visible: true, modules: [] },
      ])
      .mockResolvedValueOnce([
        { id: 100, section: 0, name: 'General', visible: true, modules: [] },
        { id: 101, section: 1, name: 'Tema 1', visible: true, modules: [] },
        { id: 102, section: 2, name: 'Unidad 2: HTML5', visible: false, modules: [] },
      ]);

    const requests: Array<{ method: string; url: string; body?: string }> = [];
    const transport: MoodleWebTransport = {
      clearSession: vi.fn().mockResolvedValue(undefined),
      request: vi.fn().mockImplementation(async (params) => {
        requests.push({ method: params.method, url: params.url, body: params.body });
        if (params.url.includes('/login/index.php') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: '<input type="hidden" name="logintoken" value="lt_1" />',
            redirected: false,
          };
        }
        if (params.url.includes('/login/index.php') && params.method === 'POST') {
          return {
            status: 200,
            url: 'https://moodle.test/my/',
            body: 'M.cfg = {"sesskey":"sk_sec_live"};',
            redirected: true,
          };
        }
        if (params.url.includes('/course/view.php?id=10') && !params.url.includes('hide=')) {
          return {
            status: 200,
            url: params.url,
            body: 'M.cfg = {"sesskey":"sk_sec_live"};',
            redirected: false,
          };
        }
        if (params.url.includes('/course/changenumsections.php')) {
          return {
            status: 200,
            url: 'https://moodle.test/course/view.php?id=10',
            body: '<html>OK</html>',
            redirected: true,
          };
        }
        if (params.url.includes('/course/editsection.php?id=102') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: `
              <form id="mform1" action="https://moodle.test/course/editsection.php" method="post">
                <input type="hidden" name="id" value="102" />
                <input type="hidden" name="sesskey" value="sk_sec_live" />
                <input type="checkbox" name="name[customize]" value="1" />
                <input type="text" name="name[value]" value="" />
                <textarea name="summary_editor[text]"></textarea>
              </form>
            `,
            redirected: false,
          };
        }
        if (params.url.includes('/course/editsection.php') && params.method === 'POST') {
          return {
            status: 200,
            url: 'https://moodle.test/course/view.php?id=10',
            body: '<html>Saved</html>',
            redirected: true,
          };
        }
        if (params.url.includes('hide=2')) {
          return {
            status: 200,
            url: 'https://moodle.test/course/view.php?id=10',
            body: '<html>Hidden</html>',
            redirected: true,
          };
        }
        throw new Error(`Unexpected request: ${params.method} ${params.url}`);
      }),
    };

    const draft: PendingContentPublish = {
      id: 'draft-sec-1',
      kind: 'section',
      sectionMode: 'create',
      courseId: 10,
      section: 2,
      title: 'Unidad 2: HTML5',
      introHtml: '<p>Contenidos de HTML5</p>',
      visible: false,
      status: 'pending',
    };

    const result = await publishMoodleContentDraft(sampleProfile, moodleClient, draft, transport);

    expect(result).toEqual({
      sectionNumber: 2,
      url: 'https://moodle.test/course/view.php?id=10#section-2',
      verified: true,
    });
    expect(getSectionsSpy).toHaveBeenCalledTimes(3);

    const changeReq = requests.find((r) => r.url.includes('changenumsections.php'));
    expect(changeReq?.method).toBe('POST');
    expect(new URLSearchParams(changeReq?.body).get('increase')).toBe('1');
    expect(new URLSearchParams(changeReq?.body).get('sesskey')).toBe('sk_sec_live');

    const editPost = requests.find(
      (r) => r.url.includes('editsection.php') && r.method === 'POST'
    );
    expect(new URLSearchParams(editPost?.body).get('name[customize]')).toBe('1');
    expect(new URLSearchParams(editPost?.body).get('name[value]')).toBe('Unidad 2: HTML5');
    expect(requests.some((r) => r.url.includes('hide=2'))).toBe(true);
  });

  it('lanza error con diagnóstico si Moodle redirige pero el contenido no aparece tras verificar vía REST', async () => {
    const moodleClient = new MoodleClient(sampleProfile);
    vi.spyOn(moodleClient, 'getCourseSections').mockResolvedValue([
      { id: 100, section: 0, name: 'General', visible: true, modules: [] },
    ]);

    const transport: MoodleWebTransport = {
      clearSession: vi.fn().mockResolvedValue(undefined),
      request: vi.fn().mockImplementation(async (params) => {
        if (params.url.includes('/login/index.php') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: '<input type="hidden" name="logintoken" value="lt_1" />',
            redirected: false,
          };
        }
        if (params.url.includes('/login/index.php') && params.method === 'POST') {
          return {
            status: 200,
            url: 'https://moodle.test/my/',
            body: 'M.cfg = {"sesskey":"sk_live_1"};',
            redirected: true,
          };
        }
        if (params.url.includes('/course/modedit.php') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: MODEDIT_FORM_HTML,
            redirected: false,
          };
        }
        if (params.url.includes('/course/modedit.php') && params.method === 'POST') {
          return {
            status: 200,
            url: 'https://moodle.test/course/view.php?id=10',
            body: '<html><head><title>Curso: Test</title></head><body>Curso</body></html>',
            redirected: true,
          };
        }
        throw new Error(`Unexpected URL: ${params.url}`);
      }),
    };

    const draft: PendingContentPublish = {
      id: 'draft-page-fail',
      kind: 'page',
      courseId: 10,
      section: 0,
      title: 'Guía fantasma',
      introHtml: '',
      pageHtml: '<p>Hola</p>',
      visible: false,
      status: 'pending',
    };

    await expect(
      publishMoodleContentDraft(sampleProfile, moodleClient, draft, transport)
    ).rejects.toThrow(/no aparece en el curso.*HTTP 200.*\/course\/view\.php\?id=10/i);
  });

  it('resuelve action="modedit.php" relativo manteniendo el subdirectorio del sabor (ej. /docent/course/modedit.php)', async () => {
    const aulesProfile: MoodleProfile = {
      id: 'prof-aules-docent',
      name: 'Aules Docent',
      baseUrl: 'https://aules.edu.gva.es/docent',
      authType: 'credentials',
      credentials: { username: 'teacher', password: 'secret', token: 'tok' },
    };
    const moodleClient = new MoodleClient(aulesProfile);
    vi.spyOn(moodleClient, 'getCourseSections').mockResolvedValue([
      {
        id: 50,
        section: 0,
        name: 'General',
        visible: true,
        modules: [
          {
            id: 901,
            name: 'Guía HTML5',
            modname: 'page',
            url: 'https://aules.edu.gva.es/docent/mod/page/view.php?id=901',
          },
        ],
      },
    ]);

    let postedUrl = '';
    const transport: MoodleWebTransport = {
      clearSession: vi.fn().mockResolvedValue(undefined),
      request: vi.fn().mockImplementation(async (params) => {
        if (params.url.includes('/login/index.php') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: '<input type="hidden" name="logintoken" value="lt_1" />',
            redirected: false,
          };
        }
        if (params.url.includes('/login/index.php') && params.method === 'POST') {
          return {
            status: 200,
            url: 'https://aules.edu.gva.es/docent/my/',
            body: 'M.cfg = {"sesskey":"sk_docent"};',
            redirected: true,
          };
        }
        if (params.url.includes('/docent/course/modedit.php') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: `
              <form id="mform1" action="modedit.php" method="post">
                <input type="hidden" name="course" value="10" />
                <input type="hidden" name="section" value="0" />
                <input type="hidden" name="sesskey" value="sk_docent" />
                <input type="text" name="name" value="" />
                <textarea name="page[text]"></textarea>
                <select name="visible"><option value="1" selected>1</option><option value="0">0</option></select>
              </form>
            `,
            redirected: false,
          };
        }
        if (params.method === 'POST') {
          postedUrl = params.url;
          return {
            status: 200,
            url: 'https://aules.edu.gva.es/docent/course/view.php?id=10',
            body: '<html>OK</html>',
            redirected: true,
          };
        }
        throw new Error(`Unexpected URL: ${params.url}`);
      }),
    };

    const draft: PendingContentPublish = {
      id: 'draft-aules-1',
      kind: 'page',
      courseId: 10,
      section: 0,
      title: 'Guía HTML5',
      introHtml: '',
      pageHtml: '<p>Contenido</p>',
      visible: false,
      status: 'pending',
    };

    const result = await publishMoodleContentDraft(aulesProfile, moodleClient, draft, transport);
    expect(postedUrl).toBe('https://aules.edu.gva.es/docent/course/modedit.php');
    expect(result.verified).toBe(true);
    expect(result.cmid).toBe(901);
  });

  it('crea una etiqueta (mod_label) verificando por ID nuevo y permite solo cambiar visibilidad de una sección sin editar título', async () => {
    const moodleClient = new MoodleClient(sampleProfile);
    vi.spyOn(moodleClient, 'getCourseSections')
      .mockResolvedValueOnce([
        { id: 10, section: 1, name: 'Semana 1', visible: true, modules: [{ id: 500, name: 'Etiqueta vieja', modname: 'label' }] },
      ])
      .mockResolvedValueOnce([
        {
          id: 10,
          section: 1,
          name: 'Semana 1',
          visible: true,
          modules: [
            { id: 500, name: 'Etiqueta vieja', modname: 'label' },
            { id: 501, name: 'Objetivos de la semana', modname: 'label' },
          ],
        },
      ])
      .mockResolvedValueOnce([
        { id: 10, section: 1, name: '7 sep - 13 sep', visible: false, modules: [] },
      ])
      .mockResolvedValueOnce([
        { id: 10, section: 1, name: '7 sep - 13 sep', visible: true, modules: [] },
      ]);

    const requestedUrls: string[] = [];
    const transport: MoodleWebTransport = {
      clearSession: vi.fn().mockResolvedValue(undefined),
      request: vi.fn().mockImplementation(async (params) => {
        requestedUrls.push(`${params.method} ${params.url}`);
        if (params.url.includes('/login/index.php') && params.method === 'GET') {
          return { status: 200, url: params.url, body: '<input name="logintoken" value="lt1"/>', redirected: false };
        }
        if (params.url.includes('/login/index.php') && params.method === 'POST') {
          return { status: 200, url: 'https://moodle.test/my/', body: 'M.cfg = {"sesskey":"sk_lbl"};', redirected: true };
        }
        if (params.url.includes('add=label') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: '<form id="mform1" action="modedit.php"><input type="hidden" name="sesskey" value="sk_lbl"/><textarea name="introeditor[text]"></textarea></form>',
            redirected: false,
          };
        }
        if (params.url.includes('/course/modedit.php') && params.method === 'POST') {
          return { status: 200, url: 'https://moodle.test/course/view.php?id=10', body: '<html>OK</html>', redirected: true };
        }
        if (params.url.includes('/course/view.php?id=10')) {
          return { status: 200, url: params.url, body: 'M.cfg = {"sesskey":"sk_lbl"};', redirected: false };
        }
        throw new Error(`Unexpected URL: ${params.url}`);
      }),
    };

    const labelRes = await publishMoodleContentDraft(
      sampleProfile,
      moodleClient,
      {
        id: 'lbl-1',
        kind: 'label',
        courseId: 10,
        section: 1,
        title: 'Etiqueta',
        introHtml: '<h4>Objetivos de la semana</h4>',
        visible: false,
        status: 'pending',
      },
      transport
    );
    expect(labelRes.verified).toBe(true);
    expect(labelRes.cmid).toBe(501);

    // Solo mostrar la sección 1 conservando su título semanal automático
    const showRes = await publishMoodleContentDraft(
      sampleProfile,
      moodleClient,
      {
        id: 'sec-vis-1',
        kind: 'section',
        sectionMode: 'edit',
        keepDefaultTitle: true,
        courseId: 10,
        section: 1,
        title: '7 sep - 13 sep',
        introHtml: '',
        visible: true,
        status: 'pending',
      },
      transport
    );
    expect(showRes.verified).toBe(true);
    expect(requestedUrls.some((u) => u.includes('show=1'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('editsection.php'))).toBe(false);
  });
});
