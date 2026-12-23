import React from 'react';
import { LANGUAGES, detectLanguage, type Language } from '../i18n';
import { useI18n } from '../i18n/useI18n';

/**
 * Pantalla de primer arranque para elegir el idioma. Se muestra en los tres idiomas a la vez
 * porque el usuario todavía no ha elegido ninguno.
 */
export const LanguageSelector: React.FC = () => {
  const { setLanguage } = useI18n();
  const suggested: Language = detectLanguage();

  return (
    <div className="language-screen" role="dialog" aria-label="Language / Idioma">
      <h1>📱 EvaPocket</h1>
      <p className="language-screen-title">
        Elige tu idioma · Choose your language · Tria el teu idioma
      </p>
      <div className="language-options">
        {LANGUAGES.map((l) => (
          <button
            key={l.code}
            type="button"
            className={`language-option ${l.code === suggested ? 'suggested' : ''}`}
            onClick={() => setLanguage(l.code)}
          >
            <span className="language-flag">{l.flag}</span>
            <span className="language-name">{l.name}</span>
            {l.code === suggested && <span className="language-check">✓</span>}
          </button>
        ))}
      </div>
    </div>
  );
};
