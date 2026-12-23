import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  detectLanguage,
  setCurrentLanguage,
  translate,
  type Language,
} from './index';
import { LanguageStorage } from './languageStorage';
import { I18nContext, type I18nValue } from './useI18n';

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => detectLanguage());
  const [isLanguageChosen, setIsLanguageChosen] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    LanguageStorage.get().then((stored) => {
      if (cancelled) return;
      if (stored) {
        setCurrentLanguage(stored);
        setLanguageState(stored);
        setIsLanguageChosen(true);
      } else {
        setCurrentLanguage(detectLanguage());
      }
      setIsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language === 'ca' ? 'ca-valencia' : language;
    }
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    // Sincrónico para que los servicios (tr) ya usen el nuevo idioma al re-renderizar
    setCurrentLanguage(next);
    setLanguageState(next);
    setIsLanguageChosen(true);
    void LanguageStorage.set(next);
  }, []);

  const value = useMemo<I18nValue>(
    () => ({
      language,
      setLanguage,
      t: (key, params) => translate(language, key, params),
      isLanguageChosen,
    }),
    [language, setLanguage, isLanguageChosen]
  );

  if (!isLoaded) return null;
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};
