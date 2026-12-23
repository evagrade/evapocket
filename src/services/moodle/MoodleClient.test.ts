import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MoodleClient, serializeMoodleParams } from './MoodleClient';
import type { MoodleProfile } from '../../types/moodle';

describe('serializeMoodleParams', () => {
  it('serializa tipos primitivos planos', () => {
    const params = { userid: 42, wstoken: 'abc123xyz' };
    const result = serializeMoodleParams(params);
    expect(result).toEqual({
      userid: '42',
      wstoken: 'abc123xyz',
    });
  });

  it('serializa arrays numéricos en formato moodle [0], [1]', () => {
    const params = { courseids: [385141, 385142] };
    const result = serializeMoodleParams(params);
    expect(result).toEqual({
      'courseids[0]': '385141',
      'courseids[1]': '385142',
    });
  });

  it('serializa arrays de objetos anidados', () => {
    const params = {
      messages: [
        { touserid: 101, text: 'Hola alumno' },
        { touserid: 102, text: 'Recuerda entregar' },
      ],
    };
    const result = serializeMoodleParams(params);
    expect(result).toEqual({
      'messages[0][touserid]': '101',
      'messages[0][text]': 'Hola alumno',
      'messages[1][touserid]': '102',
      'messages[1][text]': 'Recuerda entregar',
    });
  });

  it('ignora campos undefined o null', () => {
    const params = {
      valid: 'ok',
      missing: undefined,
      empty: null,
    };
    const result = serializeMoodleParams(params);
    expect(result).toEqual({
      valid: 'ok',
    });
  });
});

describe('MoodleClient', () => {
  const mockProfile: MoodleProfile = {
    id: 'test-profile',
    name: 'Moodle Test',
    baseUrl: 'https://moodle.test.edu',
    authType: 'token',
    credentials: {
      token: 'fake-token-123',
    },
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('lanza error si el perfil no tiene token', async () => {
    const client = new MoodleClient({
      ...mockProfile,
      credentials: {},
    });

    await expect(client.getSiteInfo()).rejects.toThrow(
      'no tiene un token configurado'
    );
  });

  it('testConnection devuelve ok: true con datos de sitio', async () => {
    const mockSiteInfo = {
      sitename: 'Campus Virtual Test',
      username: 'rcancho',
      firstname: 'Rubén',
      lastname: 'Cancho',
      fullname: 'Rubén Cancho',
      lang: 'es',
      userid: 99,
      siteurl: 'https://moodle.test.edu',
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockSiteInfo,
    }));

    const client = new MoodleClient(mockProfile);
    const res = await client.testConnection();

    expect(res.ok).toBe(true);
    expect(res.siteName).toBe('Campus Virtual Test');
    expect(res.username).toBe('rcancho');
    expect(res.firstName).toBe('Rubén');
  });

  it('getGradeItems llama a gradereport_user_get_grade_items y devuelve usergrades', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ usergrades: [{ userid: 5, gradeitems: [] }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new MoodleClient(mockProfile);
    const res = await client.getGradeItems(10, 5);

    expect(res).toHaveLength(1);
    const body = String((fetchMock.mock.calls[0][1] as { body: URLSearchParams }).body);
    expect(body).toContain('wsfunction=gradereport_user_get_grade_items');
    expect(body).toContain('userid=5');
  });

  it('getAssignmentGrades devuelve las notas de la tarea indicada', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        assignments: [{ assignmentid: 7, grades: [{ id: 1, userid: 5, grade: '8.0' }] }],
      }),
    }));

    const client = new MoodleClient(mockProfile);
    const res = await client.getAssignmentGrades(7);

    expect(res[0].userid).toBe(5);
  });

  it('getQuizAttempts y getForums llaman a las funciones de Moodle correctas', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ attempts: [{ id: 1 }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => [{ id: 3, name: 'Avisos' }] });
    vi.stubGlobal('fetch', fetchMock);

    const client = new MoodleClient(mockProfile);
    expect(await client.getQuizAttempts(5, 9)).toHaveLength(1);
    expect(await client.getForums([10])).toHaveLength(1);

    const body = (i: number) => String((fetchMock.mock.calls[i][1] as { body: URLSearchParams }).body);
    expect(body(0)).toContain('wsfunction=mod_quiz_get_user_attempts');
    expect(body(0)).toContain('quizid=5');
    expect(body(1)).toContain('wsfunction=mod_forum_get_forums_by_courses');
  });

  it('getForumDiscussions y getDiscussionPosts devuelven listas vacías si no hay datos', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    const client = new MoodleClient(mockProfile);
    expect(await client.getForumDiscussions(3)).toEqual([]);
    expect(await client.getDiscussionPosts(100)).toEqual([]);
    expect(await client.getQuizzes([10])).toEqual([]);
  });

  it('detecta error de Moodle en respuestas con exception', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        exception: 'moodle_exception',
        errorcode: 'invalidtoken',
        message: 'Token no válido',
      }),
    }));

    const client = new MoodleClient(mockProfile);
    const res = await client.testConnection();

    expect(res.ok).toBe(false);
    expect(res.error).toContain('invalidtoken');
    expect(res.error).toContain('Token no válido');
  });

  it('obtiene cursos llamando a core_enrol_get_users_courses', async () => {
    const mockCourses = [
      { id: 10, shortname: '1ESO-TRDR', fullname: 'Tecnología 1º ESO' },
      { id: 20, shortname: '2ESO-PIAR', fullname: 'Robótica 2º ESO' },
    ];

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockCourses,
    }));

    const client = new MoodleClient(mockProfile);
    const courses = await client.getCourses(99);

    expect(courses).toHaveLength(2);
    expect(courses[0].shortname).toBe('1ESO-TRDR');
  });

  it('obtiene tareas llamando a mod_assign_get_assignments', async () => {
    const mockAssignments = {
      courses: [
        {
          id: 10,
          assignments: [
            {
              id: 501,
              cmid: 1001,
              course: 10,
              name: 'Reto 1: Algoritmos',
              nosubmissions: 0,
              duedate: 1774000000,
              cutoffdate: 0,
              gradingduedate: 0,
            },
          ],
        },
      ],
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockAssignments,
    }));

    const client = new MoodleClient(mockProfile);
    const assignments = await client.getAssignments([10]);

    expect(assignments).toHaveLength(1);
    expect(assignments[0].name).toBe('Reto 1: Algoritmos');
  });

  it('envía mensaje instantáneo con éxito', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ msgid: 12345 }],
    }));

    const client = new MoodleClient(mockProfile);
    const result = await client.sendInstantMessage(55, 'Hola alumno');

    expect(result.msgid).toBe(12345);
  });

  it('realiza login con usuario y contraseña obteniendo token oficial', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          token: 'token-obtenido-dinamicamente-999',
          privatetoken: 'priv-123',
        }),
      })
    );

    const client = new MoodleClient({
      ...mockProfile,
      credentials: {
        username: 'profesor.test',
        password: 'passwordSeguro123',
      },
    });

    const token = await client.loginWithCredentials();
    expect(token).toBe('token-obtenido-dinamicamente-999');
    expect(client.token).toBe('token-obtenido-dinamicamente-999');
  });

  it('obtiene usuarios matriculados y construye mapa de nombres', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          { id: 101, fullname: 'García, Juan', email: 'juan@test.com' },
          { id: 102, fullname: 'López, María', email: 'maria@test.com' },
        ],
      })
    );

    const client = new MoodleClient(mockProfile);
    const users = await client.getEnrolledUsers(385144);
    expect(users).toHaveLength(2);
    expect(users[0].fullname).toBe('García, Juan');

    const nameMap = await client.getUserNameMap(385144);
    expect(nameMap.get(101)).toBe('García, Juan');
    expect(nameMap.get(102)).toBe('López, María');
  });

  it('descarga archivo de entrega correctamente', async () => {
    const fakeBytes = new Uint8Array([1, 2, 3, 4]);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: async () => fakeBytes.buffer,
      })
    );

    const client = new MoodleClient(mockProfile);
    const bytes = await client.downloadFile('https://moodle.test.edu/files/test.py');
    expect(bytes).toEqual(fakeBytes);
  });

  it('analiza la entrega de un alumno con texto en línea', async () => {
    const mockSubmissions = {
      assignments: [
        {
          assignmentid: 50,
          submissions: [
            {
              id: 1,
              userid: 101,
              status: 'submitted',
              attemptnumber: 1,
              timecreated: 1000,
              timemodified: 1000,
              groupid: 0,
              plugins: [
                {
                  type: 'onlinetext',
                  name: 'Texto en línea',
                  editorfields: [
                    {
                      name: 'onlinetext',
                      description: 'texto',
                      text: '<p>Proyecto entregado en Scratch</p>',
                      format: 1,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => mockSubmissions,
      })
    );

    const client = new MoodleClient(mockProfile);
    const analysis = await client.getSubmissionAnalysis(50, 101);

    expect(analysis.userId).toBe(101);
    expect(analysis.status).toBe('submitted');
    expect(analysis.onlineText).toBe('Proyecto entregado en Scratch');
  });

  describe('reautenticación automática al caducar el token', () => {
    const credentialsProfile: MoodleProfile = {
      id: 'cred-profile',
      name: 'Aules Creds',
      baseUrl: 'https://aules.test.edu',
      authType: 'credentials',
      credentials: {
        token: 'expired-token',
        username: 'profe',
        password: 'secret',
      },
    };

    it('renueva el token en invalidtoken, invoca onTokenRefreshed y reintenta la petición', async () => {
      const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        const decodedUrl = decodeURIComponent(String(url));
        if (decodedUrl.includes('/login/token.php')) {
          return {
            ok: true,
            json: async () => ({ token: 'fresh-token-999' }),
          };
        }
        const bodyStr = init?.body ? String(init.body) : '';
        if (bodyStr.includes('wstoken=expired-token')) {
          return {
            ok: true,
            json: async () => ({
              exception: 'moodle_exception',
              errorcode: 'invalidtoken',
              message: 'Invalid token - token not found',
            }),
          };
        }
        return {
          ok: true,
          json: async () => [{ id: 1, shortname: '2ESO', fullname: '2º ESO PIAR' }],
        };
      });

      vi.stubGlobal('fetch', fetchMock);
      const onTokenRefreshed = vi.fn();
      const client = new MoodleClient(
        { ...credentialsProfile, credentials: { ...credentialsProfile.credentials } },
        { onTokenRefreshed }
      );

      const courses = await client.getCourses(42);

      expect(courses).toHaveLength(1);
      expect(courses[0].shortname).toBe('2ESO');
      expect(client.token).toBe('fresh-token-999');
      expect(onTokenRefreshed).toHaveBeenCalledTimes(1);
      expect(onTokenRefreshed).toHaveBeenCalledWith(
        'fresh-token-999',
        expect.objectContaining({
          id: 'cred-profile',
          credentials: expect.objectContaining({ token: 'fresh-token-999' }),
        })
      );
      // 1ª llamada fallida + 1 login + 1 reintento exitoso = 3 llamadas
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('no entra en bucle infinito si el token renovado también devuelve invalidtoken', async () => {
      const fetchMock = vi.fn().mockImplementation(async (url: string) => {
        if (decodeURIComponent(String(url)).includes('/login/token.php')) {
          return {
            ok: true,
            json: async () => ({ token: 'still-bad-token' }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            exception: 'moodle_exception',
            errorcode: 'invalidtoken',
            message: 'Invalid token',
          }),
        };
      });

      vi.stubGlobal('fetch', fetchMock);
      const client = new MoodleClient({
        ...credentialsProfile,
        credentials: { ...credentialsProfile.credentials },
      });

      await expect(client.getCourses(42)).rejects.toThrow('[Moodle invalidtoken]');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('informa claramente cuando caduca un token manual sin credenciales', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({
            exception: 'moodle_exception',
            errorcode: 'invalidtoken',
            message: 'Invalid token',
          }),
        })
      );

      const client = new MoodleClient(mockProfile);
      await expect(client.getCourses(42)).rejects.toThrow('Ajustes → Moodle');
    });

    it('deduplica /login/token.php cuando varias peticiones concurrentes reciben invalidtoken', async () => {
      let loginCount = 0;
      const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (decodeURIComponent(String(url)).includes('/login/token.php')) {
          loginCount += 1;
          await new Promise((r) => setTimeout(r, 15));
          return {
            ok: true,
            json: async () => ({ token: 'shared-fresh-token' }),
          };
        }
        const bodyStr = init?.body ? String(init.body) : '';
        if (bodyStr.includes('wstoken=expired-token')) {
          return {
            ok: true,
            json: async () => ({
              exception: 'moodle_exception',
              errorcode: 'invalidtoken',
              message: 'Invalid token',
            }),
          };
        }
        return {
          ok: true,
          json: async () => [],
        };
      });

      vi.stubGlobal('fetch', fetchMock);
      const client = new MoodleClient({
        ...credentialsProfile,
        credentials: { ...credentialsProfile.credentials },
      });

      const [r1, r2] = await Promise.all([client.getCourses(42), client.getEnrolledUsers(10)]);

      expect(r1).toEqual([]);
      expect(r2).toEqual([]);
      expect(loginCount).toBe(1);
      expect(client.token).toBe('shared-fresh-token');
    });

    it('downloadFile reautentica y reintenta una vez ante HTTP 401/403', async () => {
      const payload = new Uint8Array([72, 111, 108, 97]).buffer;
      const fetchMock = vi.fn().mockImplementation(async (url: string) => {
        const decoded = decodeURIComponent(String(url));
        if (decoded.includes('/login/token.php')) {
          return {
            ok: true,
            json: async () => ({ token: 'fresh-file-token' }),
          };
        }
        if (decoded.includes('token=expired-token')) {
          return {
            ok: false,
            status: 403,
            statusText: 'Forbidden',
          };
        }
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => payload,
        };
      });

      vi.stubGlobal('fetch', fetchMock);
      const client = new MoodleClient({
        ...credentialsProfile,
        credentials: { ...credentialsProfile.credentials },
      });

      const bytes = await client.downloadFile('https://aules.test.edu/webservice/pluginfile.php/1/file.py');
      expect(Array.from(bytes)).toEqual([72, 111, 108, 97]);
      expect(client.token).toBe('fresh-file-token');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
  });

  describe('rúbricas nativas de Moodle', () => {
    it('getRubricDefinition obtiene criterios y niveles ordenados por puntuación', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          areas: [
            {
              cmid: 321,
              activemethod: 'rubric',
              definitions: [
                {
                  id: 14,
                  method: 'rubric',
                  name: 'Rúbrica Memory poem',
                  rubric: {
                    rubric_criteria: [
                      {
                        id: 42,
                        description: 'Pronunciación',
                        levels: [
                          { id: 103, score: '5', definition: 'Excelente' },
                          { id: 101, score: '0', definition: 'Insuficiente' },
                          { id: 102, score: '2.5', definition: 'Bien' },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      });
      vi.stubGlobal('fetch', fetchMock);

      const client = new MoodleClient(mockProfile);
      const rubric = await client.getRubricDefinition(321);

      expect(rubric).not.toBeNull();
      expect(rubric?.name).toBe('Rúbrica Memory poem');
      expect(rubric?.criteria).toHaveLength(1);
      expect(rubric?.criteria[0].levels.map((l) => l.score)).toEqual([0, 2.5, 5]);

      const body = String((fetchMock.mock.calls[0][1] as { body: URLSearchParams }).body);
      expect(body).toContain('wsfunction=core_grading_get_definitions');
      expect(body).toContain('cmids%5B0%5D=321');
    });

    it('getRubricDefinition devuelve null si la tarea usa calificación simple', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          areas: [{ cmid: 321, activemethod: '', definitions: [] }],
        }),
      }));

      const client = new MoodleClient(mockProfile);
      expect(await client.getRubricDefinition(321)).toBeNull();
    });

    it('saveGrade incluye advancedgradingdata[rubric] cuando recibe rubricFillings', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => null,
      });
      vi.stubGlobal('fetch', fetchMock);

      const client = new MoodleClient(mockProfile);
      await client.saveGrade({
        assignmentId: 88,
        userId: 12,
        grade: 7.5,
        feedbackText: 'Buen trabajo',
        rubricFillings: [
          { criterionId: 42, levelId: 102, remark: 'Buena entonación' },
        ],
      });

      const body = decodeURIComponent(
        String((fetchMock.mock.calls[0][1] as { body: URLSearchParams }).body)
      );
      expect(body).toContain('wsfunction=mod_assign_save_grade');
      expect(body).toContain('advancedgradingdata[rubric][criteria][0][criterionid]=42');
      expect(body).toContain('advancedgradingdata[rubric][criteria][0][fillings][0][criterionid]=42');
      expect(body).toContain('advancedgradingdata[rubric][criteria][0][fillings][0][levelid]=102');
      expect(body).toContain('advancedgradingdata[rubric][criteria][0][fillings][0][remark]=Buena+entonación');
    });
  });
});
