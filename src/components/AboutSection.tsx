import React, { useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import { APP_VERSION } from '../version';
import { IS_PLAY_STORE } from '../config/buildFlavor';
import changelogEntries from '../data/changelog.json';
import {
  buildDiagnosticReport,
  type DiagnosticContext,
} from '../services/diagnostics/DiagnosticsStore';

interface ChangelogEntry {
  version: string;
  date: string;
  items: string[];
}

interface AboutSectionProps {
  diagnosticContext?: DiagnosticContext;
  /** Oculta enlaces externos de donación en builds de Google Play para cumplir Play Billing. */
  hideExternalFunding?: boolean;
}

export const AboutSection: React.FC<AboutSectionProps> = ({
  diagnosticContext,
  hideExternalFunding = IS_PLAY_STORE,
}) => {
  const { t, language } = useI18n();
  const [copiedReport, setCopiedReport] = useState(false);
  const isEnglish = language === 'en';

  const webUrl = isEnglish ? 'https://www.evagrade.com/en.html' : 'https://www.evagrade.com/';
  const guidesUrl = isEnglish
    ? 'https://www.evagrade.com/free-ai-keys.html'
    : 'https://www.evagrade.com/blog/api-keys-ia-gratis-docentes-evapocket/';
  const privacyUrl = isEnglish
    ? 'https://www.evagrade.com/privacy.html'
    : 'https://www.evagrade.com/privacidad.html';
  const termsUrl = isEnglish
    ? 'https://www.evagrade.com/terms.html'
    : 'https://www.evagrade.com/terminos.html';

  return (
    <div className="about-card">
      <div className="about-header">
        <strong>EvaPocket</strong>
        <span className="about-tagline">{t('about.tagline')}</span>
        <span className="about-creator">{t('about.creator')}</span>
      </div>

      <nav className="about-links" aria-label={t('about.linksAria')}>
        <a
          href={webUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="about-link-item"
        >
          <span>🌐 {t('about.website')}</span>
          <span className="about-link-meta">www.evagrade.com ↗</span>
        </a>
        <a
          href={guidesUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="about-link-item"
        >
          <span>📖 {t('about.guides')}</span>
          <span className="about-link-meta">↗</span>
        </a>
        <a
          href={privacyUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="about-link-item"
        >
          <span>🔒 {t('about.privacy')}</span>
          <span className="about-link-meta">↗</span>
        </a>
        <a
          href={termsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="about-link-item"
        >
          <span>📄 {t('about.terms')}</span>
          <span className="about-link-meta">↗</span>
        </a>
        <a href="mailto:contacto@evagrade.com" className="about-link-item">
          <span>✉️ {t('about.support')}</span>
          <span className="about-link-meta">contacto@evagrade.com</span>
        </a>
        {!hideExternalFunding && (
          <a
            href="https://ko-fi.com/rubencancho"
            target="_blank"
            rel="noopener noreferrer"
            className="about-link-item"
          >
            <span>☕ {t('about.donate')}</span>
            <span className="about-link-meta">ko-fi.com/rubencancho ↗</span>
          </a>
        )}
      </nav>

      <details className="about-changelog">
        <summary className="about-changelog-summary">
          <span>✨ {t('about.changelogTitle')}</span>
          <span className="about-link-meta">v{APP_VERSION}</span>
        </summary>
        <div className="about-changelog-list">
          {(changelogEntries as ChangelogEntry[]).map((entry) => (
            <div key={entry.version} className="about-changelog-entry">
              <div className="about-changelog-entry-header">
                <strong>v{entry.version}</strong>
                <span>{entry.date}</span>
              </div>
              <ul>
                {entry.items.map((item, idx) => (
                  <li key={`${entry.version}-${idx}`}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>

      <div className="about-diagnostics">
        <div className="about-diagnostics-actions">
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '7px 12px', fontSize: '0.8rem' }}
            onClick={async () => {
              const report = buildDiagnosticReport(diagnosticContext);
              try {
                if (navigator.clipboard?.writeText) {
                  await navigator.clipboard.writeText(report);
                } else {
                  const ta = document.createElement('textarea');
                  ta.value = report;
                  ta.style.position = 'fixed';
                  ta.style.opacity = '0';
                  document.body.appendChild(ta);
                  ta.select();
                  document.execCommand('copy');
                  document.body.removeChild(ta);
                }
                setCopiedReport(true);
                setTimeout(() => setCopiedReport(false), 2500);
              } catch {
                // silencioso si el portapapeles está restringido
              }
            }}
          >
            {copiedReport ? `✅ ${t('about.diagnosticsCopied')}` : `📋 ${t('about.copyDiagnostics')}`}
          </button>
          <a
            href={`mailto:contacto@evagrade.com?subject=${encodeURIComponent(
              `[EvaPocket v${APP_VERSION}] Reporte de incidencia`
            )}&body=${encodeURIComponent(
              `${t('about.reportEmailPrompt')}\n\n${buildDiagnosticReport(diagnosticContext)}`
            )}`}
            className="btn-secondary"
            style={{ padding: '7px 12px', fontSize: '0.8rem', textDecoration: 'none' }}
          >
            🐛 {t('about.reportBug')}
          </a>
        </div>
        <p className="about-diagnostics-note">{t('about.diagnosticsPrivacyNote')}</p>
      </div>

      <div className="about-footer-note">
        <p>{t('about.privacySummary')}</p>
        <p>{t('about.licenseSummary')}</p>
      </div>
    </div>
  );
};
