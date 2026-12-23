import { Preferences } from '@capacitor/preferences';
import { isLanguage, type Language } from './index';

const LANGUAGE_KEY = 'evapocket_language';

export const LanguageStorage = {
  /** Devuelve el idioma elegido por el usuario o null si aún no ha elegido (primer arranque). */
  async get(): Promise<Language | null> {
    try {
      const { value } = await Preferences.get({ key: LANGUAGE_KEY });
      return isLanguage(value) ? value : null;
    } catch {
      return null;
    }
  },

  async set(language: Language): Promise<void> {
    await Preferences.set({ key: LANGUAGE_KEY, value: language });
  },
};
