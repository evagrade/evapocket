import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { I18nProvider } from './i18n/I18nContext';
import { recordDiagnostic } from './services/diagnostics/DiagnosticsStore';
import { initTheme } from './services/theme/themeService';

initTheme();

window.addEventListener('error', (event) => {
  recordDiagnostic('error', 'app', event.message || 'Unhandled window error');
});
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason instanceof Error ? event.reason.message : String(event.reason || 'Unhandled promise rejection');
  recordDiagnostic('error', 'app', reason);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>,
);
