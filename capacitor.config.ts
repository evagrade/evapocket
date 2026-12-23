import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.evapocket.app',
  appName: 'EvaPocket',
  webDir: 'dist',
  plugins: {
    CapacitorHttp: {
      // Desactivamos el parche global de window.fetch para permitir streaming SSE real;
      // las llamadas nativas siguen usando CapacitorHttp.get/post explícitamente.
      enabled: false,
    },
    CapacitorUpdater: {
      // Actualizaciones OTA 100% self-hosted en files.evagrade.com (sin Capgo Cloud ni telemetría)
      autoUpdate: false,
      statsUrl: '',
      resetWhenUpdate: true,
    },
  },
};

export default config;
