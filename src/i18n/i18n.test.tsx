import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { detectLanguage, setCurrentLanguage, translate } from './index';
import { I18nProvider } from './I18nContext';
import { useI18n } from './useI18n';
import { LanguageStorage } from './languageStorage';
import { LanguageSelector } from '../components/LanguageSelector';
import { SettingsModal } from '../components/SettingsModal';
import { buildWelcomeText } from '../utils/greeting';

function TestConsumer() {
  const { isLanguageChosen, language, t } = useI18n();
  if (!isLanguageChosen) return <LanguageSelector />;
  return (
    <div>
      <span data-testid="lang">{language}</span>
      <span data-testid="placeholder">{t('chat.placeholder')}</span>
      <SettingsModal isOpen onClose={vi.fn()} onProfileChanged={vi.fn()} />
    </div>
  );
}

describe('i18n', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setCurrentLanguage('es');
  });

  it('detectLanguage detecta valencià/català, inglés y español por defecto', () => {
    expect(detectLanguage('ca-ES-valencia')).toBe('ca');
    expect(detectLanguage('va-ES')).toBe('ca');
    expect(detectLanguage('en-GB')).toBe('en');
    expect(detectLanguage('es-ES')).toBe('es');
    expect(detectLanguage('fr-FR')).toBe('es');
  });

  it('translate interpola parámetros correctamente en es, ca y en', () => {
    expect(translate('es', 'app.welcomeHello', { name: 'Rubén' })).toBe('¡Hola, Rubén! 👋');
    expect(translate('ca', 'app.welcomeHello', { name: 'Rubén' })).toContain('Rubén');
    expect(translate('en', 'app.welcomeHello', { name: 'Rubén' })).toContain('Rubén');
  });

  it('buildWelcomeText se adapta al idioma activo', () => {
    setCurrentLanguage('en');
    expect(buildWelcomeText('RUBÉN')).toContain('EvaPocket');
    expect(buildWelcomeText('RUBÉN')).toContain('Rubén');
    expect(buildWelcomeText('RUBÉN')).not.toContain('Soy EvaPocket');
  });

  it('muestra LanguageSelector en primer arranque y permite cambiar de idioma en SettingsModal', async () => {
    vi.spyOn(LanguageStorage, 'get').mockResolvedValue(null);
    const setSpy = vi.spyOn(LanguageStorage, 'set').mockResolvedValue(undefined);

    render(
      <I18nProvider>
        <TestConsumer />
      </I18nProvider>
    );

    // En primer arranque muestra el selector de idioma
    const enBtn = await screen.findByRole('button', { name: /English/i });
    fireEvent.click(enBtn);

    await waitFor(() => {
      expect(screen.getByTestId('lang')).toHaveTextContent('en');
    });
    expect(setSpy).toHaveBeenCalledWith('en');
    expect(screen.getByRole('tab', { name: /About/i })).toBeInTheDocument();

    // Cambiar a Valencià desde el desplegable de SettingsModal
    const select = screen.getByLabelText('Language');
    fireEvent.change(select, { target: { value: 'ca' } });

    await waitFor(() => {
      expect(screen.getByTestId('lang')).toHaveTextContent('ca');
    });
    expect(setSpy).toHaveBeenCalledWith('ca');
    expect(screen.getByRole('tab', { name: /Informació/i })).toBeInTheDocument();
  });
});
