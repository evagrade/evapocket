import type { ForumType } from './conversation';

export type BlueprintItemKind = 'page' | 'assignment' | 'url' | 'forum' | 'label' | 'quiz' | 'file';

export interface CourseBlueprintItem {
  tempId: string;
  kind: BlueprintItemKind;
  title: string;
  /** Descripción breve o instrucciones para generar el HTML al construir. */
  brief: string;
  /** HTML ya redactado (opcional; si no existe, se genera a partir de brief). */
  html?: string;
  externalUrl?: string;
  forumType?: ForumType;
  dueDateIso?: string | null;
  maxGrade?: number;
  gradeCategory?: string;
  giftText?: string;
  quizAttempts?: number;
  fileName?: string;
  fileContent?: string;
  visible: boolean;
  /** Permite marcar/desmarcar elementos concretos antes de construir. */
  enabled: boolean;
}

export interface CourseBlueprintSection {
  tempId: string;
  mode: 'create' | 'edit';
  targetSectionNumber?: number;
  title: string;
  /** En formato semanal (`weeks`), conserva el rango de fechas automático de Moodle. */
  keepDefaultTitle?: boolean;
  summaryHtml?: string;
  visible: boolean;
  /** Permite construir de forma incremental (ej. solo Semanas 1-4 hoy). */
  enabled: boolean;
  items: CourseBlueprintItem[];
}

export interface CourseBlueprintResultItem {
  tempId: string;
  kind: 'section' | BlueprintItemKind;
  label: string;
  status: 'created' | 'skipped_existing' | 'failed';
  sectionNumber?: number;
  url?: string;
  error?: string;
}

export interface CourseBlueprintProgress {
  current: number;
  total: number;
  currentLabel: string;
}

export interface PendingCourseBlueprint {
  id: string;
  courseId: number;
  courseName?: string;
  title: string;
  courseFormat?: 'topics' | 'weeks';
  defaultVisible: boolean;
  sections: CourseBlueprintSection[];
  status: 'pending' | 'building' | 'completed' | 'partial_error' | 'cancelled';
  progress?: CourseBlueprintProgress;
  results?: CourseBlueprintResultItem[];
  resultSummary?: string;
}
