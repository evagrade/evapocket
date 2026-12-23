import React from 'react';
import type { AiConfig } from '../types/ai';
import { useI18n } from '../i18n/useI18n';

interface GradingSettingsTabProps {
  aiConfig: AiConfig;
  onChangePublishMode: (mode: AiConfig['gradePublishMode']) => void | Promise<void>;
  onToggleRubricBreakdownInFeedback: (enabled: boolean) => void | Promise<void>;
  onChangeDoubleCheckMode: (mode: AiConfig['doubleCheckGradingMode']) => void | Promise<void>;
}

/** Pestaña de configuración específica de corrección y evaluación. */
export const GradingSettingsTab: React.FC<GradingSettingsTabProps> = ({
  aiConfig,
  onChangePublishMode,
  onToggleRubricBreakdownInFeedback,
  onChangeDoubleCheckMode,
}) => {
  const { t } = useI18n();

  return (
    <section className="form-group">
      <label>{t('grading.settingsTitle')}</label>
      <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '0 0 12px 0' }}>
        {t('grading.settingsDesc')}
      </p>

      <div>
        <label
          htmlFor="grading-publish-mode-select"
          style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}
        >
          {t('ai.publishPolicyLabel')}
        </label>
        <select
          id="grading-publish-mode-select"
          className="form-input"
          style={{ width: '100%', marginTop: '4px' }}
          value={aiConfig.gradePublishMode ?? 'confirm'}
          onChange={(e) => onChangePublishMode(e.target.value as AiConfig['gradePublishMode'])}
        >
          <option value="draft_only">{t('ai.policyDraftOnly')}</option>
          <option value="confirm">{t('ai.policyConfirm')}</option>
          <option value="direct">{t('ai.policyDirect')}</option>
        </select>
      </div>

      <div style={{ marginTop: '14px' }}>
        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            fontSize: '0.84rem',
            color: 'var(--text-primary)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={aiConfig.includeRubricBreakdownInFeedback ?? true}
            onChange={(e) => onToggleRubricBreakdownInFeedback(e.target.checked)}
            style={{ marginTop: '2px' }}
          />
          <span>
            {t('ai.includeRubricBreakdownLabel')}
            <span
              style={{
                display: 'block',
                fontSize: '0.74rem',
                color: 'var(--text-muted)',
                marginTop: '2px',
              }}
            >
              {t('ai.includeRubricBreakdownHint')}
            </span>
          </span>
        </label>
      </div>

      <div style={{ marginTop: '14px' }}>
        <label
          htmlFor="grading-double-check-select"
          style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}
        >
          {t('grading.doubleCheckLabel')}
        </label>
        <select
          id="grading-double-check-select"
          className="form-input"
          style={{ width: '100%', marginTop: '4px' }}
          value={aiConfig.doubleCheckGradingMode ?? 'off'}
          onChange={(e) =>
            onChangeDoubleCheckMode(e.target.value as AiConfig['doubleCheckGradingMode'])
          }
        >
          <option value="off">{t('grading.doubleCheckOff')}</option>
          <option value="low_confidence">{t('grading.doubleCheckLow')}</option>
          <option value="always">{t('grading.doubleCheckAlways')}</option>
        </select>
        <p style={{ fontSize: '0.74rem', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
          {t('grading.doubleCheckHint')}
        </p>
      </div>
    </section>
  );
};
