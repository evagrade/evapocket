import { describe, it, expect, beforeEach } from 'vitest';
import { HiddenGradingTasksStore } from './hiddenGradingTasksStore';

describe('HiddenGradingTasksStore', () => {
  beforeEach(() => {
    HiddenGradingTasksStore.reset();
  });

  it('oculta y desoculta tareas de forma persistente', () => {
    expect(HiddenGradingTasksStore.isHidden(55)).toBe(false);

    HiddenGradingTasksStore.setHidden(55, true);
    expect(HiddenGradingTasksStore.isHidden(55)).toBe(true);

    HiddenGradingTasksStore.setHidden(55, false);
    expect(HiddenGradingTasksStore.isHidden(55)).toBe(false);
  });
});
