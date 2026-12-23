import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GradingQueueManager } from './GradingQueueService';
import { KeepAwakeService } from '../device/KeepAwakeService';

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('GradingQueueManager', () => {
  let queue: GradingQueueManager;

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    vi.spyOn(KeepAwakeService, 'keepAwake').mockResolvedValue();
    vi.spyOn(KeepAwakeService, 'allowSleep').mockResolvedValue();
    queue = new GradingQueueManager({ persist: true, listenNetwork: true });
  });

  it('ejecuta tareas encoladas de forma secuencial (FIFO) y notifica progreso y resultado', async () => {
    const order: string[] = [];
    const d1 = createDeferred<{ text: string }>();
    const d2 = createDeferred<{ text: string }>();

    const r1 = queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 101, taskName: 'Reto 1' },
      async ({ onProgress, onStudentProgress }) => {
        order.push('start-1');
        onProgress('Evaluando 1/2');
        onStudentProgress({ current: 1, total: 2, studentName: 'Ana', evaluatedSoFar: 0 });
        const res = await d1.promise;
        order.push('end-1');
        return res;
      }
    );

    const r2 = queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 102, taskName: 'Reto 2' },
      async () => {
        order.push('start-2');
        const res = await d2.promise;
        order.push('end-2');
        return res;
      }
    );

    expect(r1.enqueued).toBe(true);
    expect(r2.enqueued).toBe(true);
    expect(order).toEqual(['start-1']);

    const snapDuring = queue.getSnapshot();
    expect(snapDuring[0].status).toBe('running');
    expect(snapDuring[0].current).toBe(1);
    expect(snapDuring[0].total).toBe(2);
    expect(snapDuring[1].status).toBe('queued');

    d1.resolve({ text: 'Reto 1 listo' });
    await vi.waitFor(() => {
      expect(queue.getSnapshot()[0].status).toBe('completed');
      expect(queue.getSnapshot()[1].status).toBe('running');
    });

    d2.resolve({ text: 'Reto 2 listo' });
    await vi.waitFor(() => {
      expect(queue.getSnapshot()[1].status).toBe('completed');
    });

    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
    expect(KeepAwakeService.keepAwake).toHaveBeenCalledTimes(1);
    expect(KeepAwakeService.allowSleep).toHaveBeenCalledTimes(1);
  });

  it('impide volver a encolar una tarea que ya está en cola o procesándose', async () => {
    const d1 = createDeferred<{ text: string }>();

    const first = queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 201, taskName: 'Práctica 1' },
      async () => d1.promise
    );
    expect(first.enqueued).toBe(true);

    // Misma tarea completa -> rechazada
    const dupFull = queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 201, taskName: 'Práctica 1' },
      async () => ({ text: 'dup' })
    );
    expect(dupFull.enqueued).toBe(false);

    // Alumno concreto de la misma tarea mientras corre la tarea completa -> rechazada
    const dupStudent = queue.enqueue(
      {
        profileId: 'p1',
        courseId: 10,
        assignmentId: 201,
        taskName: 'Práctica 1',
        userId: 55,
        studentName: 'Lucía',
      },
      async () => ({ text: 'dup student' })
    );
    expect(dupStudent.enqueued).toBe(false);

    // Una vez terminada, sí se puede volver a encolar
    d1.resolve({ text: 'Hecho' });
    await vi.waitFor(() => {
      expect(queue.getSnapshot()[0].status).toBe('completed');
    });

    const again = queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 201, taskName: 'Práctica 1' },
      async () => ({ text: 'Segunda pasada' })
    );
    expect(again.enqueued).toBe(true);
  });

  it('permite cancelar una tarea en cola y abortar una en ejecución', async () => {
    const d1 = createDeferred<{ text: string }>();
    let receivedSignal: AbortSignal | null = null;

    const j1 = queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 301, taskName: 'Tarea A' },
      async ({ signal }) => {
        receivedSignal = signal;
        return d1.promise;
      }
    );
    const j2 = queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 302, taskName: 'Tarea B' },
      async () => ({ text: 'No debería correr' })
    );

    if (!j1.enqueued || !j2.enqueued) throw new Error('expected enqueued');

    // Cancelar la que está en cola
    queue.cancel(j2.job.id);
    expect(queue.getSnapshot().find((j) => j.id === j2.job.id)?.status).toBe('cancelled');

    // Abortar la que está en curso
    queue.cancel(j1.job.id);
    expect(receivedSignal?.aborted).toBe(true);

    d1.resolve({ text: 'Parcial guardado' });
    await vi.waitFor(() => {
      expect(queue.getSnapshot().find((j) => j.id === j1.job.id)?.status).toBe('cancelled');
    });
    expect(queue.getSnapshot().find((j) => j.id === j1.job.id)?.resultText).toBe('Parcial guardado');
  });

  it('permite descartar tareas terminadas sin afectar las activas', async () => {
    const d1 = createDeferred<{ text: string }>();
    const j1 = queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 401, taskName: 'Tarea 1' },
      async () => d1.promise
    );
    if (!j1.enqueued) throw new Error('expected enqueued');

    // No debe descartar mientras está activa
    queue.dismiss(j1.job.id);
    expect(queue.getSnapshot()).toHaveLength(1);

    d1.resolve({ text: 'OK' });
    await vi.waitFor(() => {
      expect(queue.getSnapshot()[0].status).toBe('completed');
    });

    queue.dismiss(j1.job.id);
    expect(queue.getSnapshot()).toHaveLength(0);
    queue.destroy();
  });

  it('persiste tareas activas en localStorage y las restaura como pausadas para reanudar tras reinicio', async () => {
    const d1 = createDeferred<{ text: string }>();
    queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 501, taskName: 'Reto Persistido' },
      async () => d1.promise
    );
    expect(localStorage.getItem('evapocket_grading_queue_v1')).toContain('Reto Persistido');
    queue.destroy();

    // Simular reinicio de la app creando un nuevo manager que lee localStorage
    const restored = new GradingQueueManager({ persist: true, listenNetwork: false });
    const snap = restored.getSnapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0].status).toBe('paused');
    expect(snap[0].taskName).toBe('Reto Persistido');

    // Reanudar la tarea restaurada
    const resumed = restored.resume(snap[0].id, async () => ({ text: 'Reanudada con éxito' }));
    expect(resumed).toBe(true);
    await vi.waitFor(() => {
      expect(restored.getSnapshot()[0].status).toBe('completed');
    });
    expect(localStorage.getItem('evapocket_grading_queue_v1')).toBeNull();
    restored.destroy();
  });

  it('pausa automáticamente al quedarse offline y reanuda al volver la conexión', async () => {
    let executed = false;
    window.dispatchEvent(new Event('offline'));
    expect(queue.getIsOfflinePaused()).toBe(true);

    queue.enqueue(
      { profileId: 'p1', courseId: 10, assignmentId: 601, taskName: 'Tarea Offline' },
      async () => {
        executed = true;
        return { text: 'Lista tras volver red' };
      }
    );

    // Permanece en cola sin ejecutarse mientras esté offline
    await Promise.resolve();
    expect(executed).toBe(false);
    expect(queue.getSnapshot()[0].status).toBe('queued');

    // Al volver la red, se ejecuta automáticamente
    window.dispatchEvent(new Event('online'));
    expect(queue.getIsOfflinePaused()).toBe(false);
    await vi.waitFor(() => {
      expect(queue.getSnapshot()[0].status).toBe('completed');
    });
    expect(executed).toBe(true);
    queue.destroy();
  });

  it('encola generación de rúbricas (kind="rubric") sin duplicados y devuelve el adjunto rubric', async () => {
    const d1 = createDeferred<{ text: string; rubric: { courseId: number; assignmentId: number; taskTitle: string; status: 'draft'; syncedToMoodle: boolean; criteria: [] } }>();
    const r1 = queue.enqueue(
      { kind: 'rubric', profileId: 'p1', courseId: 10, assignmentId: 701, taskName: 'Práctica Web' },
      async () => d1.promise
    );
    expect(r1.enqueued).toBe(true);

    // Duplicado de rúbrica para la misma tarea -> rechazado
    const dupRubric = queue.enqueue(
      { kind: 'rubric', profileId: 'p1', courseId: 10, assignmentId: 701, taskName: 'Práctica Web' },
      async () => ({ text: 'dup' })
    );
    expect(dupRubric.enqueued).toBe(false);

    d1.resolve({
      text: 'Rúbrica generada',
      rubric: {
        courseId: 10,
        assignmentId: 701,
        taskTitle: 'Práctica Web',
        status: 'draft',
        syncedToMoodle: false,
        criteria: [],
      },
    });

    await vi.waitFor(() => {
      expect(queue.getSnapshot()[0].status).toBe('completed');
    });
    expect(queue.getSnapshot()[0].rubric?.taskTitle).toBe('Práctica Web');
    queue.destroy();
  });
});
