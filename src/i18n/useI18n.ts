import { createContext, useContext } from 'react';
import {
  translate,
  type Language,
  type TranslateParams,
  type TranslationKey,
} from './index';

export interface I18nValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: TranslationKey, params?: TranslateParams) => string;
  /** false mientras el usuario no haya elegido idioma (primer arranque) */
  isLanguageChosen: boolean;
}

// Valor por defecto (sin proveedor): español y sin pantalla de elección. Útil en tests.
export const I18nContext = createContext<I18nValue>({
  language: 'es',
  setLanguage: () => {},
  t: (key, params) => translate('es', key, params),
  isLanguageChosen: true,
});

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
