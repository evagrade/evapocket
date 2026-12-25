import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AboutSection } from './AboutSection';
import { I18nContext } from '../i18n/useI18n';
import { translate, type Language } from '../i18n';

function renderWithLang(language: Language, hideExternalFunding?: boolean) {
  return render(
    <I18nContext.Provider
      value={{
        language,
        setLanguage: vi.fn(),
        t: (key, params) => translate(language, key, params),
        isLanguageChosen: true,
      }}
    >
      <AboutSection hideExternalFunding={hideExternalFunding} />
    </I18nContext.Provider>
  );
}

describe('AboutSection', () => {
  it('muestra identidad para Moodle, creador, enlaces oficiales y aviso de privacidad en español', () => {
    renderWithLang('es');

    expect(screen.getByText('EvaPocket')).toBeInTheDocument();
    expect(screen.getByText(/Asistente docente para Moodle/i)).toBeInTheDocument();
    expect(screen.getByText(/Rubén Cancho/i)).toBeInTheDocument();

    const webLink = screen.getByRole('link', { name: /Web oficial/i });
    expect(webLink).toHaveAttribute('href', 'https://www.evagrade.com/');

    const privacyLink = screen.getByRole('link', { name: /Política de privacidad/i });
    expect(privacyLink).toHaveAttribute('href', 'https://www.evagrade.com/privacidad.html');

    const termsLink = screen.getByRole('link', { name: /Términos de uso/i });
    expect(termsLink).toHaveAttribute('href', 'https://www.evagrade.com/terminos.html');

    const supportLink = screen.getByRole('link', { name: /Soporte/i });
    expect(supportLink).toHaveAttribute('href', 'mailto:contacto@evagrade.com');

    expect(screen.getAllByText(/EvaGrade Software/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/Aules/i)).not.toBeInTheDocument();
  });

  it('adapta las URLs de web, privacidad, términos y guía al inglés', () => {
    renderWithLang('en');

    expect(screen.getByRole('link', { name: /Official website/i })).toHaveAttribute(
      'href',
      'https://www.evagrade.com/en.html'
    );
    expect(screen.getByRole('link', { name: /Free AI API Keys Guide/i })).toHaveAttribute(
      'href',
      'https://www.evagrade.com/free-ai-keys.html'
    );
    expect(screen.getByRole('link', { name: /Privacy policy/i })).toHaveAttribute(
      'href',
      'https://www.evagrade.com/privacy.html'
    );
    expect(screen.getByRole('link', { name: /Terms of use/i })).toHaveAttribute(
      'href',
      'https://www.evagrade.com/terms.html'
    );
  });

  it('ofrece botón de copiar informe técnico y enlace mailto pre-rellenado sin datos personales', () => {
    renderWithLang('es');

    expect(screen.getByRole('button', { name: /Copiar informe técnico/i })).toBeInTheDocument();
    const bugLink = screen.getByRole('link', { name: /Informar de un problema/i });
    expect(bugLink.getAttribute('href')).toContain('mailto:contacto@evagrade.com?');
    expect(bugLink.getAttribute('href')).toContain('EvaPocket%20Diagnostic%20Report');
  });

  it('muestra el historial de versiones desplegable con las novedades', () => {
    renderWithLang('es');

    expect(screen.getByText(/Novedades e historial de versiones/i)).toBeInTheDocument();
    expect(screen.getAllByText(/v0\.7\./i).length).toBeGreaterThanOrEqual(1);
  });

  it('muestra el enlace a Ko-fi en escritorio y lo oculta en builds de Google Play', () => {
    const { unmount } = renderWithLang('es', false);
    const kofiLink = screen.getByRole('link', { name: /Apoyar el proyecto \(Ko-fi\)/i });
    expect(kofiLink).toHaveAttribute('href', 'https://ko-fi.com/rubencancho');
    unmount();

    renderWithLang('es', true);
    expect(screen.queryByRole('link', { name: /Ko-fi/i })).not.toBeInTheDocument();
  });
});
