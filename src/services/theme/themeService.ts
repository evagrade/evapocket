export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'evapocket_theme_preference';
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'light';

const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#ffffff',
  dark: '#0f172a',
};

type ThemeListener = (preference: ThemePreference, resolved: ResolvedTheme) => void;
const listeners = new Set<ThemeListener>();
let mediaListenerInitialized = false;

function isValidThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function getStoredThemePreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemePreference(raw)) {
      return raw;
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return DEFAULT_THEME_PREFERENCE;
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') {
    return preference;
  }
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
  } catch {
    // Fall back to light if matchMedia is unavailable
  }
  return 'light';
}

export function applyTheme(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference);

  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.style.colorScheme = resolved;

    const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.content = THEME_COLORS[resolved];
    }
  }

  return resolved;
}

export function setThemePreference(preference: ThemePreference): ResolvedTheme {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage quota/access errors
  }

  const resolved = applyTheme(preference);
  for (const listener of listeners) {
    listener(preference, resolved);
  }
  return resolved;
}

export function toggleLightDarkTheme(): ResolvedTheme {
  const currentResolved = resolveTheme(getStoredThemePreference());
  const next: ThemePreference = currentResolved === 'dark' ? 'light' : 'dark';
  return setThemePreference(next);
}

export function subscribeThemeChange(listener: ThemeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initTheme(): ResolvedTheme {
  const pref = getStoredThemePreference();
  const resolved = applyTheme(pref);

  if (!mediaListenerInitialized && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaListenerInitialized = true;
    try {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      const handleChange = () => {
        const currentPref = getStoredThemePreference();
        if (currentPref === 'system') {
          const nextResolved = applyTheme('system');
          for (const listener of listeners) {
            listener('system', nextResolved);
          }
        }
      };
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', handleChange);
      }
    } catch {
      // Ignore unsupported media query listener
    }
  }

  return resolved;
}
