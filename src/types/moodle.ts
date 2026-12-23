export type AuthType = 'token' | 'session_cookie' | 'credentials';

export interface EnabledCourseRef {
  id: number;
  name: string;
  shortname?: string;
}

export interface MoodleProfile {
  id: string; // ej: 'moodle-secundaria', 'moodle-campus'
  name: string; // ej: 'Moodle IES'
  baseUrl: string; // ej: 'https://moodle.tu-centro.edu'
  authType: AuthType;
  credentials: {
    token?: string;
    username?: string;
    password?: string;
    cookie?: string;
    sesskey?: string;
  };
  defaultCourses?: Record<string, number>; // Ej: { '1ESO': 385141, '2ESO': 385142 }
  enabledCourses?: EnabledCourseRef[]; // Cursos habilitados para trabajar con la IA (vacío = todos)
  activeCourseId?: number | null; // Curso activo seleccionado en la barra del chat
  active?: boolean;
}

export interface MoodleSiteInfo {
  sitename: string;
  username: string;
  firstname: string;
  lastname: string;
  fullname: string;
  lang: string;
  userid: number;
  siteurl: string;
  userpictureurl?: string;
  release?: string;
  version?: string;
}

export interface MoodleUserRole {
  roleid: number;
  name: string;
  shortname: string;
}

export interface MoodleEnrolledUser {
  id: number;
  username?: string;
  firstname?: string;
  lastname?: string;
  fullname: string;
  email?: string;
  roles?: MoodleUserRole[];
}

export interface MoodleCourse {
  id: number;
  shortname: string;
  fullname: string;
  displayname?: string;
  enrolledusercount?: number;
  idnumber?: string;
  visible?: number;
  summary?: string;
}

export interface MoodleAssignmentConfig {
  id?: number;
  assignment?: number;
  plugin: string;
  subtype: string;
  name: string;
  value: string;
}

export interface MoodleAssignment {
  id: number;
  cmid: number;
  course: number;
  name: string;
  nosubmissions: number;
  duedate: number;
  cutoffdate: number;
  gradingduedate: number;
  allowsubmissionsfromdate?: number;
  grade?: number;
  markingworkflow?: number;
  markingallocation?: number;
  intro?: string;
  introformat?: number;
  configs?: MoodleAssignmentConfig[];
}

export interface MoodleSubmissionPlugin {
  type: string;
  name: string;
  fileareas?: Array<{
    area: string;
    files?: Array<{
      filename: string;
      filepath: string;
      filesize: number;
      fileurl: string;
      timemodified: number;
      mimetype?: string;
    }>;
  }>;
  editorfields?: Array<{
    name: string;
    description: string;
    text: string;
    format: number;
  }>;
}

export interface MoodleSubmission {
  id: number;
  userid: number;
  attemptnumber: number;
  timecreated: number;
  timemodified: number;
  status: 'submitted' | 'draft' | 'new' | 'reopened';
  groupid: number;
  plugins?: MoodleSubmissionPlugin[];
}

export interface MoodleAssignmentSubmissionsResponse {
  assignments: Array<{
    assignmentid: number;
    submissions: MoodleSubmission[];
  }>;
  warnings?: Array<{
    item: string;
    itemid: number;
    warningcode: string;
    message: string;
  }>;
}

export interface SendMessageResult {
  msgid: number;
  conversationid?: number;
  errormessage?: string;
}

export interface MoodleGradeItem {
  id: number;
  itemname: string | null;
  itemtype: string;
  itemmodule?: string | null;
  graderaw: number | null;
  gradeformatted?: string;
  grademin?: number;
  grademax: number;
  percentageformatted?: string;
  feedback?: string;
}

export interface MoodleUserGrades {
  userid: number;
  userfullname?: string;
  courseid?: number;
  gradeitems: MoodleGradeItem[];
}

export interface MoodleAssignGrade {
  id: number;
  userid: number;
  attemptnumber: number;
  timemodified: number;
  grade: string;
}

export interface MoodleQuiz {
  id: number;
  course: number;
  coursemodule: number;
  name: string;
  intro?: string;
  timeopen?: number;
  timeclose?: number;
  timelimit?: number;
  grade?: number;
  sumgrades?: number;
  attempts?: number;
}

export interface MoodleQuizAttempt {
  id: number;
  quiz: number;
  userid: number;
  attempt: number;
  state: string;
  timestart: number;
  timefinish: number;
  sumgrades: number | null;
}

export interface MoodleQuizReviewQuestion {
  slot: number;
  type: string;
  state?: string;
  status?: string;
  mark?: string | number | null;
  maxmark?: number;
  html?: string;
}

export interface MoodleQuizReview {
  grade: string | number | false;
  attempt: MoodleQuizAttempt;
  questions: MoodleQuizReviewQuestion[];
}

export interface MoodleForum {
  id: number;
  course: number;
  name: string;
  type?: string;
  intro?: string;
  numdiscussions?: number;
}

export interface MoodleForumDiscussion {
  id: number;
  discussion: number;
  name: string;
  subject?: string;
  userfullname?: string;
  created: number;
  modified: number;
  numreplies?: number;
  message?: string;
}

export interface MoodleForumPost {
  id: number;
  subject?: string;
  message?: string;
  parentid?: number;
  timecreated: number;
  author?: { fullname?: string };
}

export interface MoodleCalendarEvent {
  id: number;
  name: string;
  description?: string;
  format?: number;
  courseid?: number;
  eventtype?: string;
  timestart?: number;
  timemodified?: number;
}

export interface MoodleRubricLevel {
  id: number;
  score: number;
  definition: string;
}

export interface MoodleRubricCriterion {
  id: number;
  description: string;
  levels: MoodleRubricLevel[];
}

export interface MoodleNativeRubric {
  definitionId: number;
  name: string;
  description?: string;
  criteria: MoodleRubricCriterion[];
}

export interface MoodleRubricFilling {
  criterionId: number;
  levelId: number;
  remark?: string;
}
