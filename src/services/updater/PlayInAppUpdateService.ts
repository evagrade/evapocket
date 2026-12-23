import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import {
  AppUpdate,
  AppUpdateAvailability,
  AppUpdateResultCode,
  FlexibleUpdateInstallStatus,
  type FlexibleUpdateState,
} from '@capawesome/capacitor-app-update';

export interface PlayUpdateStatus {
  supported: boolean;
  hasUpdate: boolean;
  isDownloaded: boolean;
  flexibleAllowed: boolean;
  immediateAllowed: boolean;
  currentVersionName?: string;
  availableVersionCode?: string;
  error?: string;
}

export interface PlayUpdateProgress {
  status: 'downloading' | 'downloaded' | 'installing' | 'failed' | 'canceled';
  percent?: number;
}

export type PlayUpdateStartOutcome =
  | 'started_flexible'
  | 'completed_immediate'
  | 'completed_flexible'
  | 'opened_store'
  | 'canceled'
  | 'not_available'
  | 'error';

const PLAY_STORE_WEB_URL =
  'https://play.google.com/store/apps/details?id=com.evagrade.evapocket';

/**
 * Servicio dedicado a Google Play In-App Updates (solo builds de Google Play).
 * Envuelve `@capawesome/capacitor-app-update` de forma segura para Android nativo,
 * con degradación limpia en web/desktop y pruebas unitarias.
 */
export class PlayInAppUpdateService {
  private listenerHandle: PluginListenerHandle | null = null;

  async checkForPlayUpdate(): Promise<PlayUpdateStatus> {
    if (!Capacitor.isNativePlatform()) {
      return {
        supported: false,
        hasUpdate: false,
        isDownloaded: false,
        flexibleAllowed: false,
        immediateAllowed: false,
      };
    }

    try {
      const info = await AppUpdate.getAppUpdateInfo();
      const isDownloaded = info.installStatus === FlexibleUpdateInstallStatus.DOWNLOADED;
      const hasUpdate =
        isDownloaded || info.updateAvailability === AppUpdateAvailability.UPDATE_AVAILABLE;

      return {
        supported: true,
        hasUpdate,
        isDownloaded,
        flexibleAllowed: Boolean(info.flexibleUpdateAllowed),
        immediateAllowed: Boolean(info.immediateUpdateAllowed),
        currentVersionName: info.currentVersionName,
        availableVersionCode: info.availableVersionCode,
      };
    } catch (err) {
      return {
        supported: true,
        hasUpdate: false,
        isDownloaded: false,
        flexibleAllowed: false,
        immediateAllowed: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async startPlayUpdate(
    onProgress?: (progress: PlayUpdateProgress) => void
  ): Promise<PlayUpdateStartOutcome> {
    if (!Capacitor.isNativePlatform()) {
      await this.openPlayStore();
      return 'opened_store';
    }

    try {
      const info = await AppUpdate.getAppUpdateInfo();

      if (info.installStatus === FlexibleUpdateInstallStatus.DOWNLOADED) {
        await AppUpdate.completeFlexibleUpdate();
        return 'completed_flexible';
      }

      if (info.updateAvailability !== AppUpdateAvailability.UPDATE_AVAILABLE) {
        return 'not_available';
      }

      if (info.flexibleUpdateAllowed) {
        await this.cleanupListener();
        if (onProgress) {
          this.listenerHandle = await AppUpdate.addListener(
            'onFlexibleUpdateStateChange',
            (state: FlexibleUpdateState) => {
              if (state.installStatus === FlexibleUpdateInstallStatus.DOWNLOADING) {
                const percent =
                  state.totalBytesToDownload && state.totalBytesToDownload > 0
                    ? Math.min(
                        100,
                        Math.round(((state.bytesDownloaded || 0) / state.totalBytesToDownload) * 100)
                      )
                    : undefined;
                onProgress({ status: 'downloading', percent });
              } else if (state.installStatus === FlexibleUpdateInstallStatus.DOWNLOADED) {
                onProgress({ status: 'downloaded', percent: 100 });
              } else if (state.installStatus === FlexibleUpdateInstallStatus.INSTALLING) {
                onProgress({ status: 'installing' });
              } else if (state.installStatus === FlexibleUpdateInstallStatus.FAILED) {
                onProgress({ status: 'failed' });
              } else if (state.installStatus === FlexibleUpdateInstallStatus.CANCELED) {
                onProgress({ status: 'canceled' });
              }
            }
          );
        }

        const res = await AppUpdate.startFlexibleUpdate();
        if (res.code === AppUpdateResultCode.OK) return 'started_flexible';
        if (res.code === AppUpdateResultCode.CANCELED) return 'canceled';
        return 'error';
      }

      if (info.immediateUpdateAllowed) {
        const res = await AppUpdate.performImmediateUpdate();
        if (res.code === AppUpdateResultCode.OK) return 'completed_immediate';
        if (res.code === AppUpdateResultCode.CANCELED) return 'canceled';
        return 'error';
      }

      await this.openPlayStore();
      return 'opened_store';
    } catch {
      return 'error';
    }
  }

  async completeFlexibleUpdate(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    try {
      await AppUpdate.completeFlexibleUpdate();
      await this.cleanupListener();
      return true;
    } catch {
      return false;
    }
  }

  async openPlayStore(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      await AppUpdate.openAppStore();
    } else if (typeof window !== 'undefined') {
      window.open(PLAY_STORE_WEB_URL, '_blank', 'noopener,noreferrer');
    }
  }

  async cleanupListener(): Promise<void> {
    if (this.listenerHandle) {
      await this.listenerHandle.remove().catch(() => undefined);
      this.listenerHandle = null;
    }
  }
}

export const playInAppUpdateService = new PlayInAppUpdateService();
