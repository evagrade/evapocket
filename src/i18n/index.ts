import { es, type TranslationKey } from './translations/es';
import { en } from './translations/en';
import { ca } from './translations/ca';

export type { TranslationKey };
export type Language = 'es' | 'en' | 'ca';

export const LANGUAGES: ReadonlyArray<{ code: Language; name: string; flag: string; short: string }> = [
  { code: 'es', name: 'Español', flag: '🇪🇸', short: 'ES' },
  { code: 'en', name: 'English', flag: '🇬🇧', short: 'EN' },
  { code: 'ca', name: 'Valencià / Català', flag: '🏴', short: 'VAL' },
];

/** Nombre del idioma tal y como se le indica a la IA para que responda en él. */
export const LANGUAGE_NAMES_FOR_AI: Record<Language, string> = {
  es: 'español',
  en: 'English',
  ca: 'valencià (català)',
};

const DICTIONARIES: Record<Language, Record<TranslationKey, string>> = { es, en, ca };

export type TranslateParams = Record<string, string | number>;

export function isLanguage(value: unknown): value is Language {
  return value === 'es' || value === 'en' || value === 'ca';
}

/** Idioma sugerido a partir del idioma del dispositivo (ej: "ca-ES-valencia" → ca). */
export function detectLanguage(deviceLanguage?: string): Language {
  const lang = (deviceLanguage ?? (typeof navigator !== 'undefined' ? navigator.language : '') ?? '').toLowerCase();
  if (lang.startsWith('ca') || lang.startsWith('va')) return 'ca';
  if (lang.startsWith('en')) return 'en';
  return 'es';
}

export function translate(language: Language, key: TranslationKey, params?: TranslateParams): string {
  const template = DICTIONARIES[language]?.[key] ?? es[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match
  );
}

/** Valores de una clave en todos los idiomas (p. ej. para reconocer atajos en cualquier idioma). */
export function allTranslations(key: TranslationKey): string[] {
  return (Object.keys(DICTIONARIES) as Language[]).map((l) => DICTIONARIES[l][key]);
}

// Idioma activo a nivel de módulo: lo usan los servicios (que no son componentes React).
let currentLanguage: Language = 'es';

export function getCurrentLanguage(): Language {
  return currentLanguage;
}

export function setCurrentLanguage(language: Language): void {
  currentLanguage = language;
}

/** Traduce con el idioma activo. */
export function tr(key: TranslationKey, params?: TranslateParams): string {
  return translate(currentLanguage, key, params);
}
