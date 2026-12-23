import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Capacitor } from '@capacitor/core';

const mockAppUpdate = vi.hoisted(() => ({
  getAppUpdateInfo: vi.fn(),
  startFlexibleUpdate: vi.fn(),
  completeFlexibleUpdate: vi.fn(),
  performImmediateUpdate: vi.fn(),
  openAppStore: vi.fn(),
  addListener: vi.fn(),
}));

vi.mock('@capawesome/capacitor-app-update', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capawesome/capacitor-app-update')>();
  return {
    ...actual,
    AppUpdate: mockAppUpdate,
  };
});

import {
  AppUpdateAvailability,
  AppUpdateResultCode,
  FlexibleUpdateInstallStatus,
} from '@capawesome/capacitor-app-update';
import { PlayInAppUpdateService } from './PlayInAppUpdateService';

describe('PlayInAppUpdateService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.values(mockAppUpdate).forEach((fn) => fn.mockReset());
  });

  it('devuelve supported=false en entornos no nativos (web/desktop)', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    const service = new PlayInAppUpdateService();

    const status = await service.checkForPlayUpdate();
    expect(status.supported).toBe(false);
    expect(status.hasUpdate).toBe(false);
  });

  it('detecta actualización disponible en Google Play en Android nativo', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    mockAppUpdate.getAppUpdateInfo.mockResolvedValue({
      currentVersionName: '0.6.26',
      currentVersionCode: '47',
      availableVersionCode: '48',
      updateAvailability: AppUpdateAvailability.UPDATE_AVAILABLE,
      flexibleUpdateAllowed: true,
      immediateUpdateAllowed: true,
    });

    const service = new PlayInAppUpdateService();
    const status = await service.checkForPlayUpdate();

    expect(status.supported).toBe(true);
    expect(status.hasUpdate).toBe(true);
    expect(status.isDownloaded).toBe(false);
    expect(status.flexibleAllowed).toBe(true);
    expect(status.availableVersionCode).toBe('48');
  });

  it('inicia actualización flexible y notifica progreso hasta DOWNLOADED', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    mockAppUpdate.getAppUpdateInfo.mockResolvedValue({
      currentVersionName: '0.6.26',
      currentVersionCode: '47',
      availableVersionCode: '48',
      updateAvailability: AppUpdateAvailability.UPDATE_AVAILABLE,
      flexibleUpdateAllowed: true,
    });

    let capturedCb: ((state: {
      installStatus: FlexibleUpdateInstallStatus;
      bytesDownloaded?: number;
      totalBytesToDownload?: number;
    }) => void) | null = null;

    mockAppUpdate.addListener.mockImplementation(async (_event: string, cb: typeof capturedCb) => {
      capturedCb = cb;
      return { remove: vi.fn().mockResolvedValue(undefined) };
    });
    mockAppUpdate.startFlexibleUpdate.mockResolvedValue({
      code: AppUpdateResultCode.OK,
    });

    const events: Array<{ status: string; percent?: number }> = [];
    const service = new PlayInAppUpdateService();
    const outcome = await service.startPlayUpdate((p) => events.push(p));

    expect(outcome).toBe('started_flexible');
    capturedCb?.({
      installStatus: FlexibleUpdateInstallStatus.DOWNLOADING,
      bytesDownloaded: 500,
      totalBytesToDownload: 1000,
    });
    capturedCb?.({
      installStatus: FlexibleUpdateInstallStatus.DOWNLOADED,
    });

    expect(events).toEqual([
      { status: 'downloading', percent: 50 },
      { status: 'downloaded', percent: 100 },
    ]);
  });

  it('completa inmediatamente si la actualización flexible ya estaba descargada', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    mockAppUpdate.getAppUpdateInfo.mockResolvedValue({
      currentVersionName: '0.6.26',
      currentVersionCode: '47',
      updateAvailability: AppUpdateAvailability.UPDATE_IN_PROGRESS,
      installStatus: FlexibleUpdateInstallStatus.DOWNLOADED,
    });
    mockAppUpdate.completeFlexibleUpdate.mockResolvedValue(undefined);

    const service = new PlayInAppUpdateService();
    const outcome = await service.startPlayUpdate();

    expect(outcome).toBe('completed_flexible');
    expect(mockAppUpdate.completeFlexibleUpdate).toHaveBeenCalledTimes(1);
  });
});
