import { Capacitor, registerPlugin } from '@capacitor/core';

interface KeepAwakeNativePlugin {
  keepAwake(): Promise<void>;
  allowSleep(): Promise<void>;
}

const KeepAwakeNative = registerPlugin<KeepAwakeNativePlugin>('KeepAwake');

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

let webWakeLock: WakeLockSentinelLike | null = null;

/**
 * Mantiene la pantalla encendida durante operaciones largas (streaming LLM / corrección por lotes)
 * para evitar que Android/MIUI suspenda el WebView y corte la conexión.
 */
export const KeepAwakeService = {
  async keepAwake(): Promise<void> {
    try {
      if (Capacitor.isNativePlatform()) {
        await KeepAwakeNative.keepAwake();
        return;
      }
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
        const nav = navigator as Navigator & {
          wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
        };
        if (nav.wakeLock && !webWakeLock) {
          webWakeLock = await nav.wakeLock.request('screen');
        }
      }
    } catch {
      // Silencioso si el entorno no soporta WakeLock
    }
  },

  async allowSleep(): Promise<void> {
    try {
      if (Capacitor.isNativePlatform()) {
        await KeepAwakeNative.allowSleep();
        return;
      }
      if (webWakeLock) {
        const lock = webWakeLock;
        webWakeLock = null;
        await lock.release();
      }
    } catch {
      webWakeLock = null;
    }
  },
};
