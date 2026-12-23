const STORAGE_KEY = 'evapocket_hidden_grading_tasks_v1';

function readHiddenIds(): number[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((n): n is number => typeof n === 'number')
      : [];
  } catch {
    return [];
  }
}

function writeHiddenIds(ids: number[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignorar errores de cuota o entorno sin localStorage
  }
}

/**
 * Persiste localmente las tareas ocultadas de la vista "Por corregir"
 * (p. ej. evaluaciones iniciales o tareas antiguas que no se van a calificar).
 */
export const HiddenGradingTasksStore = {
  isHidden(assignmentId: number): boolean {
    return readHiddenIds().includes(assignmentId);
  },

  setHidden(assignmentId: number, hidden: boolean): void {
    const set = new Set(readHiddenIds());
    if (hidden) {
      set.add(assignmentId);
    } else {
      set.delete(assignmentId);
    }
    writeHiddenIds(Array.from(set));
  },

  reset(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  },
};
