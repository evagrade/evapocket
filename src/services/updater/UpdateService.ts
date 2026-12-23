import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

export interface VersionManifest {
  version: string;
  notes?: string;
  apkUrl?: string;
  bundleUrl?: string;
  bundleChecksum?: string;
  minNativeVersion?: string;
  appImageUrl?: string;
  winUrl?: string;
  winPortableUrl?: string;
  macUrl?: string;
  releaseDate?: string;
  minVersion?: string;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  manifest?: VersionManifest;
  error?: string;
}

export interface DownloadProgressEvent {
  percent: number;
  downloadedBytes: number;
  status: string;
}

interface AppUpdaterPluginNative {
  canRequestPackageInstalls(): Promise<{ canInstall: boolean }>;
  openInstallPermissionSettings(): Promise<void>;
  downloadAndInstall(options: { url: string }): Promise<{ success: boolean; message?: string }>;
  addListener(eventName: 'downloadProgress', listenerFunc: (progress: DownloadProgressEvent) => void): Promise<{ remove: () => Promise<void> }>;
}

const AppUpdater = registerPlugin<AppUpdaterPluginNative>('AppUpdater');

import { APP_VERSION } from '../../version';
import { detectRuntimePlatform } from '../diagnostics/DiagnosticsStore';

export const CURRENT_APP_VERSION = APP_VERSION;
export const DEFAULT_UPDATE_URL = 'https://files.evagrade.com/evapocket/version.json';

/**
 * Compara dos versiones semver simples (ej: "0.1.0" vs "0.2.0")
 * Devuelve true si latest > current
 */
export function isNewerVersion(current: string, latest: string): boolean {
  const parse = (v: string) => v.replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
  const [cMajor, cMinor, cPatch] = parse(current);
  const [lMajor, lMinor, lPatch] = parse(latest);

  if (lMajor > cMajor) return true;
  if (lMajor < cMajor) return false;
  if (lMinor > cMinor) return true;
  if (lMinor < cMinor) return false;
  return lPatch > cPatch;
}

/**
 * Devuelve true si current >= minimum (semver X.Y.Z).
 */
export function isVersionAtLeast(current: string, minimum: string): boolean {
  return !isNewerVersion(current, minimum);
}

/**
 * Indica si el manifiesto puede aplicarse vía OTA (bundle web .zip)
 * sin necesidad de descargar e instalar un APK completo.
 */
export function canApplyOta(manifest: VersionManifest, nativeVersion: string): boolean {
  if (!manifest.bundleUrl || !manifest.bundleUrl.trim()) return false;
  if (!manifest.bundleChecksum || !manifest.bundleChecksum.trim()) return false;
  if (manifest.minNativeVersion && !isVersionAtLeast(nativeVersion, manifest.minNativeVersion)) {
    return false;
  }
  return true;
}

export class UpdateService {
  private updateUrl: string;

  constructor(updateUrl: string = DEFAULT_UPDATE_URL) {
    this.updateUrl = updateUrl;
  }

  /**
   * Consulta el manifiesto de versión en el servidor
   */
  async checkForUpdates(): Promise<UpdateCheckResult> {
    try {
      // Añadimos versión y plataforma anónimas (sin IDs ni PII) + cache-buster
      const sep = this.updateUrl.includes('?') ? '&' : '?';
      const platform = detectRuntimePlatform();
      const url = `${this.updateUrl}${sep}v=${encodeURIComponent(CURRENT_APP_VERSION)}&p=${encodeURIComponent(platform)}&t=${Date.now()}`;
      let data: unknown;

      if (Capacitor.isNativePlatform()) {
        const res = await CapacitorHttp.get({
          url,
          headers: {
            'Accept': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Linux; Android 14) EvaPocket/1.0',
          },
        });

        if (res.status >= 400) {
          return {
            hasUpdate: false,
            currentVersion: CURRENT_APP_VERSION,
            latestVersion: CURRENT_APP_VERSION,
            error: `Error al comprobar actualizaciones (HTTP ${res.status})`,
          };
        }
        data = res.data;
      } else {
        const response = await fetch(url, {
          headers: {
            'Accept': 'application/json',
          },
        });

        if (!response.ok) {
          return {
            hasUpdate: false,
            currentVersion: CURRENT_APP_VERSION,
            latestVersion: CURRENT_APP_VERSION,
            error: `Error al comprobar actualizaciones (HTTP ${response.status})`,
          };
        }
        data = await response.json();
      }

      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          // ignore
        }
      }

      const manifest = data as VersionManifest | null;
      if (!manifest || !manifest.version) {
        return {
          hasUpdate: false,
          currentVersion: CURRENT_APP_VERSION,
          latestVersion: CURRENT_APP_VERSION,
          error: 'Respuesta de versión no válida',
        };
      }

      const hasUpdate = isNewerVersion(CURRENT_APP_VERSION, manifest.version);
      return {
        hasUpdate,
        currentVersion: CURRENT_APP_VERSION,
        latestVersion: manifest.version,
        manifest,
      };
    } catch (err) {
      return {
        hasUpdate: false,
        currentVersion: CURRENT_APP_VERSION,
        latestVersion: CURRENT_APP_VERSION,
        error: err instanceof Error ? err.message : 'No se pudo conectar con el servidor de actualizaciones',
      };
    }
  }

  /**
   * Comprueba si en Android tenemos permiso para instalar APKs
   */
  async canInstallPackages(): Promise<boolean> {
    if (Capacitor.getPlatform() !== 'android') return true;
    try {
      const res = await AppUpdater.canRequestPackageInstalls();
      return !!res.canInstall;
    } catch {
      return true;
    }
  }

  /**
   * Abre la pantalla de ajustes de Android para habilitar la instalación desde fuentes desconocidas
   */
  async openInstallPermissionSettings(): Promise<void> {
    if (Capacitor.getPlatform() === 'android') {
      await AppUpdater.openInstallPermissionSettings();
    }
  }

  /**
   * Notifica al plugin OTA que el bundle actual ha arrancado correctamente
   * (evita rollback automático al bundle anterior).
   */
  async notifyOtaAppReady(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await CapacitorUpdater.notifyAppReady();
    } catch {
      // Silencioso en caso de plataforma no soportada
    }
  }

  /**
   * Devuelve la versión nativa (versionName) del APK instalado.
   */
  async getNativeVersion(): Promise<string> {
    if (!Capacitor.isNativePlatform()) return CURRENT_APP_VERSION;
    try {
      const info = await CapacitorUpdater.getBuiltinVersion();
      if (info?.version) return info.version;
    } catch {
      // Fallback a CURRENT_APP_VERSION
    }
    return CURRENT_APP_VERSION;
  }

  /**
   * Descarga e inicia la instalación de la actualización según la plataforma.
   * En Android, si hay bundleUrl OTA compatible con la versión nativa actual,
   * aplica el bundle web al instante sin pasar por el instalador APK.
   */
  async installUpdate(
    manifest: VersionManifest,
    onProgress?: (progress: DownloadProgressEvent) => void
  ): Promise<void> {
    const isAndroid = Capacitor.getPlatform() === 'android';

    if (isAndroid) {
      const nativeVersion = await this.getNativeVersion();
      if (canApplyOta(manifest, nativeVersion)) {
        let otaListener: { remove: () => Promise<void> } | null = null;
        if (onProgress) {
          onProgress({
            percent: 0,
            downloadedBytes: 0,
            status: 'Descargando actualización rápida (OTA)...',
          });
          otaListener = await CapacitorUpdater.addListener('download', (ev) => {
            onProgress({
              percent: Math.min(99, Math.max(0, Math.round(ev.percent))),
              downloadedBytes: 0,
              status: `Descargando OTA... ${Math.round(ev.percent)}%`,
            });
          });
        }

        try {
          const bundle = await CapacitorUpdater.download({
            url: manifest.bundleUrl!.trim(),
            version: manifest.version,
            checksum: manifest.bundleChecksum!.trim(),
          });
          onProgress?.({
            percent: 100,
            downloadedBytes: 0,
            status: 'Aplicando actualización...',
          });
          await CapacitorUpdater.set({ id: bundle.id });
          return;
        } finally {
          if (otaListener) {
            await otaListener.remove();
          }
        }
      }

      const apkUrl = manifest.apkUrl || 'https://files.evagrade.com/evapocket/EvaPocket.apk';

      let listenerHandle: { remove: () => Promise<void> } | null = null;
      if (onProgress) {
        listenerHandle = await AppUpdater.addListener('downloadProgress', (progress) => {
          onProgress(progress);
        });
      }

      try {
        await AppUpdater.downloadAndInstall({ url: apkUrl });
      } finally {
        if (listenerHandle) {
          await listenerHandle.remove();
        }
      }
    } else {
      // Desktop / Web: elegir enlace según el sistema operativo (Windows, macOS o Linux)
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      const isWindows = /windows|win32|win64/i.test(ua);
      const isMac = /macintosh|mac os x/i.test(ua);
      const downloadUrl = isWindows
        ? manifest.winUrl || manifest.winPortableUrl || 'https://www.evagrade.com/evapocket'
        : isMac
          ? manifest.macUrl || 'https://www.evagrade.com/evapocket'
          : manifest.appImageUrl || manifest.apkUrl || 'https://www.evagrade.com/evapocket';
      window.open(downloadUrl, '_blank');
    }
  }
}

export const updateService = new UpdateService();
