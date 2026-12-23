import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  canApplyOta,
  isNewerVersion,
  isVersionAtLeast,
  UpdateService,
  CURRENT_APP_VERSION,
  DEFAULT_UPDATE_URL,
} from './UpdateService';
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

// Mock Capacitor
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: vi.fn(() => 'web'),
    isNativePlatform: vi.fn(() => false),
  },
  CapacitorHttp: {
    get: vi.fn(),
  },
  registerPlugin: vi.fn(() => ({
    canRequestPackageInstalls: vi.fn().mockResolvedValue({ canInstall: true }),
    openInstallPermissionSettings: vi.fn().mockResolvedValue(undefined),
    downloadAndInstall: vi.fn().mockResolvedValue({ success: true }),
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }),
  })),
}));

vi.mock('@capgo/capacitor-updater', () => ({
  CapacitorUpdater: {
    notifyAppReady: vi.fn().mockResolvedValue({ bundle: { id: 'builtin' } }),
    getBuiltinVersion: vi.fn().mockResolvedValue({ version: '0.5.0' }),
    download: vi.fn().mockResolvedValue({ id: 'bundle-051', version: '0.5.1' }),
    set: vi.fn().mockResolvedValue(undefined),
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }),
  },
}));

describe('UpdateService', () => {
  describe('isNewerVersion', () => {
    it('detects newer major versions', () => {
      expect(isNewerVersion('0.1.0', '1.0.0')).toBe(true);
      expect(isNewerVersion('1.0.0', '0.9.0')).toBe(false);
    });

    it('detects newer minor versions', () => {
      expect(isNewerVersion('0.1.0', '0.2.0')).toBe(true);
      expect(isNewerVersion('0.2.0', '0.1.9')).toBe(false);
    });

    it('detects newer patch versions', () => {
      expect(isNewerVersion('0.1.0', '0.1.1')).toBe(true);
      expect(isNewerVersion('0.1.1', '0.1.0')).toBe(false);
    });

    it('handles identical versions', () => {
      expect(isNewerVersion('0.1.0', '0.1.0')).toBe(false);
      expect(isNewerVersion('v0.1.0', '0.1.0')).toBe(false);
    });
  });

  describe('checkForUpdates', () => {
    beforeEach(() => {
      vi.restoreAllMocks();
    });

    it('returns hasUpdate true when server has newer version', async () => {
      const mockManifest = {
        version: '9.9.9',
        notes: 'Mejoras varias',
        apkUrl: 'https://www.evagrade.com/evapocket/evapocket.apk',
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => mockManifest,
      } as any);

      const service = new UpdateService('https://www.evagrade.com/evapocket/version.json');
      const result = await service.checkForUpdates();

      expect(result.hasUpdate).toBe(true);
      expect(result.latestVersion).toBe('9.9.9');
      expect(result.manifest?.notes).toBe('Mejoras varias');
    });

    it('returns hasUpdate false when server has same or older version', async () => {
      const mockManifest = {
        version: CURRENT_APP_VERSION,
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => mockManifest,
      } as any);

      const service = new UpdateService();
      const result = await service.checkForUpdates();

      expect(result.hasUpdate).toBe(false);
      expect(result.latestVersion).toBe(CURRENT_APP_VERSION);
    });

    it('handles network failure gracefully', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

      const service = new UpdateService();
      const result = await service.checkForUpdates();

      expect(result.hasUpdate).toBe(false);
      expect(result.error).toContain('Network error');
    });
  });
});

describe('DEFAULT_UPDATE_URL', () => {
  it('apunta al mismo origen (R2) donde se publica el APK, sin depender del despliegue de la landing', () => {
    expect(DEFAULT_UPDATE_URL).toBe('https://files.evagrade.com/evapocket/version.json');
  });
});

describe('OTA Live Updates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('evalúa correctamente isVersionAtLeast y canApplyOta según minNativeVersion y checksum', () => {
    expect(isVersionAtLeast('0.5.0', '0.5.0')).toBe(true);
    expect(isVersionAtLeast('0.5.2', '0.5.0')).toBe(true);
    expect(isVersionAtLeast('0.4.2', '0.5.0')).toBe(false);

    expect(
      canApplyOta(
        {
          version: '0.5.1',
          bundleUrl: 'https://files.evagrade.com/evapocket/EvaPocket-bundle-0.5.1.zip',
          bundleChecksum: 'a'.repeat(64),
          minNativeVersion: '0.5.0',
        },
        '0.5.0'
      )
    ).toBe(true);

    // Sin checksum SHA-256 no se puede usar OTA (CapacitorUpdater v8 lo exige)
    expect(
      canApplyOta(
        {
          version: '0.5.1',
          bundleUrl: 'https://files.evagrade.com/evapocket/EvaPocket-bundle-0.5.1.zip',
          minNativeVersion: '0.5.0',
        },
        '0.5.0'
      )
    ).toBe(false);

    // Si el APK nativo instalado es anterior a minNativeVersion, obliga a APK completo
    expect(
      canApplyOta(
        {
          version: '0.6.0',
          bundleUrl: 'https://files.evagrade.com/evapocket/EvaPocket-bundle-0.6.0.zip',
          bundleChecksum: 'b'.repeat(64),
          minNativeVersion: '0.6.0',
        },
        '0.5.0'
      )
    ).toBe(false);

    // Sin bundleUrl no se puede usar OTA
    expect(canApplyOta({ version: '0.5.1' }, '0.5.0')).toBe(false);
  });

  it('usa CapacitorUpdater.download + set en Android con checksum SHA-256 cuando es compatible con OTA', async () => {
    vi.mocked(Capacitor.getPlatform).mockReturnValue('android');
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(CapacitorUpdater.getBuiltinVersion).mockResolvedValue({ version: '0.5.0' });

    const service = new UpdateService();
    const progressEvents: number[] = [];
    const fakeSha256 = '0123456789abcdef'.repeat(4);

    await service.installUpdate(
      {
        version: '0.5.1',
        bundleUrl: 'https://files.evagrade.com/evapocket/EvaPocket-bundle-0.5.1.zip',
        bundleChecksum: fakeSha256,
        minNativeVersion: '0.5.0',
        apkUrl: 'https://files.evagrade.com/evapocket/EvaPocket-0.5.0.apk',
      },
      (p) => progressEvents.push(p.percent)
    );

    expect(CapacitorUpdater.download).toHaveBeenCalledWith({
      url: 'https://files.evagrade.com/evapocket/EvaPocket-bundle-0.5.1.zip',
      version: '0.5.1',
      checksum: fakeSha256,
    });
    expect(CapacitorUpdater.set).toHaveBeenCalledWith({ id: 'bundle-051' });
    expect(progressEvents).toContain(100);
  });

  it('en escritorio abre winUrl en Windows, macUrl en macOS y appImageUrl en Linux', async () => {
    vi.mocked(Capacitor.getPlatform).mockReturnValue('web');
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const originalUA = navigator.userAgent;

    const service = new UpdateService();
    const manifest = {
      version: '0.6.28',
      winUrl: 'https://files.evagrade.com/evapocket/EvaPocket-Setup.exe',
      macUrl: 'https://files.evagrade.com/evapocket/EvaPocket.dmg',
      appImageUrl: 'https://files.evagrade.com/evapocket/EvaPocket.AppImage',
    };

    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/44.5.1',
      configurable: true,
    });
    await service.installUpdate(manifest);
    expect(openSpy).toHaveBeenLastCalledWith(manifest.winUrl, '_blank');

    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Electron/44.5.1',
      configurable: true,
    });
    await service.installUpdate(manifest);
    expect(openSpy).toHaveBeenLastCalledWith(manifest.macUrl, '_blank');

    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (X11; Linux x86_64) Electron/44.5.1',
      configurable: true,
    });
    await service.installUpdate(manifest);
    expect(openSpy).toHaveBeenLastCalledWith(manifest.appImageUrl, '_blank');

    Object.defineProperty(navigator, 'userAgent', {
      value: originalUA,
      configurable: true,
    });
  });

  it('incluye parámetros técnicos anónimos v y p al consultar version.json', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(Capacitor.getPlatform).mockReturnValue('web');
    const originalUA = navigator.userAgent;
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/44.5.1',
      configurable: true,
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ version: '0.6.29' }),
    } as Response);

    const service = new UpdateService();
    await service.checkForUpdates();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchSpy.mock.calls[0][0]);
    expect(calledUrl).toContain('v=');
    expect(calledUrl).toContain('p=desktop-windows');
    expect(calledUrl).toContain('t=');

    Object.defineProperty(navigator, 'userAgent', {
      value: originalUA,
      configurable: true,
    });
  });
});
