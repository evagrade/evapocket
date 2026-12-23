/**
 * Configuración del canal de distribución según variables de entorno de Vite:
 * - VITE_PLAY_STORE=true -> Build de Google Play (actualizaciones gestionadas por Play Store).
 * - Por defecto (direct) -> Build Desktop (Windows/macOS/Linux) o APK directo con actualizaciones desde files.evagrade.com.
 *
 * EvaPocket es 100% gratuito y Open Source bajo licencia GNU AGPLv3.
 */
export const IS_PLAY_STORE =
  import.meta.env.VITE_PLAY_STORE === 'true' || import.meta.env.VITE_PLAY_BETA === 'true';
