import React, { useEffect, useState } from 'react';
import type { MoodleProfile } from '../types/moodle';
import type { AiConfig } from '../types/ai';
import { useI18n } from '../i18n/useI18n';
import {
  getStoredThemePreference,
  resolveTheme,
  subscribeThemeChange,
  toggleLightDarkTheme,
  type ResolvedTheme,
} from '../services/theme/themeService';
import {
  formatShortModelName,
  getMissingAiConfigMessage,
  inferAiEndpointLabel,
} from '../utils/aiConfigValidation';

interface HeaderProps {
  activeProfile: MoodleProfile | null;
  isConnected: boolean;
  statusText: string;
  aiConfig?: AiConfig | null;
  aiEndpointName?: string | null;
  hasUpdate?: boolean;
  showDrawerButton?: boolean;
  showNewButton?: boolean;
  showSettingsButton?: boolean;
  onOpenSettings: () => void;
  onOpenAiSettings?: () => void;
  onOpenMoodleSettings?: () => void;
  onOpenDrawer?: () => void;
  onNewConversation?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeProfile,
  isConnected,
  statusText,
  aiConfig = null,
  aiEndpointName = null,
  hasUpdate = false,
  showDrawerButton = true,
  showNewButton = true,
  showSettingsButton = true,
  onOpenSettings,
  onOpenAiSettings,
  onOpenMoodleSettings,
  onOpenDrawer,
  onNewConversation,
}) => {
  const { t } = useI18n();
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(getStoredThemePreference()),
  );

  useEffect(() => {
    return subscribeThemeChange((_pref, resolved) => {
      setResolvedTheme(resolved);
    });
  }, []);

  const aiModelRaw = aiConfig?.model?.trim() || '';
  const aiBaseUrl = aiConfig?.baseUrl?.trim() || '';
  const aiEndpointLabel = inferAiEndpointLabel(aiBaseUrl, aiEndpointName);
  const aiShortModel = formatShortModelName(aiModelRaw);
  const isAiConfigured = Boolean(aiBaseUrl && aiModelRaw);
  const isAiReady = Boolean(aiConfig && getMissingAiConfigMessage(aiConfig) === null);

  const aiTooltip = !isAiConfigured
    ? t('header.aiUnconfiguredTitle')
    : isAiReady
      ? t('header.aiActiveTitle', {
          endpoint: aiEndpointLabel || aiBaseUrl,
          model: aiModelRaw,
        })
      : t('header.aiMissingKeyTitle', {
          endpoint: aiEndpointLabel || aiBaseUrl,
          model: aiModelRaw,
        });

  return (
    <header className="app-header">
      <div className="header-brand">
        {showDrawerButton && onOpenDrawer && (
          <button
            type="button"
            className="btn-icon"
            onClick={onOpenDrawer}
            title={t('header.menuAria')}
            aria-label={t('header.menuAria')}
            style={{ position: 'relative' }}
          >
            ☰
            {!showSettingsButton && hasUpdate && <span className="header-badge-dot" />}
          </button>
        )}
        <h1>EvaPocket</h1>
      </div>

      <div className="header-status-pills">
        <button
          type="button"
          className="status-badge clickable"
          onClick={onOpenMoodleSettings ?? onOpenSettings}
          title={statusText}
        >
          <span className={`status-dot ${isConnected ? 'connected' : 'error'}`} />
          <span className="status-badge-text">
            {activeProfile ? activeProfile.name : t('header.noProfile')}
          </span>
        </button>

        <button
          type="button"
          className="status-badge status-badge-ai clickable"
          onClick={onOpenAiSettings ?? onOpenSettings}
          title={aiTooltip}
        >
          <span className={`status-dot ${isAiReady ? 'connected' : 'error'}`} />
          <span className="status-badge-text">
            {isAiConfigured ? (
              <>
                {aiEndpointLabel && (
                  <>
                    <span className="ai-pill-endpoint">{aiEndpointLabel} ·</span>{' '}
                  </>
                )}
                <span>{aiShortModel}</span>
              </>
            ) : (
              t('header.noAi')
            )}
          </span>
        </button>
      </div>

      <div className="header-actions">
        <button
          type="button"
          className="btn-icon"
          onClick={() => toggleLightDarkTheme()}
          title={resolvedTheme === 'dark' ? t('theme.toggleToLight') : t('theme.toggleToDark')}
          aria-label={resolvedTheme === 'dark' ? t('theme.toggleToLight') : t('theme.toggleToDark')}
        >
          {resolvedTheme === 'dark' ? '☀️' : '🌙'}
        </button>
        {showNewButton && onNewConversation && (
          <button
            type="button"
            className="btn-icon"
            onClick={onNewConversation}
            title={t('header.newChat')}
            aria-label={t('header.newChat')}
          >
            ＋
          </button>
        )}
        {showSettingsButton && (
          <button
            type="button"
            className="btn-icon"
            onClick={onOpenSettings}
            title={hasUpdate ? t('header.settingsTitleUpdate') : t('header.settingsTitle')}
            aria-label={t('header.settingsAria')}
            style={{ position: 'relative' }}
          >
            ⚙️
            {hasUpdate && <span className="header-badge-dot" />}
          </button>
        )}
      </div>
    </header>
  );
};
