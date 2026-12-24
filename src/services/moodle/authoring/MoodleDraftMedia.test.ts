import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
import {
  extractContextId,
  extractEditorDraftItemId,
  replaceEmbeddedDataImagesWithDraftUrls,
  uint8ArrayToBase64,
  uploadDraftBinaryFile,
} from './MoodleDraftMedia';
import { publishMoodleContentDraft, resetMoodleWebSessionCache } from './MoodleWebAuthoring';
import type { MoodleMultipartEntry, MoodleWebRequestParams, MoodleWebTransport } from './MoodleWebTransport';
import type { MoodleClient } from '../MoodleClient';
import type { MoodleProfile } from '../../../types/moodle';

const require = createRequire(import.meta.url);
const { buildBinaryMultipartBody } = require('../../../../electron/moodleWebSession.cjs') as {
  buildBinaryMultipartBody: (entries: MoodleMultipartEntry[]) => {
    body: Buffer;
    contentType: string;
  };
};

// PNG 1x1 válido (pixel rojo)
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('MoodleDraftMedia', () => {
  it('codifica Uint8Array a base64 preservando los bytes mágicos PNG', () => {
    const rawBytes = Uint8Array.from(Buffer.from(TINY_PNG_BASE64, 'base64'));
    expect(rawBytes[0]).toBe(0x89);
    expect(rawBytes[1]).toBe(0x50); // P
    expect(rawBytes[2]).toBe(0x4e); // N
    expect(rawBytes[3]).toBe(0x47); // G
    expect(uint8ArrayToBase64(rawBytes)).toBe(TINY_PNG_BASE64);
  });

  it('extrae itemid del editor desde campos parseados o fallback HTML y extrae contextid', () => {
    expect(
      extractEditorDraftItemId({ 'introeditor[itemid]': '123456' }, 'introeditor')
    ).toBe('123456');

    const html = `
      <script>M.cfg = {"sesskey":"sk1","contextid":4321};</script>
      <input type="hidden" name="page[itemid]" value="987654" />
    `;
    expect(extractEditorDraftItemId({}, 'page', html)).toBe('987654');
    expect(extractContextId(html)).toBe('4321');
  });

  it('construye cuerpo multipart binario en Electron preservando bytes PNG sin corrupción UTF-8', () => {
    const entries: MoodleMultipartEntry[] = [
      { type: 'string', key: 'itemid', value: '555111' },
      { type: 'string', key: 'sesskey', value: 'abc123' },
      {
        type: 'base64File',
        key: 'repo_upload_file',
        value: TINY_PNG_BASE64,
        fileName: 'diagrama.png',
        contentType: 'image/png',
      },
    ];

    const { body, contentType } = buildBinaryMultipartBody(entries);
    expect(contentType).toMatch(/^multipart\/form-data; boundary=----EvaPocketBinBoundary/);
    expect(Buffer.isBuffer(body)).toBe(true);

    const pngBuffer = Buffer.from(TINY_PNG_BASE64, 'base64');
    expect(body.includes(pngBuffer)).toBe(true);
    expect(body.toString('utf8')).toContain('name="itemid"\r\n\r\n555111');
    expect(body.toString('utf8')).toContain('filename="diagrama.png"');
    expect(body.toString('utf8')).toContain('Content-Type: image/png');
  });

  it('uploadDraftBinaryFile envía multipart binario y devuelve la URL draftfile.php', async () => {
    const calls: MoodleWebRequestParams[] = [];
    const transport: MoodleWebTransport = {
      async request(params) {
        calls.push(params);
        return {
          status: 200,
          url: params.url,
          body: JSON.stringify({
            url: 'https://moodle.test/draftfile.php/5/user/draft/777888/esquema.png',
            id: 777888,
            file: 'esquema.png',
          }),
          redirected: false,
        };
      },
      async clearSession() {},
    };

    const uploaded = await uploadDraftBinaryFile({
      baseUrl: 'https://moodle.test/',
      sessionKey: 'prof-1',
      transport,
      sesskey: 'sk-test',
      itemId: '777888',
      repoId: '5',
      clientId: 'cl-1',
      ctxId: '42',
      fileName: 'esquema.png',
      contentType: 'image/png',
      data: `data:image/png;base64,${TINY_PNG_BASE64}`,
    });

    expect(uploaded).toEqual({
      url: 'https://moodle.test/draftfile.php/5/user/draft/777888/esquema.png',
      fileName: 'esquema.png',
      itemId: '777888',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://moodle.test/repository/repository_ajax.php?action=upload');
    expect(calls[0].multipart).toBeDefined();
    expect(calls[0].multipart).toContainEqual({ type: 'string', key: 'itemid', value: '777888' });
    expect(calls[0].multipart).toContainEqual({ type: 'string', key: 'env', value: 'editor' });
    expect(calls[0].multipart).toContainEqual({ type: 'string', key: 'ctx_id', value: '42' });
    expect(calls[0].multipart).toContainEqual({
      type: 'base64File',
      key: 'repo_upload_file',
      value: TINY_PNG_BASE64,
      fileName: 'esquema.png',
      contentType: 'image/png',
    });
  });

  it('uploadDraftBinaryFile lanza error explícito si Moodle rechaza la imagen', async () => {
    const transport: MoodleWebTransport = {
      async request(params) {
        return {
          status: 200,
          url: params.url,
          body: JSON.stringify({ error: 'Tipo de archivo no permitido' }),
          redirected: false,
        };
      },
      async clearSession() {},
    };

    await expect(
      uploadDraftBinaryFile({
        baseUrl: 'https://moodle.test',
        sessionKey: 'prof-1',
        transport,
        sesskey: 'sk-test',
        itemId: '777888',
        repoId: '5',
        fileName: 'esquema.png',
        contentType: 'image/png',
        data: TINY_PNG_BASE64,
      })
    ).rejects.toThrow(/Tipo de archivo no permitido/);
  });

  it('replaceEmbeddedDataImagesWithDraftUrls deduplica imágenes repetidas y omite llamadas si no hay data URIs', async () => {
    const requestSpy = vi.fn(async (params: MoodleWebRequestParams) => {
      const fileEntry = params.multipart?.find((m) => m.type === 'base64File');
      const name = fileEntry && fileEntry.type === 'base64File' ? fileEntry.fileName : 'img.png';
      return {
        status: 200,
        url: params.url,
        body: JSON.stringify({
          url: `https://moodle.test/draftfile.php/5/user/draft/333/${name}`,
        }),
        redirected: false,
      };
    });

    const transport: MoodleWebTransport = {
      request: requestSpy,
      clearSession: async () => {},
    };

    // Sin data:image/ -> 0 llamadas
    const plain = await replaceEmbeddedDataImagesWithDraftUrls({
      html: '<p>Solo texto sin imágenes</p>',
      baseUrl: 'https://moodle.test',
      sessionKey: 'prof-1',
      transport,
      sesskey: 'sk',
      itemId: '333',
      formHtml: '"id":5,"type":"upload"',
    });
    expect(plain.uploadedCount).toBe(0);
    expect(requestSpy).not.toHaveBeenCalled();

    // Con la misma imagen repetida 2 veces -> solo 1 subida, 2 reemplazos
    const duplicatedHtml = `
      <figure><img src="data:image/png;base64,${TINY_PNG_BASE64}" alt="Uno"></figure>
      <figure><img src="data:image/png;base64,${TINY_PNG_BASE64}" alt="Dos"></figure>
    `;
    const res = await replaceEmbeddedDataImagesWithDraftUrls({
      html: duplicatedHtml,
      baseUrl: 'https://moodle.test',
      sessionKey: 'prof-1',
      transport,
      sesskey: 'sk',
      itemId: '333',
      formHtml: '"id":5,"type":"upload"',
    });
    expect(res.uploadedCount).toBe(1);
    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(res.html).not.toContain('data:image/png');
    expect(res.html.match(/draftfile\.php\/5\/user\/draft\/333\//g)).toHaveLength(2);
  });

  it('publishMoodleContentDraft sube imágenes embebidas de introHtml y pageHtml a sus respectivos itemid antes de enviar modedit.php', async () => {
    resetMoodleWebSessionCache();
    const uploadItemIds: string[] = [];
    let submittedFormBody = '';

    const transport: MoodleWebTransport = {
      async clearSession() {},
      async request(params) {
        if (params.url.includes('/login/index.php') && params.method === 'GET') {
          return {
            status: 200,
            url: params.url,
            body: '<input name="logintoken" value="tok1" />',
            redirected: false,
          };
        }
        if (params.url.includes('/login/index.php') && params.method === 'POST') {
          return {
            status: 200,
            url: 'https://moodle.test/my/',
            body: 'M.cfg = {"sesskey":"sess-abc"};',
            redirected: true,
          };
        }
        if (params.url.includes('/course/modedit.php?add=page')) {
          return {
            status: 200,
            url: params.url,
            body: `
              <script>M.cfg = {"sesskey":"sess-abc","contextid":99};</script>
              <script>var fp = {"5":{"id":5,"type":"upload"},"client_id":"cid-1"};</script>
              <form id="mform1" action="https://moodle.test/course/modedit.php" method="post">
                <input type="hidden" name="sesskey" value="sess-abc" />
                <input type="hidden" name="introeditor[itemid]" value="111001" />
                <input type="hidden" name="page[itemid]" value="222002" />
                <input type="text" name="name" value="" />
                <textarea name="introeditor[text]"></textarea>
                <textarea name="page[text]"></textarea>
                <select name="visible"><option value="0">Ocultar</option><option value="1" selected>Mostrar</option></select>
              </form>
            `,
            redirected: false,
          };
        }
        if (params.url.includes('/repository/repository_ajax.php?action=upload')) {
          const itemIdEntry = params.multipart?.find((e) => e.key === 'itemid');
          const itemId = itemIdEntry ? itemIdEntry.value : 'unknown';
          uploadItemIds.push(itemId);
          return {
            status: 200,
            url: params.url,
            body: JSON.stringify({
              url: `https://moodle.test/draftfile.php/99/user/draft/${itemId}/img.png`,
            }),
            redirected: false,
          };
        }
        if (params.url.includes('/course/modedit.php') && params.method === 'POST') {
          submittedFormBody = params.body || '';
          return {
            status: 200,
            url: 'https://moodle.test/mod/page/view.php?id=555',
            body: '<html><title>Página con imagen</title></html>',
            redirected: true,
          };
        }
        throw new Error(`Unexpected request: ${params.method} ${params.url}`);
      },
    };

    const profile: MoodleProfile = {
      id: 'prof-media-test',
      name: 'Test',
      baseUrl: 'https://moodle.test',
      authType: 'credentials',
      credentials: { username: 'prof', password: 'secret', token: 'tok' },
    };

    const moodleClient = {
      getCourseSections: vi.fn(async () => [
        {
          section: 1,
          name: 'Tema 1',
          visible: true,
          modules: [
            {
              id: 555,
              modname: 'page',
              name: 'Guía Visual',
              url: 'https://moodle.test/mod/page/view.php?id=555',
            },
          ],
        },
      ]),
    } as unknown as MoodleClient;

    const result = await publishMoodleContentDraft(
      profile,
      moodleClient,
      {
        id: 'draft-visual-1',
        kind: 'page',
        courseId: 10,
        section: 1,
        title: 'Guía Visual',
        introHtml: `<p>Intro <img src="data:image/png;base64,${TINY_PNG_BASE64}" alt="Intro"></p>`,
        pageHtml: `<h3>Bloques</h3><img src="data:image/png;base64,${TINY_PNG_BASE64}" alt="Bloques">`,
        visible: false,
        status: 'pending',
      },
      transport
    );

    expect(result.verified).toBe(true);
    expect(result.cmid).toBe(555);
    expect(uploadItemIds).toEqual(['111001', '222002']);

    const decoded = new URLSearchParams(submittedFormBody);
    expect(decoded.get('introeditor[text]')).toContain(
      'https://moodle.test/draftfile.php/99/user/draft/111001/img.png'
    );
    expect(decoded.get('page[text]')).toContain(
      'https://moodle.test/draftfile.php/99/user/draft/222002/img.png'
    );
    expect(submittedFormBody).not.toContain('data%3Aimage');
  });
});
