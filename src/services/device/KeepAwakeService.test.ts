import { describe, it, expect, vi, beforeEach } from 'vitest';
import { KeepAwakeService } from './KeepAwakeService';

describe('KeepAwakeService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('solicita y libera el Web WakeLock cuando está disponible en navegador', async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    const request = vi.fn().mockResolvedValue({ release });

    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    await KeepAwakeService.keepAwake();
    expect(request).toHaveBeenCalledWith('screen');

    await KeepAwakeService.allowSleep();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('no lanza error si wakeLock no está disponible', async () => {
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: undefined,
    });

    await expect(KeepAwakeService.keepAwake()).resolves.toBeUndefined();
    await expect(KeepAwakeService.allowSleep()).resolves.toBeUndefined();
  });
});
