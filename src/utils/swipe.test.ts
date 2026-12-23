import { describe, it, expect } from 'vitest';
import { getSwipeDirection, getAdjacentItem } from './swipe';

describe('getSwipeDirection', () => {
  it('detecta deslizamiento a la izquierda como next', () => {
    expect(getSwipeDirection(-100, 10)).toBe('next');
  });

  it('detecta deslizamiento a la derecha como prev', () => {
    expect(getSwipeDirection(100, -5)).toBe('prev');
  });

  it('ignora movimientos cortos', () => {
    expect(getSwipeDirection(-30, 0)).toBeNull();
  });

  it('ignora gestos predominantemente verticales (scroll)', () => {
    expect(getSwipeDirection(-80, 70)).toBeNull();
  });
});

describe('getAdjacentItem', () => {
  const tabs = ['ai', 'moodle', 'license', 'updates'] as const;

  it('avanza y retrocede', () => {
    expect(getAdjacentItem(tabs, 'moodle', 'next')).toBe('license');
    expect(getAdjacentItem(tabs, 'moodle', 'prev')).toBe('ai');
  });

  it('no da la vuelta en los extremos', () => {
    expect(getAdjacentItem(tabs, 'ai', 'prev')).toBe('ai');
    expect(getAdjacentItem(tabs, 'updates', 'next')).toBe('updates');
  });
});
