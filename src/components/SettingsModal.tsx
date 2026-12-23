import React, { useState, useEffect, useRef } from 'react';
import type { EnabledCourseRef, MoodleCourse, MoodleProfile } from '../types/moodle';
import type { AiConfig, AiEndpoint } from '../types/ai';
import { ProfileStorage, DEFAULT_AI_CONFIG } from '../services/storage/profileStorage';
import { MoodleClient } from '../services/moodle/MoodleClient';
import { OpenAiClient } from '../services/ai/OpenAiClient';
import { IS_PLAY_STORE } from '../config/buildFlavor';
import { getSwipeDirection, getAdjacentItem } from '../utils/swipe';
import { updateService, CURRENT_APP_VERSION, type UpdateCheckResult, type DownloadProgressEvent } from '../services/updater/UpdateService';
import { AboutSection } from './AboutSection';
import { PlayStoreUpdateControls } from './PlayStoreUpdateControls';
import { GradingSettingsTab } from './GradingSettingsTab';
import { LANGUAGES, type Language, type TranslationKey } from '../i18n';
import { useI18n } from '../i18n/useI18n';
import {
  getStoredThemePreference,
  setThemePreference,
  subscribeThemeChange,
  type ThemePreference,
} from '../services/theme/themeService';
import {
  ENDPOINT_TEMPLATES,
  resolveTemplateIdForBaseUrl,
  type EndpointTemplate,
} from '../config/aiEndpointTemplates';

export type SettingsTab = 'ai' | 'grading' | 'moodle' | 'updates';

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; icon: string; labelKey: TranslationKey }> = [
  { id: 'ai', icon: '🧠', labelKey: 'settings.tab.ai' },
  { id: 'grading', icon: '📝', labelKey: 'settings.tab.grading' },
  { id: 'moodle', icon: '🏫', labelKey: 'settings.tab.moodle' },
  { id: 'updates', icon: 'ℹ️', labelKey: 'settings.tab.updates' },
];

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProfileChanged: () => void;
  initialTab?: SettingsTab;
  autoManageCourses?: boolean;
  hasUpdate?: boolean;
}

function createEmptyEndpoint(): AiEndpoint {
  return {
    id: `ep-${Date.now()}`,
    name: '',
    baseUrl: '',
    apiKey: '',
    defaultModel: '',
    models: [],
  };
}

async function readClipboardText(): Promise<string> {
  try {
    if (navigator.clipboard && navigator.clipboard.readText) {
      return await navigator.clipboard.readText();
    }
  } catch {
    // Fallback si el navegador/móvil bloquea permisos
  }
  return '';
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  onProfileChanged,
  initialTab = 'ai',
  autoManageCourses = false,
  hasUpdate = false,
}) => {
  const { t, language, setLanguage } = useI18n();
  const [themePref, setThemePref] = useState<ThemePreference>(() => getStoredThemePreference());

  useEffect(() => {
    return subscribeThemeChange((pref) => {
      setThemePref(pref);
    });
  }, []);
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [slideDir, setSlideDir] = useState<'next' | 'prev' | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const goToTab = (tab: SettingsTab) => {
    if (tab === activeTab) return;
    setSlideDir(SETTINGS_TABS.findIndex((t) => t.id === tab) > SETTINGS_TABS.findIndex((t) => t.id === activeTab) ? 'next' : 'prev');
    setActiveTab(tab);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    // No interferir con la selección de texto o controles de formulario
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const t = e.changedTouches[0];
    const dir = getSwipeDirection(t.clientX - start.x, t.clientY - start.y);
    if (!dir) return;
    const ids = SETTINGS_TABS.map((x) => x.id);
    goToTab(getAdjacentItem(ids, activeTab, dir));
  };

  const [profiles, setProfiles] = useState<MoodleProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [aiConfig, setAiConfig] = useState<AiConfig>(DEFAULT_AI_CONFIG);
  const [endpoints, setEndpoints] = useState<AiEndpoint[]>([]);
  const [activeEndpointId, setActiveEndpointId] = useState<string | null>(null);
  const [editingEndpoint, setEditingEndpoint] = useState<AiEndpoint>(() => createEmptyEndpoint());
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [isCreatingEndpoint, setIsCreatingEndpoint] = useState<boolean>(false);
  const [showApiKey, setShowApiKey] = useState<boolean>(false);
  const [isLoadingModels, setIsLoadingModels] = useState<boolean>(false);
  const [loadingModelsForId, setLoadingModelsForId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [aiTestResult, setAiTestResult] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isTestingAi, setIsTestingAi] = useState(false);

  // Estado de Actualizaciones
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressEvent | null>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const [canInstall, setCanInstall] = useState<boolean | null>(null);
  const [updateFeedback, setUpdateFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Formulario nuevo perfil Moodle
  const [authMethod, setAuthMethod] = useState<'credentials' | 'token'>('credentials');
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');

  // Gestor de cursos habilitados por perfil Moodle
  const [managingCoursesProfileId, setManagingCoursesProfileId] = useState<string | null>(null);
  const [availableCourses, setAvailableCourses] = useState<MoodleCourse[]>([]);
  const [selectedCourseIds, setSelectedCourseIds] = useState<Set<number>>(new Set());
  const [isLoadingCourses, setIsLoadingCourses] = useState(false);

  const loadData = async () => {
    const loadedProfiles = await ProfileStorage.getProfiles();
    const active = await ProfileStorage.getActiveProfileId();
    const savedAiConfig = await ProfileStorage.getAiConfig();
    const loadedEndpoints = await ProfileStorage.getAiEndpoints();
    const savedActiveEpId = await ProfileStorage.getActiveAiEndpointId();

    setProfiles(loadedProfiles);
    setActiveProfileId(active || (loadedProfiles[0]?.id ?? null));
    setAiConfig(savedAiConfig);

    setEndpoints(loadedEndpoints);
    const activeEp =
      loadedEndpoints.find((e) => e.id === savedActiveEpId) || loadedEndpoints[0] || null;
    setActiveEndpointId(activeEp?.id ?? null);
    if (activeEp) {
      setEditingEndpoint({ ...activeEp, models: activeEp.models || [] });
      setSelectedTemplateId(resolveTemplateIdForBaseUrl(activeEp.baseUrl));
      setIsCreatingEndpoint(false);
    } else {
      setEditingEndpoint(createEmptyEndpoint());
      setSelectedTemplateId('');
      setIsCreatingEndpoint(true);
    }
  };

  const [prevOpen, setPrevOpen] = useState(false);
  if (isOpen && !prevOpen) {
    setPrevOpen(true);
    setActiveTab(initialTab);
    setTestResult(null);
    setAiTestResult(null);
    setUpdateFeedback(null);
  } else if (!isOpen && prevOpen) {
    setPrevOpen(false);
  }

  useEffect(() => {
    if (isOpen) {
      void Promise.resolve().then(async () => {
        const loadedProfiles = await ProfileStorage.getProfiles();
        const activeId = await ProfileStorage.getActiveProfileId();
        await loadData();
        if (autoManageCourses && loadedProfiles.length > 0) {
          const target = loadedProfiles.find((p) => p.id === activeId) || loadedProfiles[0];
          if (target) {
            void handleOpenCourseManager(target);
          }
        }
      });
    }
  }, [isOpen, autoManageCourses]);

  const handleCheckUpdates = async () => {
    setIsCheckingUpdate(true);
    setUpdateFeedback(null);
    setDownloadProgress(null);
    try {
      const res = await updateService.checkForUpdates();
      const canInst = await updateService.canInstallPackages();
      setCanInstall(canInst);
      setUpdateResult(res);
    } catch (err) {
      setUpdateFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Error al comprobar actualizaciones',
      });
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateResult?.manifest) return;
    setIsInstalling(true);
    setUpdateFeedback(null);
    try {
      await updateService.installUpdate(updateResult.manifest, (progress) => {
        setDownloadProgress(progress);
      });
      setUpdateFeedback({ ok: true, msg: 'Instalador iniciado. Sigue los pasos en pantalla.' });
    } catch (err) {
      setUpdateFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Error al instalar la actualización',
      });
    } finally {
      setIsInstalling(false);
    }
  };

  const handleOpenInstallSettings = async () => {
    await updateService.openInstallPermissionSettings();
  };

  if (!isOpen) return null;

  const handleSaveEndpoint = async () => {
    if (!editingEndpoint.baseUrl.trim()) {
      setAiTestResult('❌ Indica una URL Base compatible con OpenAI (ej: https://api.openai.com/v1).');
      return;
    }
    if (!editingEndpoint.defaultModel.trim()) {
      setAiTestResult('❌ Indica o selecciona un modelo por defecto para este endpoint.');
      return;
    }

    const savedList = await ProfileStorage.saveAiEndpoint(editingEndpoint, true);
    const savedEp = savedList.find((e) => e.id === editingEndpoint.id) || editingEndpoint;
    setEndpoints(savedList);
    setActiveEndpointId(savedEp.id);
    setEditingEndpoint({ ...savedEp, models: savedEp.models || [] });
    setIsCreatingEndpoint(false);

    const updatedConfig = await ProfileStorage.getAiConfig();
    setAiConfig(updatedConfig);
    setAiTestResult(`✅ Endpoint "${savedEp.name}" guardado y activado (${savedEp.defaultModel}).`);
    onProfileChanged();
  };

  const handleActivateEndpoint = async (ep: AiEndpoint) => {
    await ProfileStorage.setActiveAiEndpoint(ep.id);
    setActiveEndpointId(ep.id);
    setEditingEndpoint({ ...ep, models: ep.models || [] });
    setSelectedTemplateId(resolveTemplateIdForBaseUrl(ep.baseUrl));
    setIsCreatingEndpoint(false);
    const updatedConfig = await ProfileStorage.getAiConfig();
    setAiConfig(updatedConfig);
    setAiTestResult(`✅ Endpoint activo: "${ep.name}" (${ep.defaultModel}).`);
    onProfileChanged();
  };

  const handleEditEndpoint = (ep: AiEndpoint) => {
    setEditingEndpoint({ ...ep, models: ep.models || [] });
    setSelectedTemplateId(resolveTemplateIdForBaseUrl(ep.baseUrl));
    setIsCreatingEndpoint(false);
    setAiTestResult(null);
  };

  const handleNewEndpoint = () => {
    setEditingEndpoint(createEmptyEndpoint());
    setSelectedTemplateId('');
    setIsCreatingEndpoint(true);
    setAiTestResult(null);
  };

  const handleDeleteEndpoint = async (ep: AiEndpoint) => {
    if (!confirm(`¿Eliminar el endpoint "${ep.name}"?`)) return;
    const remaining = await ProfileStorage.deleteAiEndpoint(ep.id);
    setEndpoints(remaining);
    const newActiveId = await ProfileStorage.getActiveAiEndpointId();
    setActiveEndpointId(newActiveId);
    const nextEp = remaining.find((e) => e.id === newActiveId) || remaining[0];
    if (nextEp) {
      setEditingEndpoint({ ...nextEp, models: nextEp.models || [] });
      setSelectedTemplateId(resolveTemplateIdForBaseUrl(nextEp.baseUrl));
      setIsCreatingEndpoint(false);
    } else {
      setEditingEndpoint(createEmptyEndpoint());
      setSelectedTemplateId('');
      setIsCreatingEndpoint(true);
    }
    onProfileChanged();
  };

  const handleApplyTemplate = (tpl: EndpointTemplate) => {
    setAiTestResult(null);
    setSelectedTemplateId(tpl.id);
    setEditingEndpoint((prev) => ({
      ...prev,
      name: tpl.name,
      baseUrl: tpl.baseUrl,
      defaultModel: tpl.defaultModel,
      apiKey: tpl.needsKey ? prev.apiKey : '',
      models: [],
    }));
  };

  const handleChangeEndpointModel = async (ep: AiEndpoint, newModel: string) => {
    const updated: AiEndpoint = {
      ...ep,
      defaultModel: newModel,
      models: Array.from(new Set([...(ep.models || []), newModel].filter(Boolean))),
    };
    const isActive = ep.id === activeEndpointId;
    const savedList = await ProfileStorage.saveAiEndpoint(updated, isActive);
    setEndpoints(savedList);
    if (editingEndpoint.id === ep.id) {
      setEditingEndpoint(updated);
    }
    if (isActive) {
      const updatedConfig = await ProfileStorage.getAiConfig();
      setAiConfig(updatedConfig);
      onProfileChanged();
    }
  };

  const handleRefreshEndpointModels = async (ep: AiEndpoint) => {
    setLoadingModelsForId(ep.id);
    setAiTestResult(null);
    try {
      const client = new OpenAiClient({
        baseUrl: ep.baseUrl,
        apiKey: ep.apiKey,
        model: ep.defaultModel,
      });
      const models = await client.listModels();
      if (models.length === 0) {
        setAiTestResult(`⚠️ "${ep.name}" no devolvió modelos en /models.`);
      } else {
        const nextDefault = ep.defaultModel && models.includes(ep.defaultModel)
          ? ep.defaultModel
          : ep.defaultModel || models[0];
        const updated: AiEndpoint = { ...ep, models, defaultModel: nextDefault };
        const savedList = await ProfileStorage.saveAiEndpoint(updated, ep.id === activeEndpointId);
        setEndpoints(savedList);
        if (editingEndpoint.id === ep.id) {
          setEditingEndpoint(updated);
        }
        setAiTestResult(`✅ ${models.length} modelos cargados para "${ep.name}".`);
      }
    } catch (err) {
      setAiTestResult(
        `❌ Error cargando modelos de "${ep.name}": ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setLoadingModelsForId(null);
    }
  };

  const handleFetchModels = async () => {
    if (!editingEndpoint.baseUrl.trim()) {
      setAiTestResult('❌ Introduce primero la URL Base del endpoint.');
      return;
    }
    setIsLoadingModels(true);
    setAiTestResult(null);
    try {
      const client = new OpenAiClient({
        baseUrl: editingEndpoint.baseUrl.trim(),
        apiKey: editingEndpoint.apiKey?.trim().replace(/^Bearer\s+/i, '') || '',
        model: editingEndpoint.defaultModel.trim(),
      });
      const models = await client.listModels();
      if (models.length === 0) {
        setAiTestResult('⚠️ El endpoint no devolvió modelos en /models. Puedes escribir el nombre del modelo a mano.');
      } else {
        setEditingEndpoint((prev) => ({
          ...prev,
          models,
          defaultModel: prev.defaultModel.trim() || models[0],
        }));
        setAiTestResult(`✅ ${models.length} modelos cargados. Elige el modelo por defecto y guarda.`);
      }
    } catch (err) {
      setAiTestResult(`❌ Error al cargar modelos: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsLoadingModels(false);
    }
  };

  const handlePasteApiKey = async () => {
    const raw = await readClipboardText();
    if (!raw) {
      alert('No se pudo leer el portapapeles o está vacío.');
      return;
    }
    let clean = raw.trim();
    const bearerMatch = clean.match(/Bearer\s+([a-zA-Z0-9._-]+)/i);
    if (bearerMatch) {
      clean = bearerMatch[1];
    } else {
      clean = clean.replace(/^Bearer\s+/i, '');
    }
    setEditingEndpoint((prev) => ({ ...prev, apiKey: clean }));
  };

  const handleTestAi = async () => {
    if (!editingEndpoint.baseUrl.trim() || !editingEndpoint.defaultModel.trim()) {
      setAiTestResult('❌ Indica URL Base y modelo antes de probar.');
      return;
    }
    setIsTestingAi(true);
    setAiTestResult(null);
    try {
      const client = new OpenAiClient({
        baseUrl: editingEndpoint.baseUrl.trim(),
        model: editingEndpoint.defaultModel.trim(),
        apiKey: editingEndpoint.apiKey?.trim().replace(/^Bearer\s+/i, '') || '',
      });
      const res = await client.createChatCompletion({
        messages: [{ role: 'user', content: 'Responde únicamente con la palabra "OK".' }],
      });
      const rawReply = res.choices?.[0]?.message?.content;
      const reply = typeof rawReply === 'string' && rawReply ? rawReply : 'Sin respuesta';
      setAiTestResult(`✅ Conexión exitosa. Respuesta: "${reply.trim()}"`);
    } catch (err) {
      setAiTestResult(`❌ Error conectando: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsTestingAi(false);
    }
  };

  const handleChangePublishMode = async (mode: AiConfig['gradePublishMode']) => {
    const updated: AiConfig = { ...aiConfig, gradePublishMode: mode };
    setAiConfig(updated);
    await ProfileStorage.saveAiConfig(updated);
    onProfileChanged();
  };

  const handleToggleRubricBreakdownInFeedback = async (enabled: boolean) => {
    const updated: AiConfig = { ...aiConfig, includeRubricBreakdownInFeedback: enabled };
    setAiConfig(updated);
    await ProfileStorage.saveAiConfig(updated);
    onProfileChanged();
  };

  const handleChangeDoubleCheckMode = async (mode: AiConfig['doubleCheckGradingMode']) => {
    const updated: AiConfig = { ...aiConfig, doubleCheckGradingMode: mode };
    setAiConfig(updated);
    await ProfileStorage.saveAiConfig(updated);
    onProfileChanged();
  };

  const handleOpenCourseManager = async (profile: MoodleProfile) => {
    if (managingCoursesProfileId === profile.id) {
      setManagingCoursesProfileId(null);
      return;
    }
    setManagingCoursesProfileId(profile.id);
    setIsLoadingCourses(true);
    setTestResult(null);
    setSelectedCourseIds(new Set((profile.enabledCourses || []).map((c) => c.id)));
    try {
      const client = new MoodleClient(profile, {
        onTokenRefreshed: async (newToken, updated) => {
          await ProfileStorage.saveProfile({
            ...updated,
            credentials: { ...updated.credentials, token: newToken },
          });
        },
      });
      const courses = await client.getCourses();
      setAvailableCourses(courses);
    } catch (err) {
      setAvailableCourses([]);
      setTestResult(
        `❌ Error cargando cursos: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setIsLoadingCourses(false);
    }
  };

  const handleToggleCourseId = (courseId: number) => {
    setSelectedCourseIds((prev) => {
      const next = new Set(prev);
      if (next.has(courseId)) next.delete(courseId);
      else next.add(courseId);
      return next;
    });
  };

  const handleSaveEnabledCourses = async (profile: MoodleProfile) => {
    const enabledCourses: EnabledCourseRef[] = availableCourses
      .filter((c) => selectedCourseIds.has(c.id))
      .map((c) => ({
        id: c.id,
        name: c.fullname || c.shortname,
        shortname: c.shortname,
      }));

    const activeStillValid =
      profile.activeCourseId && enabledCourses.some((c) => c.id === profile.activeCourseId)
        ? profile.activeCourseId
        : enabledCourses.length === 1
          ? enabledCourses[0].id
          : null;

    const updated: MoodleProfile = {
      ...profile,
      enabledCourses,
      activeCourseId: activeStillValid,
    };

    await ProfileStorage.saveProfile(updated);
    await loadData();
    setManagingCoursesProfileId(null);
    setTestResult(
      enabledCourses.length > 0
        ? `✅ ${enabledCourses.length} curso(s) habilitado(s) para trabajar con la IA.`
        : '✅ Filtro de cursos limpiado (todos los cursos visibles).'
    );
    onProfileChanged();
  };

  const handlePasteMoodleToken = async () => {
    const raw = await readClipboardText();
    if (raw) {
      setToken(raw.trim());
    }
  };

  const handleAddProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !baseUrl.trim()) {
      alert('Por favor, indica un nombre y la URL base.');
      return;
    }

    if (authMethod === 'credentials') {
      if (!username.trim() || !password.trim()) {
        alert('Por favor, indica tu usuario y contraseña de Moodle.');
        return;
      }
    } else {
      if (!token.trim()) {
        alert('Por favor, indica el token del WebService.');
        return;
      }
    }

    const newProfile: MoodleProfile = {
      id: `moodle-${Date.now()}`,
      name: name.trim(),
      baseUrl: baseUrl.trim(),
      authType: authMethod === 'credentials' ? 'credentials' : 'token',
      credentials: {
        username: authMethod === 'credentials' ? username.trim() : undefined,
        password: authMethod === 'credentials' ? password.trim() : undefined,
        token: authMethod === 'token' ? token.trim() : undefined,
      },
    };

    setIsTesting(true);
    setTestResult(null);

    const client = new MoodleClient(newProfile);
    const res = await client.testConnection();
    setIsTesting(false);

    if (res.ok) {
      if (res.token) {
        newProfile.credentials.token = res.token;
      }
      await ProfileStorage.saveProfile(newProfile);
      setName('');
      setUsername('');
      setPassword('');
      setToken('');
      setTestResult(`✅ Perfil añadido y conectado: ${res.siteName} (${res.username}). Elige ahora tus cursos.`);
      await loadData();
      onProfileChanged();
      void handleOpenCourseManager(newProfile);
    } else {
      if (confirm(`No se pudo conectar con esas credenciales:\n${res.error}\n\n¿Deseas guardar el perfil de todos modos?`)) {
        await ProfileStorage.saveProfile(newProfile);
        await loadData();
        onProfileChanged();
      }
      setTestResult(`❌ Error de conexión: ${res.error}`);
    }
  };

  const handleSelectProfile = async (id: string) => {
    await ProfileStorage.setActiveProfile(id);
    setActiveProfileId(id);
    onProfileChanged();
  };

  const handleConnectDemoMoodle = async () => {
    const existing = profiles.find((p) => p.id === 'moodle-demo-mount-orange');
    if (existing) {
      await handleSelectProfile(existing.id);
      setTestResult('✅ Perfil Moodle Demo activado.');
      return;
    }

    const demoProfile: MoodleProfile = {
      id: 'moodle-demo-mount-orange',
      name: 'Moodle Demo (Mount Orange)',
      baseUrl: 'https://school.moodledemo.net',
      authType: 'credentials',
      credentials: {
        username: 'teacher',
        password: 'moodle26',
      },
      active: true,
    };

    setIsTesting(true);
    setTestResult(null);
    const client = new MoodleClient(demoProfile);
    const res = await client.testConnection();
    setIsTesting(false);

    if (res.ok) {
      if (res.token) {
        demoProfile.credentials.token = res.token;
      }
      try {
        const demoCourses = await client.getCourses();
        const enabled: EnabledCourseRef[] = demoCourses.slice(0, 3).map((c) => ({
          id: c.id,
          name: c.fullname || c.shortname,
          shortname: c.shortname,
        }));
        if (enabled.length > 0) {
          demoProfile.enabledCourses = enabled;
          demoProfile.activeCourseId = enabled[0].id;
        }
      } catch {
        // Si falla la carga automática, el usuario podrá elegir cursos manualmente
      }
      await ProfileStorage.saveProfile(demoProfile);
      setTestResult(
        language === 'en'
          ? `✅ Connected to Moodle Demo: ${res.siteName} (${res.username})`
          : `✅ Conectado a Moodle Demo: ${res.siteName} (${res.username})`
      );
      await loadData();
      onProfileChanged();
    } else {
      setTestResult(
        language === 'en'
          ? `❌ Could not connect to Moodle Demo: ${res.error}`
          : `❌ No se pudo conectar a Moodle Demo: ${res.error}`
      );
    }
  };

  const handleDeleteProfile = async (id: string) => {
    if (confirm('¿Eliminar este perfil de Moodle?')) {
      await ProfileStorage.deleteProfile(id);
      await loadData();
      onProfileChanged();
    }
  };

  const handleTestConnection = async (profile: MoodleProfile) => {
    setIsTesting(true);
    setTestResult(null);
    const client = new MoodleClient(profile);
    const res = await client.testConnection();
    setIsTesting(false);
    if (res.ok) {
      if (res.token && res.token !== profile.credentials.token) {
        profile.credentials.token = res.token;
        await ProfileStorage.saveProfile(profile);
        await loadData();
      }
      setTestResult(`✅ Conexión exitosa: ${res.siteName} (${res.username})`);
    } else {
      setTestResult(`❌ Error de conexión: ${res.error}`);
    }
  };

  return (
    <div
      className="modal-overlay"
      onClick={() => onClose()}
    >
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera del Modal */}
        <div className="modal-header">
          <h2>{t('settings.title')}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <select
              className="settings-theme-select"
              aria-label={t('theme.selectAria')}
              title={t('theme.label')}
              value={themePref}
              onChange={(e) => setThemePreference(e.target.value as ThemePreference)}
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '4px 8px',
                fontSize: '0.82rem',
                cursor: 'pointer',
              }}
            >
              <option value="light">{t('theme.light')}</option>
              <option value="dark">{t('theme.dark')}</option>
              <option value="system">{t('theme.system')}</option>
            </select>
            <select
              className="settings-lang-select"
              aria-label={t('language.selectAria')}
              title={t('language.label')}
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '4px 8px',
                fontSize: '0.82rem',
                cursor: 'pointer',
              }}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.flag} {l.short}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-icon modal-close-btn"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }}
              aria-label={t('settings.closeAria')}
              title={t('common.close')}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Layout responsive: pestañas horizontales en móvil / 2 columnas estilo Gemini en escritorio */}
        <div className="settings-layout">
        {/* Pestañas de Navegación (fijas) */}
        <div className="modal-tabs" role="tablist">
          {SETTINGS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`modal-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => goToTab(tab.id)}
            >
              <span className="modal-tab-icon">{tab.icon}</span>
              <span className="modal-tab-label">
                {t(tab.labelKey)}
                {tab.id === 'moodle' && profiles.length > 0 ? ` (${profiles.length})` : ''}
              </span>
              {tab.id === 'updates' && hasUpdate && <span className="header-badge-dot" style={{ top: '4px', right: '18%' }} />}
            </button>
          ))}
        </div>

        {/* Contenido de la pestaña activa: único elemento con scroll; deslizar para cambiar de pestaña */}
        <div
          className={`modal-body ${slideDir ? `slide-in-${slideDir}` : ''}`}
          key={activeTab}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >

        {/* PESTAÑA 1: ENDPOINTS OPENAI Y MODELOS */}
        {activeTab === 'ai' && (
          <section className="form-group" style={{ gap: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <div>
                <label>{t('ai.endpointsTitle')}</label>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: '2px 0 0 0' }}>
                  {t('ai.endpointsSubtitle')}
                </p>
              </div>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '6px 10px', fontSize: '0.8rem', whiteSpace: 'nowrap' }}
                onClick={handleNewEndpoint}
              >
                {t('ai.newBtn')}
              </button>
            </div>

            <a
              href={
                language === 'en'
                  ? 'https://www.evagrade.com/free-ai-keys'
                  : 'https://www.evagrade.com/blog/api-keys-ia-gratis-docentes-evapocket/'
              }
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.78rem',
                color: 'var(--accent-primary)',
                textDecoration: 'none',
                padding: '7px 10px',
                borderRadius: '8px',
                background: 'rgba(59, 130, 246, 0.1)',
                border: '1px solid rgba(59, 130, 246, 0.25)',
              }}
            >
              <span>📖</span>
              <span>
                {language === 'en'
                  ? 'Guide: Free AI API keys & models (Groq, OpenRouter, Gemini, Ollama)'
                  : language === 'ca'
                    ? 'Guia: API keys i models d’IA gratis (Groq, OpenRouter, Gemini, Ollama)'
                    : 'Guía: API keys y modelos de IA gratis (Groq, OpenRouter, Gemini, Ollama)'}
              </span>
            </a>

            {/* LISTA DE ENDPOINTS GUARDADOS */}
            {endpoints.length > 0 && (
              <div className="ai-endpoint-list">
                {endpoints.map((ep) => {
                  const isActive = ep.id === activeEndpointId;
                  const modelOptions = Array.from(
                    new Set([...(ep.models || []), ep.defaultModel].filter(Boolean))
                  );
                  const isRefreshing = loadingModelsForId === ep.id;
                  return (
                    <div
                      key={ep.id}
                      className={`ai-endpoint-card ${isActive ? 'active' : ''}`}
                    >
                      <div className="ai-endpoint-top">
                        <div className="ai-endpoint-info">
                          <div className="ai-endpoint-name">
                            <span>{ep.name}</span>
                            {isActive && (
                              <span style={{ fontSize: '0.72rem', color: 'var(--accent-primary)' }}>
                                {t('ai.activeBadge')}
                              </span>
                            )}
                          </div>
                          <div className="ai-endpoint-meta">{ep.baseUrl}</div>
                        </div>
                        <div className="ai-endpoint-actions">
                          {!isActive && (
                            <button
                              type="button"
                              className="btn-primary"
                              style={{ padding: '5px 10px', fontSize: '0.76rem' }}
                              onClick={() => handleActivateEndpoint(ep)}
                            >
                              {t('ai.useBtn')}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '5px 9px', fontSize: '0.76rem' }}
                            onClick={() => handleEditEndpoint(ep)}
                            title={t('ai.editEndpointTitle')}
                          >
                            ✏️
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '5px 9px', fontSize: '0.76rem' }}
                            onClick={() => handleDeleteEndpoint(ep)}
                            title={t('ai.deleteEndpointTitle')}
                          >
                            🗑️
                          </button>
                        </div>
                      </div>

                      <div className="ai-endpoint-model-row">
                        <select
                          aria-label={t('ai.modelForAria', { name: ep.name })}
                          className="form-input ai-endpoint-model-select"
                          value={ep.defaultModel}
                          onChange={(e) => handleChangeEndpointModel(ep, e.target.value)}
                        >
                          {modelOptions.length === 0 && (
                            <option value="">{t('ai.noModelsOption')}</option>
                          )}
                          {modelOptions.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '5px 9px', fontSize: '0.76rem', whiteSpace: 'nowrap' }}
                          onClick={() => handleRefreshEndpointModels(ep)}
                          disabled={isRefreshing}
                          title={t('ai.refreshModelsTitle')}
                        >
                          {isRefreshing ? '⏳' : t('ai.modelsBtn')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* EDITOR COMPACTO DE ENDPOINT */}
            <div className="ai-editor-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '0.85rem' }}>
                  {isCreatingEndpoint
                    ? t('ai.newEndpointHeading')
                    : t('ai.editingEndpointHeading', { name: editingEndpoint.name || 'Endpoint' })}
                </strong>
              </div>

              <div className="ai-template-picker">
                <label
                  htmlFor="ai-template-select"
                  style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}
                >
                  {t('ai.templateLabel')}
                </label>
                <select
                  id="ai-template-select"
                  aria-label={t('ai.templatesAria')}
                  className="form-input ai-template-select"
                  value={selectedTemplateId}
                  onChange={(e) => {
                    const tpl = ENDPOINT_TEMPLATES.find((item) => item.id === e.target.value);
                    if (tpl) {
                      handleApplyTemplate(tpl);
                    } else {
                      setSelectedTemplateId('');
                    }
                  }}
                >
                  <option value="">{t('ai.templatePlaceholder')}</option>
                  {ENDPOINT_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.label}
                    </option>
                  ))}
                </select>
                {(() => {
                  const selectedTpl = ENDPOINT_TEMPLATES.find(
                    (item) => item.id === selectedTemplateId
                  );
                  return selectedTpl?.hint ? (
                    <p className="ai-template-hint">{selectedTpl.hint}</p>
                  ) : null;
                })()}
              </div>

              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('ai.nameLabel')}</label>
                <input
                  type="text"
                  className="form-input"
                  style={{ width: '100%', marginTop: '2px' }}
                  placeholder={t('ai.namePlaceholder')}
                  value={editingEndpoint.name}
                  onChange={(e) => setEditingEndpoint({ ...editingEndpoint, name: e.target.value })}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('ai.baseUrlOpenAiLabel')}</label>
                <input
                  type="text"
                  className="form-input"
                  style={{ width: '100%', marginTop: '2px' }}
                  placeholder="https://api.openai.com/v1"
                  value={editingEndpoint.baseUrl}
                  onChange={(e) => {
                    const nextBaseUrl = e.target.value;
                    setEditingEndpoint({ ...editingEndpoint, baseUrl: nextBaseUrl });
                    setSelectedTemplateId((prev) => resolveTemplateIdForBaseUrl(nextBaseUrl, prev));
                  }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('ai.apiKeyOptionalLabel')}</label>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '2px' }}>
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    className="form-input"
                    placeholder={t('ai.apiKeyOptionalPlaceholder')}
                    value={editingEndpoint.apiKey}
                    onChange={(e) => setEditingEndpoint({ ...editingEndpoint, apiKey: e.target.value })}
                    style={{ flex: 1, minWidth: 0 }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '9px 10px', fontSize: '0.85rem', whiteSpace: 'nowrap' }}
                    onClick={() => setShowApiKey((prev) => !prev)}
                    title={showApiKey ? t('ai.hideApiKey') : t('ai.showApiKey')}
                    aria-label={showApiKey ? t('ai.hideApiKey') : t('ai.showApiKey')}
                  >
                    {showApiKey ? '🙈' : '👁️'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '9px 12px', fontSize: '0.82rem', whiteSpace: 'nowrap' }}
                    onClick={handlePasteApiKey}
                    title={t('ai.pasteApiKeyTitle')}
                  >
                    {t('common.paste')}
                  </button>
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('ai.defaultModelLabel')}</label>
                  {(editingEndpoint.models?.length ?? 0) > 0 && (
                    <span style={{ fontSize: '0.74rem', color: 'var(--success)' }}>
                      {t('ai.modelsCount', { count: editingEndpoint.models?.length ?? 0 })}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '2px' }}>
                  <input
                    type="text"
                    className="form-input"
                    style={{ flex: 1 }}
                    placeholder={t('ai.defaultModelPlaceholder')}
                    value={editingEndpoint.defaultModel}
                    onChange={(e) => setEditingEndpoint({ ...editingEndpoint, defaultModel: e.target.value })}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '9px 12px', fontSize: '0.82rem', whiteSpace: 'nowrap' }}
                    onClick={handleFetchModels}
                    disabled={isLoadingModels}
                  >
                    {isLoadingModels ? t('ai.loading') : t('ai.loadModels')}
                  </button>
                </div>

                {(editingEndpoint.models?.length ?? 0) > 0 && (
                  <select
                    aria-label={t('ai.selectDefaultModelAria')}
                    className="form-input"
                    style={{ width: '100%', fontSize: '0.82rem', padding: '6px 8px', marginTop: '6px' }}
                    value={editingEndpoint.defaultModel}
                    onChange={(e) => setEditingEndpoint({ ...editingEndpoint, defaultModel: e.target.value })}
                  >
                    <option value="" disabled>
                      {t('ai.chooseLoadedModel')}
                    </option>
                    {editingEndpoint.models?.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleSaveEndpoint}
                  style={{ flex: 1 }}
                >
                  {t('ai.saveAndActivate')}
                </button>
                <button
                  type="button"
                  className="chip"
                  onClick={handleTestAi}
                  disabled={isTestingAi}
                  style={{ padding: '0 14px' }}
                >
                  {isTestingAi ? t('ai.testing') : t('ai.testShort')}
                </button>
              </div>

              {aiTestResult && (
                <div
                  style={{
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.82rem',
                    backgroundColor: aiTestResult.startsWith('✅')
                      ? 'rgba(16, 185, 129, 0.1)'
                      : aiTestResult.startsWith('⚠️')
                      ? 'rgba(245, 158, 11, 0.1)'
                      : 'rgba(239, 68, 68, 0.1)',
                    color: aiTestResult.startsWith('✅')
                      ? 'var(--success)'
                      : aiTestResult.startsWith('⚠️')
                      ? '#f59e0b'
                      : 'var(--danger)',
                    border: `1px solid ${
                      aiTestResult.startsWith('✅')
                        ? 'var(--success)'
                        : aiTestResult.startsWith('⚠️')
                        ? '#f59e0b'
                        : 'var(--danger)'
                    }`,
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {aiTestResult}
                </div>
              )}
            </div>
          </section>
        )}

        {/* PESTAÑA 2: CORRECCIÓN */}
        {activeTab === 'grading' && (
          <GradingSettingsTab
            aiConfig={aiConfig}
            onChangePublishMode={handleChangePublishMode}
            onToggleRubricBreakdownInFeedback={handleToggleRubricBreakdownInFeedback}
            onChangeDoubleCheckMode={handleChangeDoubleCheckMode}
          />
        )}

        {/* PESTAÑA 2: PERFILES DE MOODLE */}
        {activeTab === 'moodle' && (
          <>
            <section className="form-group">
              <label>{t('moodle.connections')}</label>
              {profiles.length === 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', margin: 0 }}>
                    {language === 'en'
                      ? 'No Moodle profiles yet. Add yours below or try the official Moodle Demo in 1 tap.'
                      : language === 'ca'
                        ? 'Encara no hi ha perfils configurats. Afig el teu avall o prova el Moodle Demo oficial en 1 toc.'
                        : 'No hay perfiles configurados. Añade el tuyo abajo o prueba el Moodle Demo oficial en 1 toque.'}
                  </p>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={isTesting}
                    onClick={handleConnectDemoMoodle}
                    style={{ padding: '10px 12px', fontSize: '0.86rem', fontWeight: 600 }}
                  >
                    {isTesting
                      ? language === 'en'
                        ? 'Connecting to Moodle Demo...'
                        : 'Conectando con Moodle Demo...'
                      : language === 'en'
                        ? '🧪 Try Moodle Demo (Mount Orange School)'
                        : language === 'ca'
                          ? '🧪 Provar amb Moodle Demo (Mount Orange School)'
                          : '🧪 Probar con Moodle Demo (Mount Orange School)'}
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {profiles.map((p) => {
                    const isActive = p.id === activeProfileId;
                    const enabledCount = p.enabledCourses?.length ?? 0;
                    const isManaging = managingCoursesProfileId === p.id;
                    return (
                      <div
                        key={p.id}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                          padding: '10px 12px',
                          background: isActive ? 'rgba(59, 130, 246, 0.1)' : 'var(--bg-primary)',
                          borderRadius: 'var(--radius-sm)',
                          border: `1px solid ${isActive ? 'var(--accent-primary)' : 'var(--border-color)'}`,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                              {p.name} {isActive && t('moodle.active')}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                              {p.baseUrl} • {enabledCount > 0 ? t('moodle.activeCoursesCount', { count: enabledCount }) : t('moodle.allCourses')}
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            {!isActive && (
                              <button
                                type="button"
                                className="chip"
                                onClick={() => handleSelectProfile(p.id)}
                              >
                                {t('moodle.activate')}
                              </button>
                            )}
                            <button
                              type="button"
                              className="chip"
                              onClick={() => handleOpenCourseManager(p)}
                              title={t('moodle.coursesTitle')}
                            >
                              {t('moodle.coursesBtn')}{enabledCount > 0 ? ` (${enabledCount})` : ''}
                            </button>
                            <button
                              type="button"
                              className="chip"
                              onClick={() => handleTestConnection(p)}
                              disabled={isTesting}
                              title={t('moodle.testTitle')}
                            >
                              {t('moodle.test')}
                            </button>
                            <button
                              type="button"
                              className="chip"
                              style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
                              onClick={() => handleDeleteProfile(p.id)}
                              title={t('moodle.deleteTitle')}
                            >
                              🗑️
                            </button>
                          </div>
                        </div>

                        {isManaging && (
                          <div className="moodle-courses-panel">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <strong style={{ fontSize: '0.8rem' }}>
                                {t('moodle.markCourses')}
                              </strong>
                              <div style={{ display: 'flex', gap: '6px' }}>
                                <button
                                  type="button"
                                  className="ai-template-chip"
                                  onClick={() =>
                                    setSelectedCourseIds(new Set(availableCourses.map((c) => c.id)))
                                  }
                                >
                                  {t('moodle.selectAll')}
                                </button>
                                <button
                                  type="button"
                                  className="ai-template-chip"
                                  onClick={() => setSelectedCourseIds(new Set())}
                                >
                                  {t('moodle.selectNone')}
                                </button>
                              </div>
                            </div>

                            {isLoadingCourses ? (
                              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                {t('moodle.loadingCourses')}
                              </div>
                            ) : availableCourses.length === 0 ? (
                              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                                {t('moodle.noCoursesFound')}
                              </div>
                            ) : (
                              <div className="moodle-courses-list">
                                {availableCourses.map((c) => (
                                  <label key={c.id} className="moodle-course-item">
                                    <input
                                      type="checkbox"
                                      checked={selectedCourseIds.has(c.id)}
                                      onChange={() => handleToggleCourseId(c.id)}
                                    />
                                    <span>{c.fullname || c.shortname}</span>
                                  </label>
                                ))}
                              </div>
                            )}

                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button
                                type="button"
                                className="btn-primary"
                                style={{ flex: 1, padding: '6px 10px', fontSize: '0.8rem' }}
                                onClick={() => handleSaveEnabledCourses(p)}
                              >
                                {t('moodle.saveCourses', { count: selectedCourseIds.size })}
                              </button>
                              <button
                                type="button"
                                className="btn-secondary"
                                style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                                onClick={() => setManagingCoursesProfileId(null)}
                              >
                                {t('common.close')}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {testResult && (
                <div
                  style={{
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-primary)',
                    fontSize: '0.85rem',
                    marginTop: '6px',
                  }}
                >
                  {testResult}
                </div>
              )}
            </section>

            {/* Añadir Nuevo Perfil */}
            <form onSubmit={handleAddProfile} className="form-group" style={{ borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
              <label>{t('moodle.addNew')}</label>

              <div style={{ display: 'flex', gap: '6px', marginBottom: '4px' }}>
                <button
                  type="button"
                  className={`chip ${authMethod === 'credentials' ? 'active' : ''}`}
                  onClick={() => setAuthMethod('credentials')}
                >
                  {t('moodle.methodCreds')}
                </button>
                <button
                  type="button"
                  className={`chip ${authMethod === 'token' ? 'active' : ''}`}
                  onClick={() => setAuthMethod('token')}
                >
                  {t('moodle.methodToken')}
                </button>
              </div>

              <input
                type="text"
                className="form-input"
                placeholder={t('moodle.namePlaceholder')}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <input
                type="url"
                className="form-input"
                placeholder={t('moodle.urlPlaceholder')}
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />

              {authMethod === 'credentials' ? (
                <>
                  <input
                    type="text"
                    className="form-input"
                    placeholder={t('moodle.userPlaceholder')}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                  <input
                    type="password"
                    className="form-input"
                    placeholder={t('moodle.passPlaceholder')}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <small style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                    {t('moodle.credsHelp')}
                  </small>
                </>
              ) : (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input
                    type="password"
                    className="form-input"
                    placeholder={t('moodle.tokenPlaceholder')}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '8px 12px', fontSize: '0.85rem', whiteSpace: 'nowrap' }}
                    onClick={handlePasteMoodleToken}
                    title={t('moodle.pasteTokenTitle')}
                  >
                    {t('common.paste')}
                  </button>
                </div>
              )}

              <button
                type="submit"
                className="btn-primary"
                style={{ marginTop: '4px' }}
                disabled={isTesting}
              >
                {isTesting ? t('moodle.connecting') : t('moodle.connectSave')}
              </button>
            </form>
          </>
        )}

        {/* PESTAÑA 4: ACTUALIZACIONES */}
        {activeTab === 'updates' && (
          <section className="form-group" style={{ gap: '14px' }}>
            <div>
              <label>{t('updates.title')}</label>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '4px 0 12px 0' }}>
                {IS_PLAY_STORE
                  ? t('updates.playStoreManaged')
                  : <>{t('updates.introBefore')} <strong>files.evagrade.com</strong> {t('updates.introAfter')}</>}
              </p>
            </div>

            <div className={`update-card ${updateResult?.hasUpdate ? 'has-update' : ''}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{t('updates.installed')}</span>
                  <div style={{ fontSize: '1.1rem', fontWeight: 'bold' }}>
                    v{CURRENT_APP_VERSION}
                  </div>
                </div>
                {!IS_PLAY_STORE && (
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ padding: '8px 16px', fontSize: '0.85rem' }}
                    onClick={handleCheckUpdates}
                    disabled={isCheckingUpdate || isInstalling}
                  >
                    {isCheckingUpdate ? t('updates.checking') : t('updates.check')}
                  </button>
                )}
              </div>

              {IS_PLAY_STORE && <PlayStoreUpdateControls />}

              {/* Si hay una actualización disponible */}
              {updateResult?.hasUpdate && updateResult.manifest && (
                <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '12px', marginTop: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <span style={{ fontSize: '1.1rem' }}>🎉</span>
                    <strong style={{ color: 'var(--accent-primary)', fontSize: '0.95rem' }}>
                      {t('updates.newVersion', { version: updateResult.latestVersion })}
                    </strong>
                    {updateResult.manifest.releaseDate && (
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        ({updateResult.manifest.releaseDate})
                      </span>
                    )}
                  </div>

                  {updateResult.manifest.notes && (
                    <div
                      style={{
                        background: 'var(--bg-secondary)',
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: '0.82rem',
                        whiteSpace: 'pre-wrap',
                        color: 'var(--text-secondary)',
                        marginBottom: '12px',
                        border: '1px solid var(--border-color)',
                      }}
                    >
                      {updateResult.manifest.notes}
                    </div>
                  )}

                  {canInstall === false && (
                    <div
                      style={{
                        background: 'rgba(245, 158, 11, 0.1)',
                        border: '1px solid var(--warning, #f59e0b)',
                        borderRadius: 'var(--radius-sm)',
                        padding: '10px',
                        fontSize: '0.82rem',
                        marginBottom: '12px',
                      }}
                    >
                      <div style={{ marginBottom: '6px' }}>
                        {t('updates.permission')}
                      </div>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ fontSize: '0.8rem', padding: '6px 12px' }}
                        onClick={handleOpenInstallSettings}
                      >
                        {t('updates.grantPermission')}
                      </button>
                    </div>
                  )}

                  {downloadProgress && (
                    <div style={{ marginBottom: '12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                        <span>{downloadProgress.status}</span>
                        <span>{downloadProgress.percent}%</span>
                      </div>
                      <div className="progress-bar-container">
                        <div
                          className="progress-bar-fill"
                          style={{ width: `${downloadProgress.percent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    className="btn-primary"
                    style={{ width: '100%', padding: '10px', fontSize: '0.95rem' }}
                    onClick={handleInstallUpdate}
                    disabled={isInstalling}
                  >
                    {isInstalling ? t('updates.installing') : t('updates.install')}
                  </button>
                </div>
              )}

              {/* Si no hay actualizaciones y ya se ha comprobado */}
              {updateResult && !updateResult.hasUpdate && !updateResult.error && (
                <div
                  style={{
                    borderTop: '1px solid var(--border-color)',
                    paddingTop: '10px',
                    fontSize: '0.85rem',
                    color: 'var(--success)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <span>✅</span>
                  <span>{t('updates.upToDate')}</span>
                </div>
              )}

              {/* Si hubo un error al comprobar */}
              {updateResult?.error && (
                <div
                  style={{
                    borderTop: '1px solid var(--border-color)',
                    paddingTop: '10px',
                    fontSize: '0.82rem',
                    color: 'var(--danger)',
                  }}
                >
                  ⚠️ {updateResult.error}
                </div>
              )}
            </div>

            {updateFeedback && (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.85rem',
                  backgroundColor: updateFeedback.ok ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                  color: updateFeedback.ok ? 'var(--success)' : 'var(--danger)',
                  border: `1px solid ${updateFeedback.ok ? 'var(--success)' : 'var(--danger)'}`,
                }}
              >
                {updateFeedback.msg}
              </div>
            )}

            <AboutSection
              diagnosticContext={{
                aiModel: aiConfig.model,
                aiBaseUrl: aiConfig.baseUrl,
              }}
            />
          </section>
        )}

        </div>
        </div>
      </div>
    </div>
  );
};
