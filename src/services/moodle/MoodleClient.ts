import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type {
  MoodleProfile,
  MoodleSiteInfo,
  MoodleCourse,
  MoodleAssignment,
  MoodleAssignmentSubmissionsResponse,
  MoodleSubmission,
  SendMessageResult,
  MoodleEnrolledUser,
  MoodleUserGrades,
  MoodleAssignGrade,
  MoodleQuiz,
  MoodleQuizAttempt,
  MoodleQuizReview,
  MoodleForum,
  MoodleForumDiscussion,
  MoodleForumPost,
  MoodleCalendarEvent,
  MoodleNativeRubric,
  MoodleRubricFilling,
} from '../../types/moodle';
import { resolveApiUrl } from '../network/apiUrl';
import { SubmissionAnalyzer, type AnalyzedSubmission } from '../analyzer/SubmissionAnalyzer';
import { defaultFormatRegistry } from '../analyzer/FormatRegistry';

export interface MoodleErrorResponse {
  exception?: string;
  errorcode?: string;
  message?: string;
  debuginfo?: string;
}

export interface MoodleClientOptions {
  /** Callback invocado tras renovar automáticamente el token para persistirlo en el perfil */
  onTokenRefreshed?: (newToken: string, updatedProfile: MoodleProfile) => void | Promise<void>;
}

const TOKEN_EXPIRED_ERROR_CODES = new Set([
  'invalidtoken',
  'invalidtimedtoken',
  'tokenexpired',
]);

/**
 * Serializa objetos y arrays anidados al formato esperado por los WebServices de Moodle
 * (ej: assignmentids[0]=123, messages[0][touserid]=456)
 */
export function serializeMoodleParams(
  obj: Record<string, unknown>,
  prefix = ''
): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const fullKey = prefix ? `${prefix}[${key}]` : key;

    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (typeof item === 'object' && item !== null) {
          Object.assign(
            result,
            serializeMoodleParams(item as Record<string, unknown>, `${fullKey}[${index}]`)
          );
        } else {
          result[`${fullKey}[${index}]`] = String(item);
        }
      });
    } else if (typeof value === 'object') {
      Object.assign(
        result,
        serializeMoodleParams(value as Record<string, unknown>, fullKey)
      );
    } else {
      result[fullKey] = String(value);
    }
  }

  return result;
}

export class MoodleClient {
  private profile: MoodleProfile;
  private onTokenRefreshed?: MoodleClientOptions['onTokenRefreshed'];
  private refreshPromise: Promise<string> | null = null;
  private siteInfoCache: MoodleSiteInfo | null = null;
  private usersByCourseCache = new Map<number, MoodleEnrolledUser[]>();

  constructor(profile: MoodleProfile, options?: MoodleClientOptions) {
    this.profile = profile;
    this.onTokenRefreshed = options?.onTokenRefreshed;
  }

  get baseUrl(): string {
    return this.profile.baseUrl.replace(/\/+$/, '');
  }

  get token(): string {
    return this.profile.credentials.token || '';
  }

  private canReauthenticate(): boolean {
    return Boolean(this.profile.credentials.username && this.profile.credentials.password);
  }

  /**
   * Renueva el token con deduplicación (single-flight) si varias peticiones concurrentes
   * detectan que la sesión ha caducado a la vez.
   */
  private async refreshToken(): Promise<string> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      try {
        const newToken = await this.loginWithCredentials();
        this.siteInfoCache = null;
        if (this.onTokenRefreshed) {
          try {
            await this.onTokenRefreshed(newToken, this.profile);
          } catch {
            // No bloquear la petición a Moodle si falla el callback de persistencia
          }
        }
        return newToken;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  /**
   * Invoca un web service REST de Moodle devolviendo el tipo solicitado.
   * Si el token ha caducado (invalidtoken) y el perfil dispone de credenciales,
   * reautentica automáticamente una vez y reintenta la llamada.
   */
  async callRest<T>(
    wsfunction: string,
    params: Record<string, unknown> = {},
    allowReauth = true
  ): Promise<T> {
    if (!this.token) {
      if (allowReauth && this.canReauthenticate()) {
        await this.refreshToken();
      } else {
        throw new Error(`El perfil "${this.profile.name}" no tiene un token configurado.`);
      }
    }

    const endpoint = `${this.baseUrl}/webservice/rest/server.php`;
    const flatParams = serializeMoodleParams({
      ...params,
      wstoken: this.token,
      wsfunction,
      moodlewsrestformat: 'json',
    });

    let data: unknown;

    if (Capacitor.isNativePlatform()) {
      // En Android / iOS utilizamos CapacitorHttp para sortear CORS de forma nativa
      const response = await CapacitorHttp.post({
        url: endpoint,
        data: flatParams,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });
      data = response.data;
    } else {
      // En Web (desarrollo o PWA) usamos fetch con proxy de desarrollo
      const targetUrl = resolveApiUrl(endpoint);
      const body = new URLSearchParams(flatParams);
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      });

      if (!res.ok) {
        throw new Error(`Error HTTP de Moodle: ${res.status} ${res.statusText}`);
      }
      data = await res.json();
    }

    // Moodle responde con HTTP 200 incluso cuando hay error interno de WebService
    if (data && typeof data === 'object' && 'exception' in data) {
      const moodleErr = data as MoodleErrorResponse;
      const errorcode = (moodleErr.errorcode || '').toLowerCase();

      if (allowReauth && TOKEN_EXPIRED_ERROR_CODES.has(errorcode) && this.canReauthenticate()) {
        await this.refreshToken();
        return this.callRest<T>(wsfunction, params, false);
      }

      if (TOKEN_EXPIRED_ERROR_CODES.has(errorcode) && !this.canReauthenticate()) {
        throw new Error(
          `[Moodle ${moodleErr.errorcode || 'invalidtoken'}] ${moodleErr.message || 'Token caducado o no válido'}. Renuévalo en Ajustes → Moodle.`
        );
      }

      throw new Error(
        `[Moodle ${moodleErr.errorcode || 'Error'}] ${moodleErr.message || 'Error en WebService'}`
      );
    }

    return data as T;
  }

  /**
   * Obtiene el token oficial de Moodle Mobile usando usuario y contraseña (/login/token.php).
   */
  async loginWithCredentials(service = 'moodle_mobile_app'): Promise<string> {
    const { username, password } = this.profile.credentials;
    if (!username || !password) {
      throw new Error('Faltan el usuario o la contraseña en las credenciales.');
    }

    const endpoint = `${this.baseUrl}/login/token.php`;
    const formParams = {
      username,
      password,
      service,
    };

    let data: unknown;

    if (Capacitor.isNativePlatform()) {
      const response = await CapacitorHttp.post({
        url: endpoint,
        data: formParams,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });
      data = response.data;
    } else {
      const targetUrl = resolveApiUrl(endpoint);
      const body = new URLSearchParams(formParams);
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      });

      if (!res.ok) {
        throw new Error(`Error HTTP en login de Moodle: ${res.status} ${res.statusText}`);
      }
      data = await res.json();
    }

    const resObj = data as Record<string, unknown>;
    if (resObj && resObj.error) {
      throw new Error(`[Moodle Login] ${resObj.error}`);
    }

    if (!resObj || !resObj.token) {
      throw new Error('Moodle no devolvió un token de acceso válido.');
    }

    const token = String(resObj.token);
    this.profile.credentials.token = token;
    return token;
  }

  /**
   * Valida la conexión y obtiene los datos del sitio y del usuario actual.
   */
  async getSiteInfo(): Promise<MoodleSiteInfo> {
    if (this.siteInfoCache) return this.siteInfoCache;
    if (!this.token && this.canReauthenticate()) {
      await this.refreshToken();
    }
    const info = await this.callRest<MoodleSiteInfo>('core_webservice_get_site_info');
    this.siteInfoCache = info;
    return info;
  }

  async testConnection(): Promise<{ ok: boolean; siteName?: string; username?: string; firstName?: string; token?: string; error?: string }> {
    try {
      const info = await this.getSiteInfo();
      return {
        ok: true,
        siteName: info.sitename,
        username: info.username,
        firstName: info.firstname,
        token: this.token,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Obtiene los cursos en los que está matriculado el usuario actual.
   */
  async getCourses(userId?: number): Promise<MoodleCourse[]> {
    let uid = userId;
    if (!uid) {
      const info = await this.getSiteInfo();
      uid = info.userid;
    }

    return await this.callRest<MoodleCourse[]>('core_enrol_get_users_courses', {
      userid: uid,
    });
  }

  /**
   * Obtiene la lista de usuarios matriculados en un curso (estudiantes, profesores, etc.).
   */
  async getEnrolledUsers(courseId: number): Promise<MoodleEnrolledUser[]> {
    if (this.usersByCourseCache.has(courseId)) {
      return this.usersByCourseCache.get(courseId)!;
    }

    const users = await this.callRest<MoodleEnrolledUser[]>('core_enrol_get_enrolled_users', {
      courseid: courseId,
    });

    this.usersByCourseCache.set(courseId, users);
    return users;
  }

  /**
   * Devuelve un mapa de ID -> Nombre completo para los usuarios de un curso.
   */
  async getUserNameMap(courseId: number): Promise<Map<number, string>> {
    const users = await this.getEnrolledUsers(courseId);
    const map = new Map<number, string>();
    for (const u of users) {
      map.set(u.id, u.fullname || `${u.firstname || ''} ${u.lastname || ''}`.trim() || `Usuario ${u.id}`);
    }
    return map;
  }

  /**
   * Obtiene las tareas (assignments) de uno o varios cursos.
   */
  async getAssignments(courseIds: number[]): Promise<MoodleAssignment[]> {
    const res = await this.callRest<{
      courses: Array<{
        id: number;
        assignments: MoodleAssignment[];
      }>;
    }>('mod_assign_get_assignments', {
      courseids: courseIds,
    });

    const allAssignments: MoodleAssignment[] = [];
    if (res && res.courses) {
      for (const course of res.courses) {
        allAssignments.push(...(course.assignments || []));
      }
    }
    return allAssignments;
  }

  /**
   * Obtiene las entregas (submissions) de una o varias tareas.
   */
  async getSubmissions(assignmentIds: number[]): Promise<Record<number, MoodleSubmission[]>> {
    const res = await this.callRest<MoodleAssignmentSubmissionsResponse>(
      'mod_assign_get_submissions',
      {
        assignmentids: assignmentIds,
      }
    );

    const result: Record<number, MoodleSubmission[]> = {};
    if (res && res.assignments) {
      for (const assign of res.assignments) {
        result[assign.assignmentid] = assign.submissions || [];
      }
    }
    return result;
  }

  /**
   * Descarga un archivo binario de Moodle usando el token de autenticación.
   */
  async downloadFile(fileUrl: string, allowReauth = true): Promise<Uint8Array> {
    if (!this.token && allowReauth && this.canReauthenticate()) {
      await this.refreshToken();
    }

    let url = fileUrl;
    if (!url.includes('token=')) {
      url = url.includes('?') ? `${url}&token=${this.token}` : `${url}?token=${this.token}`;
    } else if (!allowReauth) {
      url = url.replace(/([?&])token=[^&]*/i, `$1token=${this.token}`);
    }

    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({
        url,
        responseType: 'arraybuffer',
      });
      if ((res.status === 401 || res.status === 403) && allowReauth && this.canReauthenticate()) {
        await this.refreshToken();
        return this.downloadFile(fileUrl, false);
      }
      if (typeof res.data === 'string') {
        const binaryString = atob(res.data);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }
        return bytes;
      }
      return new Uint8Array(res.data as ArrayBuffer);
    } else {
      const targetUrl = resolveApiUrl(url);
      const res = await fetch(targetUrl);
      if ((res.status === 401 || res.status === 403) && allowReauth && this.canReauthenticate()) {
        await this.refreshToken();
        return this.downloadFile(fileUrl, false);
      }
      if (!res.ok) {
        throw new Error(`Error descargando archivo de Moodle: ${res.status} ${res.statusText}`);
      }
      const ab = await res.arrayBuffer();
      return new Uint8Array(ab);
    }
  }

  /**
   * Obtiene la entrega de un alumno en una tarea y procesa su contenido (Scratch .sb3, código, texto en línea).
   */
  async getSubmissionAnalysis(
    assignmentId: number,
    userId: number
  ): Promise<{
    assignmentId: number;
    userId: number;
    status: string;
    timeModified: string | null;
    onlineText?: string;
    files: Array<{
      filename: string;
      filesize: number;
      analysis?: AnalyzedSubmission;
    }>;
  }> {
    const submissionsMap = await this.getSubmissions([assignmentId]);
    const submissions = submissionsMap[assignmentId] || [];
    const sub = submissions.find((s) => s.userid === userId);

    if (!sub) {
      throw new Error(`No se encontró entrega para el alumno con ID ${userId} en la tarea ${assignmentId}`);
    }

    let onlineText: string | undefined;
    const analyzedFiles: Array<{
      filename: string;
      filesize: number;
      analysis?: AnalyzedSubmission;
    }> = [];

    if (sub.plugins) {
      for (const plugin of sub.plugins) {
        // Texto en línea
        if (plugin.type === 'onlinetext' && plugin.editorfields) {
          for (const field of plugin.editorfields) {
            if (field.text) {
              onlineText = SubmissionAnalyzer.cleanOnlineText(field.text);
            }
          }
        }

        // Archivos adjuntos
        if (plugin.type === 'file' && plugin.fileareas) {
          for (const area of plugin.fileareas) {
            if (area.files) {
              for (const file of area.files) {
                try {
                  const bytes = await this.downloadFile(file.fileurl);
                  const analysis = await defaultFormatRegistry.analyzeFile(
                    file.filename,
                    bytes,
                    file.mimetype
                  );
                  analyzedFiles.push({
                    filename: file.filename,
                    filesize: file.filesize,
                    analysis,
                  });
                } catch (err) {
                  analyzedFiles.push({
                    filename: file.filename,
                    filesize: file.filesize,
                    analysis: {
                      isScratch: false,
                      fileName: file.filename,
                      fileType: 'error',
                      content: `Error al descargar o procesar archivo: ${err instanceof Error ? err.message : String(err)}`,
                      lineCount: 0,
                    },
                  });
                }
              }
            }
          }
        }
      }
    }

    return {
      assignmentId,
      userId,
      status: sub.status,
      timeModified: sub.timemodified ? new Date(sub.timemodified * 1000).toISOString() : null,
      onlineText,
      files: analyzedFiles,
    };
  }

  /**
   * Envía un mensaje instantáneo a un usuario.
   */
  async sendInstantMessage(toUserId: number, text: string): Promise<SendMessageResult> {
    const res = await this.callRest<Array<{ msgid: number; conversationid?: number; errormessage?: string }>>(
      'core_message_send_instant_messages',
      {
        messages: [
          {
            touserid: toUserId,
            text,
            textformat: 1, // HTML format
          },
        ],
      }
    );

    if (!res || res.length === 0) {
      throw new Error('Respuesta vacía al enviar el mensaje');
    }

    const first = res[0];
    if (first.errormessage) {
      throw new Error(`Error enviando mensaje: ${first.errormessage}`);
    }

    return first;
  }

  /**
   * Califica o añade feedback a una entrega.
   * Si la tarea usa rúbrica nativa de Moodle, debe enviarse `rubricFillings`
   * para rellenar `advancedgradingdata`; de lo contrario Moodle ignora `grade`.
   */
  async saveGrade(params: {
    assignmentId: number;
    userId: number;
    grade: number;
    attemptNumber?: number;
    addAttempt?: number;
    workflowState?: string;
    applyToAll?: number;
    feedbackText?: string;
    rubricFillings?: MoodleRubricFilling[];
  }): Promise<boolean> {
    const payload: Record<string, unknown> = {
      assignmentid: params.assignmentId,
      userid: params.userId,
      grade: params.grade,
      attemptnumber: params.attemptNumber ?? -1,
      addattempt: params.addAttempt ?? 0,
      workflowstate: params.workflowState ?? 'graded',
      applytoall: params.applyToAll ?? 1,
      plugindata: {
        assignfeedbackcomments_editor: {
          text: params.feedbackText || '',
          format: 1,
        },
      },
    };

    if (params.rubricFillings && params.rubricFillings.length > 0) {
      payload.advancedgradingdata = {
        rubric: {
          criteria: params.rubricFillings.map((f) => ({
            criterionid: f.criterionId,
            fillings: [
              {
                criterionid: f.criterionId,
                levelid: f.levelId,
                remark: f.remark || '',
                remarkformat: 1,
              },
            ],
          })),
        },
      };
    }

    await this.callRest('mod_assign_save_grade', payload);

    return true;
  }

  /**
   * Obtiene la rúbrica nativa activa de Moodle de una tarea (si usa método "rubric")
   * mediante core_grading_get_definitions. Devuelve null si la tarea usa calificación
   * numérica simple u otro método sin rúbrica.
   */
  async getRubricDefinition(cmid: number): Promise<MoodleNativeRubric | null> {
    if (!cmid) return null;
    const res = await this.callRest<{
      areas?: Array<{
        cmid?: number;
        activemethod?: string;
        definitions?: Array<{
          id?: number;
          method?: string;
          name?: string;
          description?: string;
          rubric?: {
            rubric_criteria?: Array<{
              id: number;
              description?: string;
              levels?: Array<{
                id: number;
                score: number | string;
                definition?: string;
              }>;
            }>;
          };
        }>;
      }>;
    }>('core_grading_get_definitions', {
      cmids: [cmid],
      areaname: 'submissions',
      activeonly: 1,
    });

    const area = (res?.areas || []).find((a) => a.cmid === cmid) || res?.areas?.[0];
    if (!area) return null;
    if (area.activemethod && area.activemethod !== 'rubric') return null;

    const def = (area.definitions || []).find((d) => d.method === 'rubric' && d.rubric?.rubric_criteria?.length);
    if (!def || !def.rubric?.rubric_criteria) return null;

    const criteria = def.rubric.rubric_criteria
      .map((c) => ({
        id: Number(c.id),
        description: String(c.description || '').trim(),
        levels: (c.levels || [])
          .map((l) => ({
            id: Number(l.id),
            score: Number(l.score),
            definition: String(l.definition || '').trim(),
          }))
          .filter((l) => !Number.isNaN(l.id) && !Number.isNaN(l.score))
          .sort((a, b) => a.score - b.score),
      }))
      .filter((c) => !Number.isNaN(c.id) && c.levels.length > 0);

    if (criteria.length === 0) return null;

    return {
      definitionId: Number(def.id || 0),
      name: String(def.name || 'Rúbrica Moodle').trim(),
      description: def.description ? String(def.description).trim() : undefined,
      criteria,
    };
  }

  /**
   * Obtiene el libro de calificaciones de un curso (todos los alumnos o uno solo).
   * Usa gradereport_user_get_grade_items.
   */
  async getGradeItems(courseId: number, userId = 0): Promise<MoodleUserGrades[]> {
    const res = await this.callRest<{ usergrades?: MoodleUserGrades[] }>(
      'gradereport_user_get_grade_items',
      { courseid: courseId, userid: userId }
    );
    return res?.usergrades || [];
  }

  /**
   * Obtiene las calificaciones publicadas de una tarea (mod_assign_get_grades).
   */
  async getAssignmentGrades(assignmentId: number): Promise<MoodleAssignGrade[]> {
    const map = await this.getAssignmentsGrades([assignmentId]);
    return map[assignmentId] || [];
  }

  /**
   * Obtiene las calificaciones publicadas de varias tareas en una sola llamada (mod_assign_get_grades).
   */
  async getAssignmentsGrades(assignmentIds: number[]): Promise<Record<number, MoodleAssignGrade[]>> {
    if (assignmentIds.length === 0) return {};
    const res = await this.callRest<{
      assignments?: Array<{ assignmentid: number; grades: MoodleAssignGrade[] }>;
    }>('mod_assign_get_grades', { assignmentids: assignmentIds });
    const result: Record<number, MoodleAssignGrade[]> = {};
    if (res?.assignments) {
      for (const a of res.assignments) {
        result[a.assignmentid] = a.grades || [];
      }
    }
    return result;
  }

  /**
   * Lista los cuestionarios de uno o varios cursos (mod_quiz_get_quizzes_by_courses).
   */
  async getQuizzes(courseIds: number[]): Promise<MoodleQuiz[]> {
    const res = await this.callRest<{ quizzes?: MoodleQuiz[] }>(
      'mod_quiz_get_quizzes_by_courses',
      { courseids: courseIds }
    );
    return res?.quizzes || [];
  }

  /**
   * Intentos de un usuario en un cuestionario (mod_quiz_get_user_attempts).
   */
  async getQuizAttempts(quizId: number, userId: number): Promise<MoodleQuizAttempt[]> {
    const res = await this.callRest<{ attempts?: MoodleQuizAttempt[] }>(
      'mod_quiz_get_user_attempts',
      { quizid: quizId, userid: userId, status: 'all', includepreviews: 0 }
    );
    return res?.attempts || [];
  }

  /**
   * Revisión de un intento con todas sus preguntas (mod_quiz_get_attempt_review).
   */
  async getQuizAttemptReview(attemptId: number): Promise<MoodleQuizReview> {
    return await this.callRest<MoodleQuizReview>('mod_quiz_get_attempt_review', {
      attemptid: attemptId,
      page: -1,
    });
  }

  /**
   * Lista los foros de uno o varios cursos (mod_forum_get_forums_by_courses).
   */
  async getForums(courseIds: number[]): Promise<MoodleForum[]> {
    const res = await this.callRest<MoodleForum[]>('mod_forum_get_forums_by_courses', {
      courseids: courseIds,
    });
    return Array.isArray(res) ? res : [];
  }

  /**
   * Debates de un foro, más recientes primero (mod_forum_get_forum_discussions).
   */
  async getForumDiscussions(forumId: number, perPage = 20): Promise<MoodleForumDiscussion[]> {
    const res = await this.callRest<{ discussions?: MoodleForumDiscussion[] }>(
      'mod_forum_get_forum_discussions',
      { forumid: forumId, sortorder: -1, page: 0, perpage: perPage }
    );
    return res?.discussions || [];
  }

  /**
   * Mensajes de un debate (mod_forum_get_discussion_posts).
   */
  async getDiscussionPosts(discussionId: number): Promise<MoodleForumPost[]> {
    const res = await this.callRest<{ posts?: MoodleForumPost[] }>(
      'mod_forum_get_discussion_posts',
      { discussionid: discussionId, sortby: 'created', sortdirection: 'ASC' }
    );
    return res?.posts || [];
  }

  /**
   * Consulta eventos del calendario de Moodle (usado para sincronización compatible con EvaGrade).
   */
  async getCalendarEvents(options: {
    userevents?: number;
    siteevents?: number;
    timestart?: number;
    timeend?: number;
  }): Promise<MoodleCalendarEvent[]> {
    const res = await this.callRest<{ events?: MoodleCalendarEvent[] }>(
      'core_calendar_get_calendar_events',
      { options }
    );
    return res?.events || [];
  }

  /**
   * Crea eventos personales en el calendario de Moodle.
   */
  async createCalendarEvents(
    events: Array<{
      name: string;
      description: string;
      format: number;
      courseid: number;
      eventtype: string;
      timestart: number;
    }>
  ): Promise<MoodleCalendarEvent[]> {
    const res = await this.callRest<{ events?: MoodleCalendarEvent[] }>(
      'core_calendar_create_calendar_events',
      { events }
    );
    return res?.events || [];
  }

  /**
   * Lista las secciones y módulos de un curso mediante `core_course_get_contents`.
   * Se usa para elegir la sección destino al crear tareas/páginas y verificar su creación.
   */
  async getCourseSections(courseId: number): Promise<
    Array<{
      id?: number;
      section: number;
      name: string;
      visible: boolean;
      modules: Array<{
        id: number;
        name: string;
        modname: string;
        url?: string;
        hasRestriction?: boolean;
      }>;
    }>
  > {
    const raw = await this.callRest<
      Array<{
        id?: number;
        section?: number;
        name?: string;
        visible?: number;
        modules?: Array<{
          id: number;
          name?: string;
          modname?: string;
          url?: string;
          availabilityinfo?: string;
          availability?: string;
        }>;
      }>
    >('core_course_get_contents', { courseid: courseId });

    if (!Array.isArray(raw)) return [];
    return raw.map((sec, idx) => {
      const sectionNum = typeof sec.section === 'number' ? sec.section : idx;
      const fallbackName = sectionNum === 0 ? 'General' : `Tema ${sectionNum}`;
      return {
        ...(typeof sec.id === 'number' ? { id: sec.id } : {}),
        section: sectionNum,
        name: (sec.name || '').trim() || fallbackName,
        visible: sec.visible !== 0,
        modules: Array.isArray(sec.modules)
          ? sec.modules.map((m) => ({
              id: Number(m.id),
              name: String(m.name || ''),
              modname: String(m.modname || ''),
              ...(m.url ? { url: String(m.url) } : {}),
              ...(m.availabilityinfo || m.availability ? { hasRestriction: true } : {}),
            }))
          : [],
      };
    });
  }

  /**
   * Elimina eventos del calendario de Moodle.
   */
  async deleteCalendarEvents(events: Array<{ eventid: number; repeat: number }>): Promise<void> {
    await this.callRest('core_calendar_delete_calendar_events', { events });
  }
}
