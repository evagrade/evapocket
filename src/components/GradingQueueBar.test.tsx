import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { GradingQueueBar } from './GradingQueueBar';
import type { GradingQueueJob } from '../services/grading/GradingQueueService';

describe('GradingQueueBar', () => {
  it('no renderiza nada cuando la cola está vacía', () => {
    const { container } = render(
      <GradingQueueBar
        jobs={[]}
        onReviewJob={vi.fn()}
        onCancelJob={vi.fn()}
        onDismissJob={vi.fn()}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('con una sola tarea terminada muestra el botón Revisar en la misma línea sin desplegar', () => {
    const onReviewJob = vi.fn();
    const job: GradingQueueJob = {
      id: 'j-one',
      kind: 'grade',
      profileId: 'p1',
      courseId: 10,
      assignmentId: 103,
      taskName: 'Reto Único',
      status: 'completed',
      progressText: '',
      current: 4,
      total: 4,
      evaluatedCount: 4,
      resultText: 'Evaluadas 4 entregas',
      createdAt: 3000,
      completedAt: 4000,
    };

    render(
      <GradingQueueBar
        jobs={[job]}
        onReviewJob={onReviewJob}
        onCancelJob={vi.fn()}
        onDismissJob={vi.fn()}
      />
    );

    expect(screen.getByText('Reto Único')).toBeInTheDocument();
    expect(screen.getByText('4 evaluadas')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Revisar/i }));
    expect(onReviewJob).toHaveBeenCalledWith(job);
  });

  it('con una sola tarea en curso muestra pill fija de progreso, sub-línea en vivo, barra de progreso y permite desplegar detalle', () => {
    const runningJob: GradingQueueJob = {
      id: 'j-run',
      kind: 'grade',
      profileId: 'p1',
      courseId: 10,
      assignmentId: 104,
      taskName: 'Actividad muy larga con título que se trunca en pantallas de móvil pequeñas',
      status: 'running',
      progressText: 'Evaluando a Ana López (3/12)...',
      current: 3,
      total: 12,
      evaluatedCount: 2,
      createdAt: 1000,
    };

    render(
      <GradingQueueBar
        jobs={[runningJob]}
        onReviewJob={vi.fn()}
        onCancelJob={vi.fn()}
        onDismissJob={vi.fn()}
      />
    );

    expect(screen.getByText('3/12')).toBeInTheDocument();
    expect(screen.getByText('Evaluando a Ana López (3/12)...')).toBeInTheDocument();
    const progressbar = screen.getByRole('progressbar');
    expect(progressbar).toHaveAttribute('aria-valuenow', '3');
    expect(progressbar).toHaveAttribute('aria-valuemax', '12');

    // Incluso con 1 tarea, tocar la barra despliega el popover con el detalle completo
    fireEvent.click(screen.getByRole('button', { name: /Desplegar cola de tareas/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('plegada ocupa una sola línea con resumen y al desplegar muestra el popover flotante completo', () => {
    const onReviewJob = vi.fn();
    const onCancelJob = vi.fn();
    const onDismissJob = vi.fn();
    const onClearFinished = vi.fn();

    const jobs: GradingQueueJob[] = [
      {
        id: 'j1',
        kind: 'grade',
        profileId: 'p1',
        courseId: 10,
        assignmentId: 101,
        taskName: 'Reto 1',
        status: 'running',
        progressText: 'Evaluando 2/5',
        current: 2,
        total: 5,
        evaluatedCount: 1,
        createdAt: 1000,
      },
      {
        id: 'j2',
        kind: 'rubric',
        profileId: 'p1',
        courseId: 10,
        assignmentId: 102,
        taskName: 'Reto 2',
        status: 'queued',
        progressText: '',
        current: 0,
        total: 0,
        evaluatedCount: 0,
        createdAt: 2000,
      },
      {
        id: 'j3',
        kind: 'grade',
        profileId: 'p1',
        courseId: 10,
        assignmentId: 103,
        taskName: 'Reto 3',
        status: 'completed',
        progressText: '',
        current: 4,
        total: 4,
        evaluatedCount: 4,
        resultText: 'Evaluadas 4 entregas',
        createdAt: 3000,
        completedAt: 4000,
      },
    ];

    render(
      <GradingQueueBar
        jobs={jobs}
        onReviewJob={onReviewJob}
        onCancelJob={onCancelJob}
        onDismissJob={onDismissJob}
        onClearFinished={onClearFinished}
      />
    );

    // Plegada por defecto: muestra el título, la pill de progreso fija y los badges sin diálogo abierto
    expect(screen.getByText('Reto 1')).toBeInTheDocument();
    expect(screen.getByText('2/5')).toBeInTheDocument();
    expect(screen.getByText('Evaluando 2/5')).toBeInTheDocument();
    expect(screen.getByText(/\+1 en cola · ✅ 1 listas/i)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Al pulsar desplegar se abre el popover flotante con todas las tareas
    const toggleButtons = screen.getAllByRole('button', { name: /Desplegar cola de tareas/i });
    fireEvent.click(toggleButtons[0]);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('📐 Reto 2')).toBeInTheDocument();
    expect(screen.getByText('Reto 3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Cancelar Reto 1/i }));
    expect(onCancelJob).toHaveBeenCalledWith('j1');

    fireEvent.click(screen.getByRole('button', { name: /Descartar Reto 3/i }));
    expect(onDismissJob).toHaveBeenCalledWith('j3');

    fireEvent.click(screen.getByRole('button', { name: /Limpiar terminadas/i }));
    expect(onClearFinished).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Revisar/i }));
    expect(onReviewJob).toHaveBeenCalledWith(jobs[2]);
    // Al pulsar Revisar se repliega automáticamente
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('muestra aviso offline y botón de reanudar en tareas interrumpidas al desplegar', () => {
    const onResumeJob = vi.fn();
    const pausedJob: GradingQueueJob = {
      id: 'j-paused',
      kind: 'grade',
      profileId: 'p1',
      courseId: 10,
      assignmentId: 501,
      taskName: 'Reto Interrumpido',
      status: 'paused',
      progressText: '',
      current: 0,
      total: 0,
      evaluatedCount: 0,
      createdAt: 1000,
    };
    const queuedJob: GradingQueueJob = {
      ...pausedJob,
      id: 'j-queued',
      assignmentId: 502,
      taskName: 'Reto En Cola',
      status: 'queued',
    };

    render(
      <GradingQueueBar
        jobs={[pausedJob, queuedJob]}
        isOfflinePaused={true}
        onReviewJob={vi.fn()}
        onResumeJob={onResumeJob}
        onCancelJob={vi.fn()}
        onDismissJob={vi.fn()}
      />
    );

    expect(screen.getByText(/Sin conexión/i)).toBeInTheDocument();
    const toggleButtons = screen.getAllByRole('button', { name: /Desplegar cola de tareas/i });
    fireEvent.click(toggleButtons[0]);

    fireEvent.click(screen.getByRole('button', { name: /Reanudar/i }));
    expect(onResumeJob).toHaveBeenCalledWith(pausedJob);
  });
});
