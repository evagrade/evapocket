import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_THEME_PREFERENCE,
  THEME_STORAGE_KEY,
  applyTheme,
  getStoredThemePreference,
  initTheme,
  resolveTheme,
  setThemePreference,
  subscribeThemeChange,
  toggleLightDarkTheme,
} from './themeService';

describe('themeService', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.colorScheme = '';
    document.head.innerHTML = '<meta name="theme-color" content="#0f172a" />';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults to light theme when nothing is stored', () => {
    expect(DEFAULT_THEME_PREFERENCE).toBe('light');
    expect(getStoredThemePreference()).toBe('light');
    expect(initTheme()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe('#ffffff');
  });

  it('persists and applies dark theme preference', () => {
    const resolved = setThemePreference('dark');
    expect(resolved).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(getStoredThemePreference()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe('#0f172a');
  });

  it('resolves system preference using matchMedia', () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: query === '(prefers-color-scheme: dark)',
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      expect(resolveTheme('system')).toBe('dark');
      expect(applyTheme('system')).toBe('dark');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });

  it('toggles between light and dark and notifies subscribers', () => {
    const spy = vi.fn();
    const unsub = subscribeThemeChange(spy);

    setThemePreference('light');
    expect(toggleLightDarkTheme()).toBe('dark');
    expect(toggleLightDarkTheme()).toBe('light');

    expect(spy).toHaveBeenCalledWith('dark', 'dark');
    expect(spy).toHaveBeenCalledWith('light', 'light');
    unsub();
  });

  it('falls back to light when stored value is invalid', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'neon-purple');
    expect(getStoredThemePreference()).toBe('light');
  });
});
