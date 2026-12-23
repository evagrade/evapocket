import { describe, it, expect, vi, afterEach } from 'vitest';
import { resolveApiUrl, isElectronDesktop } from './apiUrl';
import { Capacitor } from '@capacitor/core';

describe('resolveApiUrl', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete window.evapocketDesktop;
  });

  it('en Web redirige URLs externas a través de /api-proxy', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);

    const url = 'https://ollama.com/v1/chat/completions';
    const resolved = resolveApiUrl(url);

    expect(isElectronDesktop()).toBe(false);
    expect(resolved).toBe(`/api-proxy?url=${encodeURIComponent(url)}`);
  });

  it('en plataforma nativa (Android) mantiene la URL directa', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);

    const url = 'https://ollama.com/v1/chat/completions';
    const resolved = resolveApiUrl(url);

    expect(resolved).toBe(url);
  });

  it('en escritorio Electron (Linux/Windows/macOS) mantiene la URL directa sin /api-proxy', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    window.evapocketDesktop = { isElectron: true, platform: 'linux' };

    const url = 'http://192.168.1.206:9191/v1/chat/completions';
    expect(isElectronDesktop()).toBe(true);
    expect(resolveApiUrl(url)).toBe(url);
  });
});
