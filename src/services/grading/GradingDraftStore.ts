import type { MoodleRubricFilling } from '../../types/moodle';

export type GradingDraftStatus = 'draft' | 'published' | 'error';
export type GradingConfidence = 'high' | 'medium' | 'low';

export interface RubricCriterionScore {
  criterion: string;
  points: number;
  maxPoints: number;
  reason?: string;
}

export interface PendingGradeItem {
  assignmentId: number;
  userId: number;
  studentName: string;
  grade: number;
  maxGrade: number;
  feedback: string;
  summary?: string;
  confidence?: GradingConfidence;
  model?: string;
  rubricFillings?: MoodleRubricFilling[];
  criteriaBreakdown?: RubricCriterionScore[];
  validationWarnings?: string[];
  /** True si la entrega no pudo leerse automáticamente (ej. .dwg o PDF escaneado): desmarcada por defecto al publicar. */
  needsManualReview?: boolean;
}

export interface PendingGradeApproval {
  id: string;
  assignmentId: number;
  cmid?: number;
  assignmentName?: string;
  model?: string;
  gradingWarning?: string;
  items: PendingGradeItem[];
  status: 'pending' | 'publishing' | 'published' | 'cancelled' | 'partial_error';
  resultSummary?: string;
}

export interface GradingDraft {
  assignmentId: number;
  cmid?: number;
  courseId?: number;
  assignmentName?: string;
  userId: number;
  studentName: string;
  grade: number;
  maxGrade: number;
  feedback: string;
  summary?: string;
  confidence?: GradingConfidence;
  model?: string;
  rubricFillings?: MoodleRubricFilling[];
  criteriaBreakdown?: RubricCriterionScore[];
  validationWarnings?: string[];
  needsManualReview?: boolean;
  status: GradingDraftStatus;
  updatedAt: string;
  errorMessage?: string;
}

const STORAGE_KEY_PREFIX = 'evapocket_grading_drafts_v1';

let activeProfileId: string | null = null;
// Fallback en memoria por perfil para entornos sin localStorage
const memoryStores = new Map<string, Record<string, GradingDraft[]>>();

function getStorageKey(): string {
  return activeProfileId ? `${STORAGE_KEY_PREFIX}:${activeProfileId}` : STORAGE_KEY_PREFIX;
}

function readAll(): Record<string, GradingDraft[]> {
  const key = getStorageKey();
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    }
  } catch {
    // fallback
  }
  return memoryStores.get(key) || {};
}

function writeAll(data: Record<string, GradingDraft[]>): void {
  const key = getStorageKey();
  memoryStores.set(key, data);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(data));
      return;
    }
  } catch {
    // fallback
  }
}

export class GradingDraftStore {
  /**
   * Aísla los borradores locales por perfil/sitio de Moodle activo para evitar
   * mezclar borradores entre distintos servidores Moodle.
   */
  static setActiveProfile(profileId: string | null): void {
    activeProfileId = profileId?.trim() || null;
  }

  static getActiveProfile(): string | null {
    return activeProfileId;
  }

  static getDrafts(assignmentId: number): GradingDraft[] {
    const all = readAll();
    return all[String(assignmentId)] || [];
  }

  static getDraft(assignmentId: number, userId: number): GradingDraft | undefined {
    return this.getDrafts(assignmentId).find((d) => d.userId === userId);
  }

  static saveDraft(draft: Omit<GradingDraft, 'updatedAt'> & { updatedAt?: string }): GradingDraft {
    const all = readAll();
    const key = String(draft.assignmentId);
    const list = all[key] ? [...all[key]] : [];
    const idx = list.findIndex((d) => d.userId === draft.userId);
    const prev = idx >= 0 ? list[idx] : undefined;
    const saved: GradingDraft = {
      ...prev,
      ...draft,
      courseId: draft.courseId ?? prev?.courseId,
      cmid: draft.cmid ?? prev?.cmid,
      assignmentName: draft.assignmentName ?? prev?.assignmentName,
      updatedAt: draft.updatedAt || new Date().toISOString(),
    };
    if (idx >= 0) {
      list[idx] = saved;
    } else {
      list.push(saved);
    }
    all[key] = list;
    writeAll(all);
    return saved;
  }

  static saveDrafts(drafts: Array<Omit<GradingDraft, 'updatedAt'> & { updatedAt?: string }>): GradingDraft[] {
    return drafts.map((d) => this.saveDraft(d));
  }

  static updateDraft(
    assignmentId: number,
    userId: number,
    patch: Partial<Pick<GradingDraft, 'grade' | 'feedback' | 'status' | 'errorMessage' | 'confidence' | 'summary'>>
  ): GradingDraft | null {
    const existing = this.getDraft(assignmentId, userId);
    if (!existing) return null;
    return this.saveDraft({
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  }

  static deleteDraft(assignmentId: number, userId: number): boolean {
    const all = readAll();
    const key = String(assignmentId);
    const list = all[key] || [];
    const next = list.filter((d) => d.userId !== userId);
    if (next.length === list.length) return false;
    if (next.length === 0) {
      delete all[key];
    } else {
      all[key] = next;
    }
    writeAll(all);
    return true;
  }

  static clearAssignmentDrafts(assignmentId: number): void {
    const all = readAll();
    delete all[String(assignmentId)];
    writeAll(all);
  }

  static clearAll(): void {
    writeAll({});
  }

  static listDraftAssignments(courseId?: number | null): Array<{
    assignmentId: number;
    assignmentName?: string;
    courseId?: number;
    total: number;
    draftCount: number;
    publishedCount: number;
    errorCount: number;
  }> {
    const all = readAll();
    return Object.entries(all)
      .map(([id, drafts]) => ({
        assignmentId: Number(id),
        assignmentName: drafts[0]?.assignmentName,
        courseId: drafts[0]?.courseId,
        total: drafts.length,
        draftCount: drafts.filter((d) => d.status === 'draft').length,
        publishedCount: drafts.filter((d) => d.status === 'published').length,
        errorCount: drafts.filter((d) => d.status === 'error').length,
      }))
      .filter((x) => x.total > 0 && (!courseId || x.courseId === courseId));
  }
}
