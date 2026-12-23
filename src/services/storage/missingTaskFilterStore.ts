const STORAGE_KEY = 'evapocket_ignored_missing_tasks_v1';

interface StoredFilterState {
  ignoredIds: number[];
  includedRestrictedIds: number[];
}

function readState(): StoredFilterState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ignoredIds: [], includedRestrictedIds: [] };
    const parsed = JSON.parse(raw) as Partial<StoredFilterState>;
    return {
      ignoredIds: Array.isArray(parsed.ignoredIds)
        ? parsed.ignoredIds.filter((n): n is number => typeof n === 'number')
        : [],
      includedRestrictedIds: Array.isArray(parsed.includedRestrictedIds)
        ? parsed.includedRestrictedIds.filter((n): n is number => typeof n === 'number')
        : [],
    };
  } catch {
    return { ignoredIds: [], includedRestrictedIds: [] };
  }
}

function writeState(state: StoredFilterState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignorar errores de cuota o entorno sin localStorage
  }
}

/**
 * Gestiona localmente qué tareas se excluyen del cómputo de "Quién falta por entregar".
 * - Las tareas con restricción de acceso en Moodle (`isRestricted = true`) se excluyen
 *   automáticamente salvo que el profesor decida incluirlas explícitamente.
 * - Cualquier tarea (p. ej. retos extra u optativas) puede ignorarse/reactivarse en 1 toque.
 * - No afecta a "Por corregir": si un alumno entrega, siempre podrá evaluarse.
 */
export const MissingTaskFilterStore = {
  isIgnored(assignmentId: number, isRestricted = false): boolean {
    const state = readState();
    if (state.ignoredIds.includes(assignmentId)) return true;
    if (isRestricted) {
      return !state.includedRestrictedIds.includes(assignmentId);
    }
    return false;
  },

  setIgnored(assignmentId: number, ignored: boolean, isRestricted = false): void {
    const state = readState();
    const ignoredSet = new Set(state.ignoredIds);
    const includedSet = new Set(state.includedRestrictedIds);

    if (ignored) {
      ignoredSet.add(assignmentId);
      includedSet.delete(assignmentId);
    } else {
      ignoredSet.delete(assignmentId);
      if (isRestricted) {
        includedSet.add(assignmentId);
      }
    }

    writeState({
      ignoredIds: Array.from(ignoredSet),
      includedRestrictedIds: Array.from(includedSet),
    });
  },

  reset(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  },
};
