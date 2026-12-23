import type { PendingGradeApproval } from './GradingDraftStore';
import type { BatchGradingProgressInfo } from './BatchGrader';
import type { RubricAttachment } from '../../types/conversation';
import { KeepAwakeService } from '../device/KeepAwakeService';

export type GradingJobKind = 'grade' | 'rubric';

export type GradingJobStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface GradingQueueJob {
  id: string;
  kind: GradingJobKind;
  profileId: string;
  courseId: number;
  assignmentId: number;
  taskName: string;
  userId?: number;
  studentName?: string;
  status: GradingJobStatus;
  progressText: string;
  current: number;
  total: number;
  evaluatedCount: number;
  resultText?: string;
  pendingApproval?: PendingGradeApproval;
  rubric?: RubricAttachment;
  errorMessage?: string;
  createdAt: number;
  completedAt?: number;
}

export interface GradingJobRequest {
  kind?: GradingJobKind;
  profileId: string;
  courseId: number;
  assignmentId: number;
  taskName: string;
  userId?: number;
  studentName?: string;
}

export interface GradingJobExecutionCallbacks {
  onProgress: (text: string) => void;
  onStudentProgress: (info: BatchGradingProgressInfo) => void;
  signal: AbortSignal;
}

export interface GradingJobExecutionResult {
  text: string;
  pendingApproval?: PendingGradeApproval;
  rubric?: RubricAttachment;
}

export type GradingJobRunner = (
  callbacks: GradingJobExecutionCallbacks
) => Promise<GradingJobExecutionResult>;

export type EnqueueResult =
  | { enqueued: true; job: GradingQueueJob }
  | { enqueued: false; existingJob: GradingQueueJob };

interface PersistedGradingJob {
  id: string;
  kind?: GradingJobKind;
  profileId: string;
  courseId: number;
  assignmentId: number;
  taskName: string;
  userId?: number;
  studentName?: string;
  createdAt: number;
}

const STORAGE_KEY = 'evapocket_grading_queue_v1';

type Listener = () => void;

function isJobActive(job: GradingQueueJob): boolean {
  return job.status === 'queued' || job.status === 'running';
}

function isJobPersistable(job: GradingQueueJob): boolean {
  return job.status === 'queued' || job.status === 'running' || job.status === 'paused';
}

function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function jobsConflict(
  existing: GradingQueueJob,
  req: Pick<GradingJobRequest, 'kind' | 'profileId' | 'assignmentId' | 'userId'>
): boolean {
  if (!isJobActive(existing)) return false;
  const reqKind: GradingJobKind = req.kind ?? 'grade';
  if (existing.kind !== reqKind) return false;
  if (existing.profileId !== req.profileId || existing.assignmentId !== req.assignmentId) {
    return false;
  }
  // Si cualquiera de los dos cubre la tarea completa, o ambos apuntan al mismo alumno, hay conflicto.
  if (existing.userId === undefined || req.userId === undefined) return true;
  return existing.userId === req.userId;
}

/**
 * Cola secuencial (concurrency = 1) para correcciones de tareas con IA en segundo plano.
 * - Permite ejecutar consultas rápidas (0 tokens) y navegar por cursos/chats sin bloquear la UI.
 * - Impide encolar duplicados de tareas ya en curso o pendientes.
 * - Persiste tareas pendientes en localStorage para poder reanudarlas si Android cierra la app.
 * - Pausa automáticamente si se pierde la conexión de red y reanuda sola al recuperarla.
 */
export class GradingQueueManager {
  private jobs: GradingQueueJob[] = [];
  private runners = new Map<string, GradingJobRunner>();
  private abortControllers = new Map<string, AbortController>();
  private listeners = new Set<Listener>();
  private isProcessing = false;
  private keepAwakeActive = false;
  private isOfflinePaused = false;
  private seq = 0;
  private readonly persistEnabled: boolean;

  constructor(options?: { persist?: boolean; listenNetwork?: boolean }) {
    this.persistEnabled = options?.persist ?? true;
    this.isOfflinePaused = isOfflineNow();

    if (this.persistEnabled) {
      this.loadPersisted();
    }

    if ((options?.listenNetwork ?? true) && typeof window !== 'undefined') {
      window.addEventListener('offline', this.handleOffline);
      window.addEventListener('online', this.handleOnline);
    }
  }

  private handleOffline = (): void => {
    if (!this.isOfflinePaused) {
      this.isOfflinePaused = true;
      this.emit();
    }
  };

  private handleOnline = (): void => {
    if (this.isOfflinePaused) {
      this.isOfflinePaused = false;
      this.emit();
      void this.processNext();
    }
  };

  destroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('offline', this.handleOffline);
      window.removeEventListener('online', this.handleOnline);
    }
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): readonly GradingQueueJob[] => {
    return this.jobs;
  };

  getIsOfflinePaused = (): boolean => {
    return this.isOfflinePaused;
  };

  findActiveConflict(
    profileId: string,
    assignmentId: number,
    userId?: number,
    kind: GradingJobKind = 'grade'
  ): GradingQueueJob | undefined {
    return this.jobs.find((j) => jobsConflict(j, { kind, profileId, assignmentId, userId }));
  }

  enqueue(request: GradingJobRequest, runner: GradingJobRunner): EnqueueResult {
    const kind: GradingJobKind = request.kind ?? 'grade';
    const conflict = this.findActiveConflict(
      request.profileId,
      request.assignmentId,
      request.userId,
      kind
    );
    if (conflict) {
      return { enqueued: false, existingJob: conflict };
    }

    // Si había una tarea pausada (interrumpida) para la misma asignación y tipo, la reemplazamos limpiamente.
    const filtered = this.jobs.filter(
      (j) =>
        !(
          j.status === 'paused' &&
          j.kind === kind &&
          j.profileId === request.profileId &&
          j.assignmentId === request.assignmentId &&
          (j.userId === undefined || request.userId === undefined || j.userId === request.userId)
        )
    );

    const id = `grade-job-${Date.now()}-${++this.seq}`;
    const job: GradingQueueJob = {
      id,
      kind,
      profileId: request.profileId,
      courseId: request.courseId,
      assignmentId: request.assignmentId,
      taskName: request.taskName,
      ...(request.userId !== undefined ? { userId: request.userId } : {}),
      ...(request.studentName ? { studentName: request.studentName } : {}),
      status: 'queued',
      progressText: '',
      current: 0,
      total: 0,
      evaluatedCount: 0,
      createdAt: Date.now(),
    };

    this.runners.set(id, runner);
    this.jobs = [...filtered, job];
    this.persist();
    this.emit();
    this.syncKeepAwake();
    void this.processNext();

    return { enqueued: true, job };
  }

  /**
   * Reanuda una tarea que quedó en estado `paused` tras cerrarse la app o recargarse.
   */
  resume(jobId: string, runner: GradingJobRunner): boolean {
    const target = this.jobs.find((j) => j.id === jobId);
    if (!target || target.status !== 'paused') return false;

    const conflict = this.findActiveConflict(
      target.profileId,
      target.assignmentId,
      target.userId,
      target.kind
    );
    if (conflict) return false;

    this.runners.set(jobId, runner);
    this.updateJob(jobId, {
      status: 'queued',
      progressText: '',
      errorMessage: undefined,
    });
    this.syncKeepAwake();
    void this.processNext();
    return true;
  }

  cancel(jobId: string): void {
    const target = this.jobs.find((j) => j.id === jobId);
    if (!target || !isJobActive(target)) return;

    if (target.status === 'queued') {
      this.runners.delete(jobId);
      this.updateJob(jobId, {
        status: 'cancelled',
        completedAt: Date.now(),
      });
      this.syncKeepAwake();
      return;
    }

    const controller = this.abortControllers.get(jobId);
    controller?.abort();
  }

  dismiss(jobId: string): void {
    const target = this.jobs.find((j) => j.id === jobId);
    if (!target || isJobActive(target)) return;
    this.runners.delete(jobId);
    this.jobs = this.jobs.filter((j) => j.id !== jobId);
    this.persist();
    this.emit();
  }

  clearFinished(profileId?: string): void {
    const next = this.jobs.filter((j) => {
      if (isJobActive(j) || j.status === 'paused') return true;
      if (profileId && j.profileId !== profileId) return true;
      return false;
    });
    if (next.length !== this.jobs.length) {
      this.jobs = next;
      this.persist();
      this.emit();
    }
  }

  reset(): void {
    for (const controller of this.abortControllers.values()) {
      controller.abort();
    }
    this.abortControllers.clear();
    this.runners.clear();
    this.jobs = [];
    this.isProcessing = false;
    this.isOfflinePaused = isOfflineNow();
    this.seq = 0;
    this.persist();
    this.emit();
    this.syncKeepAwake();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private persist(): void {
    if (!this.persistEnabled || typeof localStorage === 'undefined') return;
    try {
      const toSave: PersistedGradingJob[] = this.jobs
        .filter(isJobPersistable)
        .map((j) => ({
          id: j.id,
          kind: j.kind,
          profileId: j.profileId,
          courseId: j.courseId,
          assignmentId: j.assignmentId,
          taskName: j.taskName,
          ...(j.userId !== undefined ? { userId: j.userId } : {}),
          ...(j.studentName ? { studentName: j.studentName } : {}),
          createdAt: j.createdAt,
        }));
      if (toSave.length === 0) {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
      }
    } catch {
      // ignore storage quota errors
    }
  }

  private loadPersisted(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as PersistedGradingJob[];
      if (!Array.isArray(parsed) || parsed.length === 0) return;

      this.jobs = parsed
        .filter(
          (item) =>
            item &&
            typeof item.id === 'string' &&
            typeof item.profileId === 'string' &&
            typeof item.assignmentId === 'number'
        )
        .map((item) => ({
          id: item.id,
          kind: item.kind === 'rubric' ? ('rubric' as const) : ('grade' as const),
          profileId: item.profileId,
          courseId: item.courseId,
          assignmentId: item.assignmentId,
          taskName: item.taskName,
          ...(item.userId !== undefined ? { userId: item.userId } : {}),
          ...(item.studentName ? { studentName: item.studentName } : {}),
          status: 'paused' as const,
          progressText: '',
          current: 0,
          total: 0,
          evaluatedCount: 0,
          createdAt: item.createdAt || Date.now(),
        }));
    } catch {
      // ignore malformed storage
    }
  }

  private updateJob(jobId: string, patch: Partial<GradingQueueJob>): void {
    let changed = false;
    this.jobs = this.jobs.map((j) => {
      if (j.id !== jobId) return j;
      changed = true;
      return { ...j, ...patch };
    });
    if (changed) {
      this.persist();
      this.emit();
    }
  }

  private syncKeepAwake(): void {
    const hasActive = this.jobs.some(isJobActive) && !this.isOfflinePaused;
    if (hasActive && !this.keepAwakeActive) {
      this.keepAwakeActive = true;
      KeepAwakeService.keepAwake().catch(() => {
        // ignore keepAwake error on unsupported platforms
      });
    } else if (!hasActive && this.keepAwakeActive) {
      this.keepAwakeActive = false;
      KeepAwakeService.allowSleep().catch(() => {
        // ignore allowSleep error
      });
    }
  }

  private async processNext(): Promise<void> {
    if (this.isProcessing) return;

    if (isOfflineNow()) {
      if (!this.isOfflinePaused) {
        this.isOfflinePaused = true;
        this.emit();
      }
      this.syncKeepAwake();
      return;
    }

    if (this.isOfflinePaused) {
      this.syncKeepAwake();
      return;
    }

    const nextJob = this.jobs.find((j) => j.status === 'queued');
    if (!nextJob) {
      this.syncKeepAwake();
      return;
    }

    const runner = this.runners.get(nextJob.id);
    if (!runner) {
      this.updateJob(nextJob.id, {
        status: 'paused',
      });
      void this.processNext();
      return;
    }

    this.isProcessing = true;
    const controller = new AbortController();
    this.abortControllers.set(nextJob.id, controller);

    this.updateJob(nextJob.id, {
      status: 'running',
    });

    try {
      const result = await runner({
        signal: controller.signal,
        onProgress: (text) => {
          this.updateJob(nextJob.id, { progressText: text });
        },
        onStudentProgress: (info) => {
          this.updateJob(nextJob.id, {
            current: info.current,
            total: info.total,
            evaluatedCount: info.evaluatedSoFar,
          });
        },
      });

      this.runners.delete(nextJob.id);
      const evaluatedCount = result.pendingApproval?.items.length ?? 0;
      const wasCancelled = controller.signal.aborted;

      this.updateJob(nextJob.id, {
        status: wasCancelled ? 'cancelled' : 'completed',
        resultText: result.text,
        pendingApproval: result.pendingApproval,
        rubric: result.rubric,
        evaluatedCount:
          evaluatedCount > 0
            ? evaluatedCount
            : this.jobs.find((j) => j.id === nextJob.id)?.evaluatedCount ?? 0,
        completedAt: Date.now(),
      });
    } catch (err) {
      // Si falló por pérdida de conexión (offline), devolvemos la tarea a `queued` conservando su runner
      // para que se reanude automáticamente cuando vuelva la red (los borradores previos ya están guardados).
      if (!controller.signal.aborted && (this.isOfflinePaused || isOfflineNow())) {
        this.isOfflinePaused = true;
        this.updateJob(nextJob.id, {
          status: 'queued',
          progressText: '',
        });
      } else {
        this.runners.delete(nextJob.id);
        const message = err instanceof Error ? err.message : String(err);
        this.updateJob(nextJob.id, {
          status: controller.signal.aborted ? 'cancelled' : 'error',
          errorMessage: message,
          completedAt: Date.now(),
        });
      }
    } finally {
      this.abortControllers.delete(nextJob.id);
      this.isProcessing = false;
      this.syncKeepAwake();
      if (!this.isOfflinePaused) {
        void this.processNext();
      }
    }
  }
}

export const gradingQueue = new GradingQueueManager();
