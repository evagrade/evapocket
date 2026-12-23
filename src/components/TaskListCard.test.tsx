import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskListCard } from './TaskListCard';
import { HiddenGradingTasksStore } from '../services/storage/hiddenGradingTasksStore';
import type { TaskListAttachment } from '../types/conversation';

const SAMPLE_LIST: TaskListAttachment = {
  courseId: 385143,
  courseName: '3º ESO PIAR',
  tasks: [
    {
      id: 101,
      courseId: 385143,
      name: 'Actividad 1: Variables',
      dueDate: '2026-11-20T23:00:00.000Z',
      submittedCount: 20,
      gradedCount: 20,
      pendingToGrade: 0,
      hasRubric: true,
    },
    {
      id: 102,
      courseId: 385143,
      name: 'Actividad 2: Bucles',
      dueDate: '2026-11-25T23:00:00.000Z',
      submittedCount: 18,
      gradedCount: 12,
      pendingToGrade: 6,
      hasRubric: false,
    },
    {
      id: 103,
      courseId: 385143,
      name: 'Actividad 3: Funciones',
      dueDate: null,
      submittedCount: 0,
      gradedCount: 0,
      pendingToGrade: 0,
      hasRubric: false,
    },
  ],
};

describe('TaskListCard', () => {
  beforeEach(() => {
    HiddenGradingTasksStore.reset();
  });

  it('muestra por defecto solo las tareas pendientes de corregir y permite alternar a ver todas', () => {
    render(
      <TaskListCard
        taskList={SAMPLE_LIST}
        onSendPrompt={vi.fn()}
      />
    );

    // Por defecto muestra solo las tareas con entregas por corregir
    expect(screen.getByText('📝 Por corregir (1)')).toBeInTheDocument();
    expect(screen.getByText('Actividad 2: Bucles')).toBeInTheDocument();
    expect(screen.getByText('6 por corregir')).toBeInTheDocument();
    expect(screen.queryByText('Actividad 1: Variables')).not.toBeInTheDocument();
    expect(screen.queryByText('Actividad 3: Funciones')).not.toBeInTheDocument();

    // Pulsar "Ver todas (3)" muestra todas las tareas y sus estados
    fireEvent.click(screen.getByRole('button', { name: /Ver todas \(3\)/i }));
    expect(screen.getByText('📋 Tareas (3)')).toBeInTheDocument();
    expect(screen.getByText('Actividad 1: Variables')).toBeInTheDocument();
    expect(screen.getByText('Actividad 2: Bucles')).toBeInTheDocument();
    expect(screen.getByText('Actividad 3: Funciones')).toBeInTheDocument();
    expect(screen.getByText('Al día (20)')).toBeInTheDocument();
    expect(screen.getByText('Sin entregas')).toBeInTheDocument();
    expect(screen.getByText('📐 Rúbrica lista')).toBeInTheDocument();

    // Volver a filtrar Solo pendientes
    fireEvent.click(screen.getByRole('button', { name: /Solo pendientes \(1\)/i }));
    expect(screen.getByText('📝 Por corregir (1)')).toBeInTheDocument();
    expect(screen.getByText('Actividad 2: Bucles')).toBeInTheDocument();
    expect(screen.queryByText('Actividad 1: Variables')).not.toBeInTheDocument();
  });

  it('muestra todas las tareas cuando no hay ninguna pendiente de corregir', () => {
    const allDoneList: TaskListAttachment = {
      ...SAMPLE_LIST,
      tasks: [SAMPLE_LIST.tasks[0], SAMPLE_LIST.tasks[2]],
    };
    render(<TaskListCard taskList={allDoneList} onSendPrompt={vi.fn()} />);

    expect(screen.getByText('📋 Tareas (2)')).toBeInTheDocument();
    expect(screen.getByText('Actividad 1: Variables')).toBeInTheDocument();
    expect(screen.getByText('Actividad 3: Funciones')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ver todas|Solo pendientes/i })).not.toBeInTheDocument();
  });

  it('deshabilita Corregir cuando falta rúbrica o entregas y destaca Generar rúbrica como primario', () => {
    const onSend = vi.fn();
    render(
      <TaskListCard
        taskList={SAMPLE_LIST}
        onSendPrompt={onSend}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Ver todas \(3\)/i }));

    const gradeButtons = screen.getAllByRole('button', { name: '📝 Corregir' });
    const generateBtns = screen.getAllByRole('button', { name: /Generar rúbrica/i });

    // Con rúbrica guardada (Actividad 1): Corregir activo y primario
    expect(gradeButtons[0]).not.toBeDisabled();
    expect(gradeButtons[0]).toHaveClass('primary');
    fireEvent.click(gradeButtons[0]);
    expect(onSend).toHaveBeenCalledWith(
      'Evalúa en borrador las entregas pendientes de la tarea "Actividad 1: Variables" (curso ID: 385143, tarea ID: 101) aplicando su rúbrica guardada.'
    );

    // Sin rúbrica guardada (Actividad 2): Corregir deshabilitado con aviso y Generar rúbrica en primario
    expect(gradeButtons[1]).toBeDisabled();
    expect(gradeButtons[1]).not.toHaveClass('primary');
    expect(gradeButtons[1]).toHaveAttribute('title', 'Genera primero la rúbrica para poder corregir');
    expect(generateBtns[0]).toHaveClass('primary');

    // La tercera tarea no tiene entregas ni rúbrica: deshabilitado
    expect(gradeButtons[2]).toBeDisabled();

    // Pulsar la pastilla "6 por corregir" abre la lista de alumnos pendientes de calificar
    fireEvent.click(screen.getByRole('button', { name: '6 por corregir' }));
    expect(onSend).toHaveBeenCalledWith(
      '¿Qué alumnos faltan por corregir en la tarea "Actividad 2: Bucles" (curso ID: 385143, tarea ID: 102)?'
    );
  });

  it('muestra Ver rúbrica o Generar rúbrica en 1 toque sin teclear', () => {
    const onSend = vi.fn();
    render(
      <TaskListCard
        taskList={SAMPLE_LIST}
        onSendPrompt={onSend}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Ver todas \(3\)/i }));

    fireEvent.click(screen.getByRole('button', { name: /Ver rúbrica/i }));
    expect(onSend).toHaveBeenCalledWith(
      'Muéstrame la rúbrica guardada de la tarea "Actividad 1: Variables" (curso ID: 385143, tarea ID: 101) por si quiero ajustar algún criterio.'
    );

    const generateBtns = screen.getAllByRole('button', { name: /Generar rúbrica/i });
    fireEvent.click(generateBtns[0]);
    expect(onSend).toHaveBeenCalledWith(
      'Genera la rúbrica de la tarea "Actividad 2: Bucles" (curso ID: 385143, tarea ID: 102) a partir de su enunciado y muéstramela para revisarla.'
    );
  });

  it('despliega acciones secundarias (Quién falta y Copias) con el botón ⋯', () => {
    const onSend = vi.fn();
    render(
      <TaskListCard
        taskList={SAMPLE_LIST}
        onSendPrompt={onSend}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Más acciones para Actividad 2: Bucles' }));

    fireEvent.click(screen.getByRole('button', { name: /Quién falta/i }));
    expect(onSend).toHaveBeenCalledWith(
      '¿Qué alumnos faltan por entregar la tarea "Actividad 2: Bucles" (curso ID: 385143, tarea ID: 102)?'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Más acciones para Actividad 2: Bucles' }));
    fireEvent.click(screen.getByRole('button', { name: /Copias/i }));
    expect(onSend).toHaveBeenCalledWith(
      'Comprueba si hay similitud o copias entre las entregas de la tarea "Actividad 2: Bucles" (curso ID: 385143, tarea ID: 102).'
    );
  });

  it('muestra el botón Copias sin etiqueta PRO (todas las funciones libres en Open Source)', () => {
    render(
      <TaskListCard
        taskList={SAMPLE_LIST}
        onSendPrompt={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Más acciones para Actividad 2: Bucles' }));
    const simBtn = screen.getByRole('button', { name: /Copias/i });
    expect(simBtn).toBeInTheDocument();
    expect(simBtn).not.toHaveTextContent(/PRO/i);
  });

  it('permite lanzar Calibrar modelo en tareas con entregas ya calificadas', () => {
    const onSend = vi.fn();
    render(
      <TaskListCard
        taskList={SAMPLE_LIST}
        onSendPrompt={onSend}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Ver todas \(3\)/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Más acciones para Actividad 1: Variables' }));
    const calBtn = screen.getByRole('button', { name: /Calibrar modelo/i });
    expect(calBtn).not.toBeDisabled();
    fireEvent.click(calBtn);

    expect(onSend).toHaveBeenCalledWith(
      'Calibra el modelo de IA actual con entregas ya calificadas de la tarea "Actividad 1: Variables" (curso ID: 385143, tarea ID: 101) usando calibrate_grading_model.'
    );
  });

  it('muestra la etiqueta del último modelo usado si la tarea tiene lastGradedModel', () => {
    const listWithModel: TaskListAttachment = {
      ...SAMPLE_LIST,
      tasks: [{ ...SAMPLE_LIST.tasks[0], lastGradedModel: 'qwen/qwen3.8-27b' }],
    };
    render(<TaskListCard taskList={listWithModel} onSendPrompt={vi.fn()} />);
    expect(screen.getByText(/qwen\/qwen3\.8-27b/)).toBeInTheDocument();
  });

  it('deshabilita el botón de corregir y muestra estado si la tarea ya está en cola o corrigiéndose', () => {
    const activeMap = new Map<number, 'queued' | 'running'>([
      [101, 'running'],
      [102, 'queued'],
    ]);
    const activeRubricMap = new Map<number, 'queued' | 'running'>([[102, 'running']]);
    render(
      <TaskListCard
        taskList={SAMPLE_LIST}
        activeGradingAssignments={activeMap}
        activeRubricAssignments={activeRubricMap}
        onSendPrompt={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Ver todas \(3\)/i }));

    const runningBtn = screen.getByRole('button', { name: /Corrigiendo/i });
    const queuedBtn = screen.getByRole('button', { name: /En cola/i });
    const generatingRubricBtn = screen.getByRole('button', { name: /Generando/i });
    expect(runningBtn).toBeDisabled();
    expect(queuedBtn).toBeDisabled();
    expect(generatingRubricBtn).toBeDisabled();

    // Las acciones que no requieren IA siguen habilitadas
    const rubricButtons = screen.getAllByRole('button', { name: /Rúbrica/i });
    expect(rubricButtons[0]).not.toBeDisabled();
  });

  it('muestra badge preventivo de viabilidad cuando la tarea tiene formatos no soportados o parciales', () => {
    render(
      <TaskListCard
        taskList={{
          courseId: 385143,
          courseName: '3º ESO',
          tasks: [
            {
              id: 201,
              courseId: 385143,
              name: 'Plano AutoCAD',
              dueDate: null,
              submittedCount: 5,
              gradedCount: 0,
              pendingToGrade: 5,
              feasibilityLevel: 'unsupported',
              feasibilityWarning: 'Formato .dwg no soportado.',
            },
            {
              id: 202,
              courseId: 385143,
              name: 'Informe PDF',
              dueDate: null,
              submittedCount: 5,
              gradedCount: 0,
              pendingToGrade: 5,
              feasibilityLevel: 'partial',
              feasibilityWarning: 'PDF solo texto.',
            },
          ],
        }}
        onSendPrompt={vi.fn()}
      />
    );

    const manualTag = screen.getByText(/Revisión manual/);
    const partialTag = screen.getByText(/Soporte parcial/);
    expect(manualTag).toHaveAttribute('title', 'Formato .dwg no soportado.');
    expect(partialTag).toHaveAttribute('title', 'PDF solo texto.');
  });

  it('permite ocultar una tarea desde ⋯ y verla o desocultarla desde el botón Ocultas', () => {
    render(<TaskListCard taskList={SAMPLE_LIST} onSendPrompt={vi.fn()} />);

    // Inicialmente Actividad 2 está en Por corregir
    expect(screen.getByText('Actividad 2: Bucles')).toBeInTheDocument();

    // Abrir ⋯ y pulsar Ocultar de pendientes
    fireEvent.click(screen.getByRole('button', { name: 'Más acciones para Actividad 2: Bucles' }));
    fireEvent.click(screen.getByRole('button', { name: /Ocultar de pendientes/i }));

    // Desaparece de la lista principal y aparece el botón Ocultas (1)
    expect(screen.queryByText('Actividad 2: Bucles')).not.toBeInTheDocument();
    const hiddenBtn = screen.getByRole('button', { name: /Ocultas \(1\)/i });
    expect(hiddenBtn).toBeInTheDocument();

    // Pulsar Ocultas (1) muestra la tarea oculta y permite desocultarla
    fireEvent.click(hiddenBtn);
    expect(screen.getByText('Actividad 2: Bucles')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Más acciones para Actividad 2: Bucles' }));
    fireEvent.click(screen.getByRole('button', { name: /Desocultar/i }));

    expect(screen.queryByRole('button', { name: /Ocultas/i })).not.toBeInTheDocument();
    expect(screen.getByText('📝 Por corregir (1)')).toBeInTheDocument();
  });
});
