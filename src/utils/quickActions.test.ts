import { describe, it, expect } from 'vitest';
import { getQuickChips } from './quickActions';

describe('quickActions', () => {
  it('muestra únicamente Revisar curso / Revisar cursos y añade Borradores solo cuando hay > 0', () => {
    const activeChips = getQuickChips(true, undefined, 0);
    const allChips = getQuickChips(false, undefined, 0);

    expect(activeChips.map((c) => c.id)).toEqual(['review_course']);
    expect(activeChips[0].label).toBe('🔍 Revisar curso');

    expect(allChips.map((c) => c.id)).toEqual(['review_all_courses']);
    expect(allChips[0].label).toBe('🔍 Revisar cursos');

    const withDrafts = getQuickChips(true, undefined, 3);
    expect(withDrafts.map((c) => c.id)).toEqual(['review_course', 'drafts_list']);
    expect(withDrafts[1].label).toContain('(3)');
  });
});
