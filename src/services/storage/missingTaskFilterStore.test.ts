import { describe, it, expect, beforeEach } from 'vitest';
import { MissingTaskFilterStore } from './missingTaskFilterStore';

describe('MissingTaskFilterStore', () => {
  beforeEach(() => {
    MissingTaskFilterStore.reset();
  });

  it('incluye tareas normales por defecto y permite ignorarlas y reactivarlas', () => {
    expect(MissingTaskFilterStore.isIgnored(101, false)).toBe(false);

    MissingTaskFilterStore.setIgnored(101, true, false);
    expect(MissingTaskFilterStore.isIgnored(101, false)).toBe(true);

    MissingTaskFilterStore.setIgnored(101, false, false);
    expect(MissingTaskFilterStore.isIgnored(101, false)).toBe(false);
  });

  it('excluye automáticamente tareas restringidas en Moodle y permite incluirlas explícitamente', () => {
    expect(MissingTaskFilterStore.isIgnored(202, true)).toBe(true);

    MissingTaskFilterStore.setIgnored(202, false, true);
    expect(MissingTaskFilterStore.isIgnored(202, true)).toBe(false);

    MissingTaskFilterStore.setIgnored(202, true, true);
    expect(MissingTaskFilterStore.isIgnored(202, true)).toBe(true);
  });
});
