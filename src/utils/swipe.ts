export interface SwipeOptions {
  /** Distancia horizontal mínima (px) para considerar un gesto de deslizamiento */
  minDistance?: number;
  /** Cuánto debe predominar el movimiento horizontal sobre el vertical */
  dominanceRatio?: number;
}

/**
 * Interpreta un gesto táctil. Devuelve 'next' al deslizar hacia la izquierda,
 * 'prev' al deslizar hacia la derecha o null si no es un deslizamiento horizontal claro
 * (por ejemplo, un scroll vertical).
 */
export function getSwipeDirection(
  dx: number,
  dy: number,
  { minDistance = 60, dominanceRatio = 1.5 }: SwipeOptions = {}
): 'next' | 'prev' | null {
  if (Math.abs(dx) < minDistance) return null;
  if (Math.abs(dx) < Math.abs(dy) * dominanceRatio) return null;
  return dx < 0 ? 'next' : 'prev';
}

/**
 * Devuelve el elemento vecino en la lista según la dirección, sin dar la vuelta
 * (en los extremos devuelve el mismo elemento).
 */
export function getAdjacentItem<T>(items: readonly T[], current: T, direction: 'next' | 'prev'): T {
  const idx = items.indexOf(current);
  if (idx === -1) return current;
  const target = direction === 'next' ? idx + 1 : idx - 1;
  return items[Math.min(Math.max(target, 0), items.length - 1)];
}
