import type { PendingGradeApproval } from '../services/grading/GradingDraftStore';
import type { RubricCriterion } from '../services/grading/RubricStore';
import type { PendingCourseBlueprint } from './courseBlueprint';

export interface RubricAttachment {
  courseId?: number;
  assignmentId: number;
  taskTitle: string;
  criteria: RubricCriterion[];
  status: 'draft' | 'approved' | 'active';
  syncedToMoodle?: boolean;
}

export interface TaskListCardItem {
  id: number;
  courseId: number;
  name: string;
  dueDate: string | null;
  submittedCount?: number;
  gradedCount?: number;
  pendingToGrade?: number;
  hasRubric?: boolean;
  lastGradedModel?: string;
  feasibilityLevel?: 'partial' | 'unsupported';
  feasibilityWarning?: string;
}

export interface TaskListAttachment {
  courseId: number;
  courseName?: string;
  tasks: TaskListCardItem[];
}

export interface PendingGradingStudentItem {
  userId: number;
  studentName: string;
  submittedAt?: string | null;
  fileCount?: number;
  hasOnlineText?: boolean;
}

export interface PendingGradingListAttachment {
  courseId: number;
  assignmentId: number;
  taskName: string;
  hasRubric?: boolean;
  feasibilityWarning?: string;
  students: PendingGradingStudentItem[];
}

export interface BulkReminderRecipient {
  userId: number;
  fullname: string;
}

export interface PendingBulkReminder {
  id: string;
  courseId?: number;
  assignmentId?: number;
  assignmentName?: string;
  message: string;
  recipients: BulkReminderRecipient[];
  createdAt: string;
  status: 'pending' | 'sending' | 'sent' | 'cancelled' | 'partial_error';
  resultSummary?: string;
}

export type DraftContentKind =
  | 'assignment'
  | 'page'
  | 'section'
  | 'url'
  | 'forum'
  | 'label'
  | 'quiz'
  | 'grade_category'
  | 'file'
  | 'course_settings';

export type ForumType = 'general' | 'qanda' | 'single' | 'eachuser';

export interface CourseSectionOption {
  section: number;
  name: string;
}

export interface PendingContentPublish {
  id: string;
  kind: DraftContentKind;
  courseId: number;
  courseName?: string;
  section: number;
  /** Solo para secciones (`kind === 'section'`): crear nueva al final o editar una existente. */
  sectionMode?: 'create' | 'edit';
  /** En secciones (ej. formato semanal o solo cambio de visibilidad), conserva el título actual/automático de Moodle. */
  keepDefaultTitle?: boolean;
  availableSections?: CourseSectionOption[];
  title: string;
  introHtml: string;
  /** Contenido principal cuando kind === 'page'. */
  pageHtml?: string;
  /** URL destino cuando kind === 'url'. */
  externalUrl?: string;
  /** Tipo de foro cuando kind === 'forum'. */
  forumType?: ForumType;
  /** Bloque de preguntas en formato GIFT cuando kind === 'quiz'. */
  giftText?: string;
  /** Opcional (kind === 'quiz'): cmid de un cuestionario existente al que añadir las preguntas GIFT sin crear uno nuevo. */
  targetQuizCmid?: number;
  /** Intentos permitidos en cuestionario (0 = ilimitados). */
  quizAttempts?: number;
  /** Categoría de calificación destino (nombre o ID) para tareas y cuestionarios. */
  gradeCategory?: string;
  /** Peso porcentual (0-100) cuando kind === 'grade_category'. */
  categoryWeight?: number;
  /** Nombre del archivo (ej. plantilla.py, guia.html) cuando kind === 'file'. */
  fileName?: string;
  /** Contenido de texto del archivo cuando kind === 'file'. */
  fileContent?: string;
  /** Formato del curso ('topics' | 'weeks') cuando kind === 'course_settings'. */
  courseFormat?: 'topics' | 'weeks';
  /** Fecha de inicio del curso (YYYY-MM-DDTHH:mm) cuando kind === 'course_settings'. */
  courseStartDateIso?: string | null;
  /** Solo para tareas (mod_assign): fecha ISO YYYY-MM-DDTHH:mm o null. */
  dueDateIso?: string | null;
  maxGrade?: number;
  submissionTypes?: { file: boolean; onlineText: boolean };
  /** false por defecto (oculto al alumnado para revisión previa). */
  visible: boolean;
  status: 'pending' | 'publishing' | 'published' | 'cancelled' | 'error';
  createdCmid?: number;
  createdUrl?: string;
  resultSummary?: string;
}

export interface CourseReviewAction {
  id: string;
  label: string;
  prompt: string;
  mode: 'send' | 'prefill';
  emphasis?: 'primary' | 'secondary';
}

export interface CourseReviewMetric {
  label: string;
  tone?: 'neutral' | 'warning' | 'success';
}

export interface CourseReviewAttachment {
  scope: 'course' | 'all';
  courseId: number;
  courseName: string;
  stage: 'empty' | 'planning' | 'active';
  headline: string;
  metrics: CourseReviewMetric[];
  actions: CourseReviewAction[];
}

export interface MissingSubmissionTaskRef {
  id: number;
  name: string;
  restricted?: boolean;
}

export interface MissingSubmissionStudentItem {
  userId: number;
  studentName: string;
  missingTasks: Array<{
    id: number;
    name: string;
    status?: 'draft' | 'not_submitted';
  }>;
}

export interface MissingSubmissionsAttachment {
  courseId: number;
  courseName: string;
  assignmentId?: number;
  taskName?: string;
  totalStudents: number;
  totalTasks: number;
  allTasks?: MissingSubmissionTaskRef[];
  students: MissingSubmissionStudentItem[];
}

export interface GradebookAuditIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
  suggestedActionPrompt?: string;
  suggestedActionLabel?: string;
}

export interface GradebookAuditCategoryNode {
  id: string;
  name: string;
  depth: number;
  aggregation?: string;
  weight?: number | null;
  maxGrade?: number | null;
  itemCount: number;
  isCourseRoot?: boolean;
}

export interface GradebookAuditAttachment {
  courseId: number;
  courseName: string;
  source: 'web_tree' | 'rest_items';
  totalItems: number;
  totalCategories: number;
  uncategorizedItems: string[];
  categories: GradebookAuditCategoryNode[];
  issues: GradebookAuditIssue[];
  healthy: boolean;
}

export interface GradebookExplorerStudentItem {
  userId: number;
  studentName: string;
  scoreOn10: number | null;
  items: Array<{
    id: number;
    name: string;
    grade: number | null;
    maxGrade: number;
    scoreOn10: number | null;
  }>;
}

export interface GradebookExplorerCategory {
  id: string;
  name: string;
  depth?: number;
  parentId?: string | null;
  aggregation?: string;
  weight?: number | null;
  isCourseTotal?: boolean;
  averageOn10: number | null;
  passRatePct: number | null;
  gradedStudentsCount: number;
  atRiskCount: number;
  students: GradebookExplorerStudentItem[];
}

export interface GradebookExplorerAttachment {
  courseId: number;
  courseName: string;
  totalStudents: number;
  categories: GradebookExplorerCategory[];
}

export interface StoredChatMessage {
  id: string;
  sender: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: string;
  pendingApproval?: PendingGradeApproval;
  pendingBulkReminder?: PendingBulkReminder;
  pendingContentPublish?: PendingContentPublish;
  pendingCourseBlueprint?: PendingCourseBlueprint;
  taskList?: TaskListAttachment;
  pendingGradingList?: PendingGradingListAttachment;
  rubric?: RubricAttachment;
  courseReview?: CourseReviewAttachment;
  missingSubmissions?: MissingSubmissionsAttachment;
  gradebookAudit?: GradebookAuditAttachment;
  gradebookExplorer?: GradebookExplorerAttachment;
}

export interface ConversationMeta {
  id: string;
  profileId: string;
  courseId: number | null;
  courseName?: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

export interface ConversationRecord extends ConversationMeta {
  messages: StoredChatMessage[];
}
