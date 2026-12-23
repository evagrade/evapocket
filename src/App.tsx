import { useState, useEffect, useCallback, useRef, useMemo, useSyncExternalStore } from 'react';
import type { MoodleProfile } from './types/moodle';
import type { AiConfig } from './types/ai';
import type {
  BulkReminderRecipient,
  ConversationMeta,
  ConversationRecord,
  PendingBulkReminder,
  PendingContentPublish,
  RubricAttachment,
  TaskListAttachment,
} from './types/conversation';
import type { PendingCourseBlueprint } from './types/courseBlueprint';
import { publishMoodleContentDraft } from './services/moodle/authoring/MoodleWebAuthoring';
import { buildCourseBlueprintInMoodle } from './services/moodle/authoring/CourseBuilderService';
import { isMoodleWebAuthoringSupported } from './services/moodle/authoring/MoodleWebTransport';
import { ProfileStorage, DEFAULT_AI_CONFIG } from './services/storage/profileStorage';
import { ensureDesktopDevAiEndpoint } from './services/storage/desktopDevBootstrap';
import { verifyPublishedGradesInMoodle } from './services/grading/moodleRubric';
import {
  ConversationStorage,
  deserializeMessages,
  extractLlmTurns,
  generateConversationTitle,
  serializeMessages,
} from './services/storage/conversationStorage';
import { MoodleClient } from './services/moodle/MoodleClient';
import {
  detectDirectTaskQuery,
  runDirectTaskQuery,
} from './services/moodle/DirectQuickQueries';
import { AgentEngine } from './services/ai/AgentEngine';
import { OpenAiClient } from './services/ai/OpenAiClient';
import { Header } from './components/Header';
import { GradeModeBar } from './components/GradeModeBar';
import { GradingQueueBar } from './components/GradingQueueBar';
import { ChatArea, type ChatMessage } from './components/ChatArea';
import { ChatInput, type PrefillRequest } from './components/ChatInput';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { ConversationDrawer } from './components/ConversationDrawer';
import { LanguageSelector } from './components/LanguageSelector';
import { useI18n } from './i18n/useI18n';
import { updateService, type UpdateCheckResult } from './services/updater/UpdateService';
import { playInAppUpdateService } from './services/updater/PlayInAppUpdateService';
import { KeepAwakeService } from './services/device/KeepAwakeService';
import { IS_PLAY_STORE } from './config/buildFlavor';
import {
  GradingDraftStore,
  type PendingGradeApproval,
  type PendingGradeItem,
} from './services/grading/GradingDraftStore';
import { gradingQueue, type GradingQueueJob } from './services/grading/GradingQueueService';
import { RubricStore } from './services/grading/RubricStore';
import { buildWelcomeText } from './utils/greeting';
import {
  buildMessageWithAttachments,
  type ChatFileAttachment,
} from './utils/chatAttachments';
import { formatFriendlyAiError, getMissingAiConfigMessage } from './utils/aiConfigValidation';
import './styles/theme.css';

function makeWelcomeMessage(firstName?: string): ChatMessage {
  return {
    id: 'welcome',
    sender: 'assistant',
    text: buildWelcomeText(firstName),
    timestamp: new Date(),
  };
}

export function App() {
  const { t, language, isLanguageChosen } = useI18n();
  const [activeProfile, setActiveProfile] = useState<MoodleProfile | null>(null);
  const [aiConfig, setAiConfig] = useState<AiConfig>(DEFAULT_AI_CONFIG);
  const [activeAiEndpointName, setActiveAiEndpointName] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [statusText, setStatusText] = useState<string>(() => t('app.statusDisconnected'));
  const [loadingStatusText, setLoadingStatusText] = useState<string>('');
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('ai');
  const [autoManageCourses, setAutoManageCourses] = useState<boolean>(false);
  const [hasUpdate, setHasUpdate] = useState<boolean>(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [showUpdateBanner, setShowUpdateBanner] = useState<boolean>(false);
  const [playUpdateState, setPlayUpdateState] = useState<
    'available' | 'downloading' | 'downloaded' | null
  >(null);
  const [playDownloadPct, setPlayDownloadPct] = useState<number | undefined>(undefined);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [streamingText, setStreamingText] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>(() => [makeWelcomeMessage()]);
  const [conversations, setConversations] = useState<ConversationMeta[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [isWideViewport, setIsWideViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(min-width: 900px)').matches;
  });
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(true);
  const [prefillRequest, setPrefillRequest] = useState<PrefillRequest | null>(null);
  const allGradingJobs = useSyncExternalStore(
    gradingQueue.subscribe,
    gradingQueue.getSnapshot
  );
  const isQueueOfflinePaused = useSyncExternalStore(
    gradingQueue.subscribe,
    gradingQueue.getIsOfflinePaused
  );
  const visibleGradingJobs = useMemo(
    () =>
      activeProfile
        ? allGradingJobs.filter((j) => j.profileId === activeProfile.id)
        : [],
    [allGradingJobs, activeProfile]
  );
  const activeGradingAssignments = useMemo(() => {
    const map = new Map<number, 'queued' | 'running'>();
    for (const job of visibleGradingJobs) {
      if (job.kind !== 'grade') continue;
      if (job.status === 'running') {
        map.set(job.assignmentId, 'running');
      } else if (job.status === 'queued' && !map.has(job.assignmentId)) {
        map.set(job.assignmentId, 'queued');
      }
    }
    return map;
  }, [visibleGradingJobs]);
  const activeRubricAssignments = useMemo(() => {
    const map = new Map<number, 'queued' | 'running'>();
    for (const job of visibleGradingJobs) {
      if (job.kind !== 'rubric') continue;
      if (job.status === 'running') {
        map.set(job.assignmentId, 'running');
      } else if (job.status === 'queued' && !map.has(job.assignmentId)) {
        map.set(job.assignmentId, 'queued');
      }
    }
    return map;
  }, [visibleGradingJobs]);
  const agentEngineRef = useRef<AgentEngine | null>(null);
  const pendingApprovalQueueRef = useRef<PendingGradeApproval[]>([]);
  const pendingBulkReminderQueueRef = useRef<PendingBulkReminder[]>([]);
  const pendingContentPublishQueueRef = useRef<PendingContentPublish[]>([]);
  const pendingCourseBlueprintQueueRef = useRef<PendingCourseBlueprint[]>([]);
  const blueprintAbortRef = useRef<Map<string, AbortController>>(new Map());
  const taskListQueueRef = useRef<TaskListAttachment[]>([]);
  const rubricQueueRef = useRef<RubricAttachment[]>([]);
  const activeConversationMetaRef = useRef<ConversationMeta | null>(null);
  const welcomeNameRef = useRef<string | undefined>(undefined);
  const messagesRef = useRef<ChatMessage[]>(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const createMoodleClient = useCallback((profile: MoodleProfile) => {
    return new MoodleClient(profile, {
      onTokenRefreshed: async (newToken, updatedProfile) => {
        const persisted: MoodleProfile = {
          ...updatedProfile,
          credentials: {
            ...updatedProfile.credentials,
            token: newToken,
          },
        };
        await ProfileStorage.saveProfile(persisted);
        setActiveProfile((prev) => (prev?.id === persisted.id ? persisted : prev));
      },
    });
  }, []);

  const persistConversationSnapshot = useCallback(
    async (nextMessages: ChatMessage[], meta: ConversationMeta | null) => {
      if (!meta) return;
      const serialized = serializeMessages(nextMessages);
      if (serialized.length === 0) return;

      const updatedMeta: ConversationMeta = {
        ...meta,
        updatedAt: Date.now(),
        messageCount: serialized.length,
      };
      activeConversationMetaRef.current = updatedMeta;

      const record: ConversationRecord = {
        ...updatedMeta,
        messages: serialized,
      };

      try {
        await ConversationStorage.saveConversation(record);
        await ConversationStorage.setLastConversationId(updatedMeta.profileId, updatedMeta.id);
        setConversations((prev) => {
          const without = prev.filter((c) => c.id !== updatedMeta.id);
          return [updatedMeta, ...without].sort((a, b) => b.updatedAt - a.updatedAt);
        });
      } catch {
        // ignore storage error
      }
    },
    []
  );

  // Actualiza solo el curso activo en perfil y AgentEngine (sin cambiar de conversación)
  const applyActiveCourse = useCallback((courseId: number | null) => {
    setActiveProfile((prev) => {
      if (!prev) return prev;
      const updated: MoodleProfile = { ...prev, activeCourseId: courseId };
      ProfileStorage.saveProfile(updated).catch(() => {
        // ignore storage error
      });
      agentEngineRef.current?.setCourseScope(updated.enabledCourses || [], courseId);
      return updated;
    });
  }, []);

  const handleApproveGrades = useCallback(
    async (approvalId: string, selectedItems: PendingGradeItem[]) => {
      if (!activeProfile) return;

      setMessages((prev) =>
        prev.map((m) =>
          m.pendingApproval?.id === approvalId
            ? { ...m, pendingApproval: { ...m.pendingApproval, status: 'publishing' } }
            : m
        )
      );

      const client = createMoodleClient(activeProfile);
      let okCount = 0;
      const errors: string[] = [];

      const savedItems: PendingGradeItem[] = [];
      for (const item of selectedItems) {
        try {
          await client.saveGrade({
            assignmentId: item.assignmentId,
            userId: item.userId,
            grade: item.grade,
            feedbackText: item.feedback,
            rubricFillings: item.rubricFillings,
          });
          GradingDraftStore.saveDraft({
            assignmentId: item.assignmentId,
            userId: item.userId,
            studentName: item.studentName,
            grade: item.grade,
            maxGrade: item.maxGrade,
            feedback: item.feedback,
            ...(item.rubricFillings ? { rubricFillings: item.rubricFillings } : {}),
            status: 'published',
          });
          savedItems.push(item);
          okCount++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${item.studentName}: ${msg}`);
          GradingDraftStore.updateDraft(item.assignmentId, item.userId, {
            status: 'error',
            errorMessage: msg,
          });
        }
      }

      let persistenceWarning: string | null = null;
      if (savedItems.length > 0 && savedItems[0]?.assignmentId) {
        const verification = await verifyPublishedGradesInMoodle(
          (aid) => client.getAssignmentGrades(aid),
          savedItems[0].assignmentId,
          savedItems.map((it) => it.userId)
        );
        if (verification.warning) {
          persistenceWarning = verification.warning;
          for (const it of savedItems) {
            if (!verification.persistedUserIds.has(it.userId)) {
              GradingDraftStore.updateDraft(it.assignmentId, it.userId, {
                status: 'draft',
                errorMessage: 'Moodle descartó la nota numérica (rúbrica/guía nativa sin core_grading_get_definitions).',
              });
            }
          }
        }
      }

      const usedModel = selectedItems.find((it) => it.model)?.model || aiConfig.model;
      if (okCount > 0 && !persistenceWarning && usedModel && selectedItems[0]?.assignmentId) {
        RubricStore.recordTaskGrading(selectedItems[0].assignmentId, {
          model: usedModel,
          count: okCount,
        });
        void RubricStore.syncWithMoodle(client, { forceUpload: true }).catch(() => null);
      }

      const nextStatus: PendingGradeApproval['status'] =
        errors.length === 0 && !persistenceWarning ? 'published' : 'partial_error';
      const resultSummary = persistenceWarning
        ? `⚠️ ${persistenceWarning}`
        : errors.length === 0
          ? `Se publicaron ${okCount} calificación(es) en Moodle.`
          : `Publicadas: ${okCount}. Errores (${errors.length}): ${errors.join(' | ')}`;

      setMessages((prev) => {
        const next = prev.map((m) =>
          m.pendingApproval?.id === approvalId
            ? {
                ...m,
                pendingApproval: {
                  ...m.pendingApproval,
                  status: nextStatus,
                  resultSummary,
                },
              }
            : m
        );
        void persistConversationSnapshot(next, activeConversationMetaRef.current);
        return next;
      });
    },
    [activeProfile, aiConfig.model, createMoodleClient, persistConversationSnapshot]
  );

  const handleCancelGrades = useCallback(
    (approvalId: string) => {
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.pendingApproval?.id === approvalId
            ? {
                ...m,
                pendingApproval: {
                  ...m.pendingApproval,
                  status: 'cancelled' as const,
                  resultSummary: 'Las notas siguen guardadas como borrador local.',
                },
              }
            : m
        );
        void persistConversationSnapshot(next, activeConversationMetaRef.current);
        return next;
      });
    },
    [persistConversationSnapshot]
  );

  const handleDiscardGrades = useCallback(
    (approvalId: string, itemsToDiscard: PendingGradeItem[]) => {
      const discardKeys = new Set<string>();
      for (const item of itemsToDiscard) {
        GradingDraftStore.deleteDraft(item.assignmentId, item.userId);
        discardKeys.add(`${item.assignmentId}:${item.userId}`);
      }
      setMessages((prev) => {
        const next = prev.map((m) => {
          if (m.pendingApproval?.id !== approvalId) return m;
          const remaining = m.pendingApproval.items.filter(
            (it) => !discardKeys.has(`${it.assignmentId}:${it.userId}`)
          );
          if (remaining.length === 0) {
            return {
              ...m,
              pendingApproval: {
                ...m.pendingApproval,
                items: [],
                status: 'cancelled' as const,
                resultSummary: '🗑️ Borradores descartados.',
              },
            };
          }
          return {
            ...m,
            pendingApproval: {
              ...m.pendingApproval,
              items: remaining,
            },
          };
        });
        void persistConversationSnapshot(next, activeConversationMetaRef.current);
        return next;
      });
    },
    [persistConversationSnapshot]
  );

  // Envía los recordatorios masivos confirmados por el docente en la tarjeta
  const handleConfirmBulkReminder = useCallback(
    async (
      reminderId: string,
      selectedRecipients: BulkReminderRecipient[],
      messageText: string
    ) => {
      if (!activeProfile) return;

      setMessages((prev) =>
        prev.map((m) =>
          m.pendingBulkReminder?.id === reminderId
            ? {
                ...m,
                pendingBulkReminder: {
                  ...m.pendingBulkReminder,
                  message: messageText,
                  status: 'sending',
                },
              }
            : m
        )
      );

      const client = createMoodleClient(activeProfile);
      let okCount = 0;
      const errors: string[] = [];

      for (const recipient of selectedRecipients) {
        try {
          const firstName = recipient.fullname.trim().split(/\s+/)[0] || recipient.fullname;
          const personalized = messageText.replace(/\{nombre\}/gi, firstName);
          await client.sendInstantMessage(recipient.userId, personalized);
          okCount++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${recipient.fullname}: ${msg}`);
        }
      }

      const nextStatus: PendingBulkReminder['status'] =
        errors.length === 0 ? 'sent' : 'partial_error';
      const resultSummary =
        errors.length === 0
          ? `Se enviaron ${okCount} recordatorio(s) por mensajería privada de Moodle.`
          : `Enviados: ${okCount}. Errores (${errors.length}): ${errors.join(' | ')}`;

      setMessages((prev) => {
        const next = prev.map((m) =>
          m.pendingBulkReminder?.id === reminderId
            ? {
                ...m,
                pendingBulkReminder: {
                  ...m.pendingBulkReminder,
                  message: messageText,
                  status: nextStatus,
                  resultSummary,
                },
              }
            : m
        );
        void persistConversationSnapshot(next, activeConversationMetaRef.current);
        return next;
      });
    },
    [activeProfile, createMoodleClient, persistConversationSnapshot]
  );

  const handleCancelBulkReminder = useCallback(
    (reminderId: string) => {
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.pendingBulkReminder?.id === reminderId
            ? {
                ...m,
                pendingBulkReminder: {
                  ...m.pendingBulkReminder,
                  status: 'cancelled' as const,
                  resultSummary: 'Envío cancelado. No se ha enviado ningún mensaje.',
                },
              }
            : m
        );
        void persistConversationSnapshot(next, activeConversationMetaRef.current);
        return next;
      });
    },
    [persistConversationSnapshot]
  );

  const handlePublishContent = useCallback(
    async (draftId: string, edited: PendingContentPublish) => {
      if (!activeProfile) return;
      const client = createMoodleClient(activeProfile);

      setMessages((prev) =>
        prev.map((m) =>
          m.pendingContentPublish?.id === draftId
            ? {
                ...m,
                pendingContentPublish: {
                  ...edited,
                  status: 'publishing' as const,
                  resultSummary: undefined,
                },
              }
            : m
        )
      );

      try {
        const res = await publishMoodleContentDraft(activeProfile, client, edited);
        const visLabel = edited.visible ? 'visible al alumnado' : 'oculto al alumnado';
        const targetSec = res.sectionNumber ?? edited.section;
        const quizNote =
          typeof res.importedQuestionsCount === 'number'
            ? ` con ${res.importedQuestionsCount} preguntas GIFT`
            : '';
        const summary =
          edited.kind === 'course_settings'
            ? `✅ Ajustes del curso actualizados en Moodle (${visLabel}).`
            : edited.kind === 'grade_category'
            ? res.verified
              ? `✅ Categoría "${edited.title}" creada y verificada en el libro de calificaciones.`
              : `✅ Categoría "${edited.title}" enviada al libro de calificaciones.`
            : edited.kind === 'section'
              ? edited.sectionMode === 'edit'
                ? res.verified
                  ? `✅ Sección ${targetSec} actualizada y verificada (${visLabel}).`
                  : `✅ Sección ${targetSec} enviada a Moodle (${visLabel}).`
                : res.verified
                  ? `✅ Sección ${targetSec} creada y verificada (${visLabel}).`
                  : `✅ Nueva sección ${targetSec} creada en Moodle (${visLabel}).`
              : res.verified
                ? `✅ Creado y verificado en la sección ${targetSec}${quizNote} (${visLabel}).`
                : `✅ Enviado a Moodle en la sección ${targetSec}${quizNote} (${visLabel}).`;

        setMessages((prev) => {
          const next = prev.map((m) =>
            m.pendingContentPublish?.id === draftId
              ? {
                  ...m,
                  pendingContentPublish: {
                    ...edited,
                    status: 'published' as const,
                    createdCmid: res.cmid,
                    createdUrl: res.url,
                    resultSummary: summary,
                  },
                }
              : m
          );
          void persistConversationSnapshot(next, activeConversationMetaRef.current);
          return next;
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        setMessages((prev) => {
          const next = prev.map((m) =>
            m.pendingContentPublish?.id === draftId
              ? {
                  ...m,
                  pendingContentPublish: {
                    ...edited,
                    status: 'error' as const,
                    resultSummary: `❌ ${errMsg}`,
                  },
                }
              : m
          );
          void persistConversationSnapshot(next, activeConversationMetaRef.current);
          return next;
        });
      }
    },
    [activeProfile, createMoodleClient, persistConversationSnapshot]
  );

  const handleCancelContentPublish = useCallback(
    (draftId: string) => {
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.pendingContentPublish?.id === draftId
            ? {
                ...m,
                pendingContentPublish: {
                  ...m.pendingContentPublish,
                  status: 'cancelled' as const,
                  resultSummary: 'Creación cancelada. No se ha modificado el curso.',
                },
              }
            : m
        );
        void persistConversationSnapshot(next, activeConversationMetaRef.current);
        return next;
      });
    },
    [persistConversationSnapshot]
  );

  const handleBuildCourseBlueprint = useCallback(
    async (blueprintId: string, edited: PendingCourseBlueprint) => {
      if (!activeProfile) return;
      const client = createMoodleClient(activeProfile);
      const aiClient = aiConfig.baseUrl && aiConfig.model ? new OpenAiClient(aiConfig) : undefined;
      const controller = new AbortController();
      blueprintAbortRef.current.set(blueprintId, controller);

      setMessages((prev) =>
        prev.map((m) =>
          m.pendingCourseBlueprint?.id === blueprintId
            ? {
                ...m,
                pendingCourseBlueprint: {
                  ...edited,
                  status: 'building' as const,
                  resultSummary: undefined,
                },
              }
            : m
        )
      );

      try {
        const res = await buildCourseBlueprintInMoodle(activeProfile, client, edited, {
          aiClient,
          signal: controller.signal,
          onProgress: (progress) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.pendingCourseBlueprint?.id === blueprintId
                  ? {
                      ...m,
                      pendingCourseBlueprint: {
                        ...m.pendingCourseBlueprint,
                        progress,
                      },
                    }
                  : m
              )
            );
          },
        });

        const parts: string[] = [];
        if (res.createdCount > 0) parts.push(`${res.createdCount} creados`);
        if (res.skippedCount > 0) parts.push(`${res.skippedCount} ya existentes omitidos`);
        if (res.failedCount > 0) parts.push(`${res.failedCount} con error`);
        const summary =
          res.status === 'cancelled'
            ? `⏹️ Detenido por el usuario (${parts.join(' · ') || 'sin cambios'}).`
            : res.status === 'partial_error'
              ? `⚠️ Finalizado con avisos (${parts.join(' · ')}). Puedes pulsar «Reintentar fallidos» sin duplicar lo ya creado.`
              : `✅ Plan completado en Moodle (${parts.join(' · ')}).`;

        setMessages((prev) => {
          const next = prev.map((m) =>
            m.pendingCourseBlueprint?.id === blueprintId
              ? {
                  ...m,
                  pendingCourseBlueprint: {
                    ...edited,
                    status: res.status,
                    progress: undefined,
                    results: res.results,
                    resultSummary: summary,
                  },
                }
              : m
          );
          void persistConversationSnapshot(next, activeConversationMetaRef.current);
          return next;
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        setMessages((prev) => {
          const next = prev.map((m) =>
            m.pendingCourseBlueprint?.id === blueprintId
              ? {
                  ...m,
                  pendingCourseBlueprint: {
                    ...edited,
                    status: 'partial_error' as const,
                    progress: undefined,
                    resultSummary: `❌ ${errMsg}`,
                  },
                }
              : m
          );
          void persistConversationSnapshot(next, activeConversationMetaRef.current);
          return next;
        });
      } finally {
        blueprintAbortRef.current.delete(blueprintId);
      }
    },
    [activeProfile, aiConfig, createMoodleClient, persistConversationSnapshot]
  );

  const handleStopCourseBlueprint = useCallback((blueprintId: string) => {
    blueprintAbortRef.current.get(blueprintId)?.abort();
  }, []);

  const handleCancelCourseBlueprint = useCallback(
    (blueprintId: string) => {
      blueprintAbortRef.current.get(blueprintId)?.abort();
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.pendingCourseBlueprint?.id === blueprintId
            ? {
                ...m,
                pendingCourseBlueprint: {
                  ...m.pendingCourseBlueprint,
                  status: 'cancelled' as const,
                  resultSummary: 'Plan cancelado. No se ha modificado el curso.',
                },
              }
            : m
        );
        void persistConversationSnapshot(next, activeConversationMetaRef.current);
        return next;
      });
    },
    [persistConversationSnapshot]
  );

  const handleApproveRubric = useCallback(
    async (rubric: RubricAttachment) => {
      const existing = RubricStore.getRubric(rubric.assignmentId);
      const schema = existing?.schema ?? { criteria: rubric.criteria };
      RubricStore.saveRubric({
        taskId: rubric.assignmentId,
        taskTitle: rubric.taskTitle,
        schema,
        status: 'approved',
      });

      let synced = Boolean(rubric.syncedToMoodle);
      if (activeProfile) {
        try {
          const client = createMoodleClient(activeProfile);
          const syncRes = await RubricStore.syncWithMoodle(client, { forceUpload: true });
          synced = Boolean(syncRes.uploaded || syncRes.synced || synced);
        } catch {
          // guardado localmente aunque falle la sincronización con el calendario
        }
      }

      setMessages((prev) => {
        const next = prev.map((m) =>
          m.rubric && m.rubric.assignmentId === rubric.assignmentId
            ? {
                ...m,
                rubric: {
                  ...m.rubric,
                  status: 'approved' as const,
                  syncedToMoodle: synced,
                },
              }
            : m
        );
        void persistConversationSnapshot(next, activeConversationMetaRef.current);
        return next;
      });
    },
    [activeProfile, createMoodleClient, persistConversationSnapshot]
  );

  const [prevLang, setPrevLang] = useState(language);
  if (prevLang !== language) {
    setPrevLang(language);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === 'welcome' ? { ...m, text: buildWelcomeText(welcomeNameRef.current) } : m
      )
    );
    if (!isConnected && !activeProfile) {
      setStatusText(t('app.statusDisconnected'));
    }
  }

  // Personaliza (o restablece) el saludo inicial según la cuenta conectada
  const setWelcomeName = useCallback((firstName?: string) => {
    welcomeNameRef.current = firstName;
    setMessages((prev) =>
      prev.map((m) => (m.id === 'welcome' ? { ...m, text: buildWelcomeText(firstName) } : m))
    );
  }, []);

  const checkConnection = useCallback(async (profile: MoodleProfile) => {
    const client = createMoodleClient(profile);
    const res = await client.testConnection();
    setWelcomeName(res.ok ? res.firstName : undefined);
    if (res.ok) {
      setIsConnected(true);
      setStatusText(`Conectado a ${res.siteName || profile.name} (${res.username})`);
    } else {
      setIsConnected(false);
      setStatusText(`Error de conexión: ${res.error}`);
    }
  }, [createMoodleClient, setWelcomeName]);

  const refreshProfileAndAi = useCallback(async () => {
    await ensureDesktopDevAiEndpoint();
    const profile = await ProfileStorage.getActiveProfile();
    const loadedAiConfig = await ProfileStorage.getAiConfig();
    const [aiEndpoints, activeAiEndpointId] = await Promise.all([
      ProfileStorage.getAiEndpoints(),
      ProfileStorage.getActiveAiEndpointId(),
    ]);
    const matchedEndpoint =
      aiEndpoints.find((ep) => ep.id === activeAiEndpointId) ??
      aiEndpoints.find((ep) => ep.baseUrl === loadedAiConfig.baseUrl) ??
      null;

    GradingDraftStore.setActiveProfile(profile?.id ?? null);
    RubricStore.setActiveProfile(profile?.id ?? null);

    setActiveProfile(profile);
    setAiConfig(loadedAiConfig);
    setActiveAiEndpointName(matchedEndpoint?.name ?? null);

    let restoredMessages: ChatMessage[] | null = null;
    let restoredCourseId: number | null = profile?.activeCourseId ?? null;

    if (profile) {
      const convList = await ConversationStorage.listConversations(profile.id);
      setConversations(convList);

      // Al arrancar la app empezamos siempre en una conversación nueva y limpia
      // (el historial previo queda accesible en el panel de conversaciones).
      // Si se actualiza la configuración desde Ajustes a mitad de sesión para el
      // mismo perfil, preservamos la conversación que ya estaba abierta.
      const currentMeta = activeConversationMetaRef.current;
      const keepCurrentConversation = Boolean(
        currentMeta && currentMeta.profileId === profile.id
      );

      if (keepCurrentConversation && currentMeta) {
        const fullRecord = await ConversationStorage.getConversation(currentMeta.id);
        if (fullRecord && fullRecord.messages.length > 0) {
          restoredMessages = deserializeMessages(fullRecord.messages);
          activeConversationMetaRef.current = fullRecord;
          setActiveConversationId(fullRecord.id);
          setMessages(restoredMessages);
          const convCourseId = fullRecord.courseId ?? null;
          const isCourseAllowed =
            convCourseId === null ||
            (profile.enabledCourses || []).some((c) => c.id === convCourseId);
          if (isCourseAllowed) {
            restoredCourseId = convCourseId;
            if (restoredCourseId !== (profile.activeCourseId ?? null)) {
              const syncedProfile: MoodleProfile = { ...profile, activeCourseId: restoredCourseId };
              setActiveProfile(syncedProfile);
              ProfileStorage.saveProfile(syncedProfile).catch(() => {
                // ignore storage error
              });
            }
          }
        }
      }

      if (!restoredMessages) {
        activeConversationMetaRef.current = null;
        setActiveConversationId(null);
        setMessages([makeWelcomeMessage(welcomeNameRef.current)]);
      }
    } else {
      setConversations([]);
      activeConversationMetaRef.current = null;
      setActiveConversationId(null);
      setMessages([makeWelcomeMessage(undefined)]);
    }

    const hasMoodleAuth = Boolean(
      profile?.credentials.token ||
        (profile?.credentials.username && profile?.credentials.password)
    );
    if (profile && hasMoodleAuth) {
      await checkConnection(profile);
    } else {
      setWelcomeName(undefined);
      setIsConnected(false);
      setStatusText('Perfil sin token configurado');
    }

    if (profile) {
      agentEngineRef.current = new AgentEngine({
        aiConfig: loadedAiConfig,
        moodleClient: createMoodleClient(profile),
        moodleProfile: profile,
        enabledCourses: profile.enabledCourses || [],
        activeCourseId: restoredCourseId,
        initialHistory: restoredMessages ? extractLlmTurns(restoredMessages) : [],
        onStatusUpdate: (st) => setLoadingStatusText(st),
        onStreamDelta: (delta) => setStreamingText(delta),
        onPendingApproval: (approval) => {
          pendingApprovalQueueRef.current.push(approval);
        },
        onPendingBulkReminder: (reminder) => {
          pendingBulkReminderQueueRef.current.push(reminder);
        },
        onPendingContentPublish: (draft) => {
          pendingContentPublishQueueRef.current.push(draft);
        },
        onPendingCourseBlueprint: (blueprint) => {
          pendingCourseBlueprintQueueRef.current.push(blueprint);
        },
        onTaskList: (taskList) => {
          taskListQueueRef.current.push(taskList);
        },
        onRubric: (rubric) => {
          rubricQueueRef.current.push(rubric);
        },
      });
    } else {
      agentEngineRef.current = null;
    }
  }, [checkConnection, createMoodleClient, setWelcomeName]);

  const handleNewConversation = useCallback(() => {
    if (isLoading) return;
    activeConversationMetaRef.current = null;
    setActiveConversationId(null);
    setMessages([makeWelcomeMessage(welcomeNameRef.current)]);
    agentEngineRef.current?.resetHistory();
  }, [isLoading]);

  const handleSelectConversation = useCallback(
    async (id: string) => {
      if (isLoading) return;
      const record = await ConversationStorage.getConversation(id);
      if (!record) return;

      const restored =
        record.messages.length > 0
          ? deserializeMessages(record.messages)
          : [makeWelcomeMessage(welcomeNameRef.current)];

      activeConversationMetaRef.current = record;
      setActiveConversationId(record.id);
      setMessages(restored);
      await ConversationStorage.setLastConversationId(record.profileId, record.id);

      // Restaurar el curso asociado a la conversación si pertenece al perfil actual
      if (activeProfile && record.courseId !== activeProfile.activeCourseId) {
        const isAllowed =
          record.courseId === null ||
          (activeProfile.enabledCourses || []).some((c) => c.id === record.courseId);
        if (isAllowed) {
          applyActiveCourse(record.courseId);
        }
      }

      agentEngineRef.current?.loadHistory(extractLlmTurns(restored));
    },
    [activeProfile, applyActiveCourse, isLoading]
  );

  // Al cambiar el curso desde el desplegable: activa el curso y carga su última conversación (o chat nuevo si no hay)
  const handleChangeActiveCourse = useCallback(
    async (courseId: number | null) => {
      if (isLoading) return;
      applyActiveCourse(courseId);

      const latestForCourse = conversations.find((c) => (c.courseId ?? null) === courseId);
      if (latestForCourse) {
        const record = await ConversationStorage.getConversation(latestForCourse.id);
        if (record) {
          const restored =
            record.messages.length > 0
              ? deserializeMessages(record.messages)
              : [makeWelcomeMessage(welcomeNameRef.current)];
          activeConversationMetaRef.current = record;
          setActiveConversationId(record.id);
          setMessages(restored);
          await ConversationStorage.setLastConversationId(record.profileId, record.id);
          agentEngineRef.current?.loadHistory(extractLlmTurns(restored));
          return;
        }
      }

      activeConversationMetaRef.current = null;
      setActiveConversationId(null);
      setMessages([makeWelcomeMessage(welcomeNameRef.current)]);
      agentEngineRef.current?.resetHistory();
    },
    [applyActiveCourse, conversations, isLoading]
  );

  const handleRenameConversation = useCallback(async (id: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    await ConversationStorage.renameConversation(id, trimmed);
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, title: trimmed } : c))
    );
    if (activeConversationMetaRef.current?.id === id) {
      activeConversationMetaRef.current = {
        ...activeConversationMetaRef.current,
        title: trimmed,
      };
    }
  }, []);

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      await ConversationStorage.deleteConversation(id);
      const remaining = conversations.filter((c) => c.id !== id);
      setConversations(remaining);

      if (activeConversationId === id) {
        const nextConv = remaining[0];
        if (nextConv) {
          await handleSelectConversation(nextConv.id);
        } else {
          activeConversationMetaRef.current = null;
          setActiveConversationId(null);
          setMessages([makeWelcomeMessage(welcomeNameRef.current)]);
          agentEngineRef.current?.resetHistory();
          if (activeProfile) {
            await ConversationStorage.setLastConversationId(activeProfile.id, null);
          }
        }
      }
    },
    [activeConversationId, activeProfile, conversations, handleSelectConversation]
  );

  useEffect(() => {
    void Promise.resolve().then(() => refreshProfileAndAi());
  }, [refreshProfileAndAi]);

  // Confirmar arranque correcto para actualizaciones OTA y comprobar nuevas versiones
  useEffect(() => {
    if (!IS_PLAY_STORE) {
      void updateService.notifyOtaAppReady();
    }
    const timer = setTimeout(async () => {
      try {
        if (IS_PLAY_STORE) {
          const playStatus = await playInAppUpdateService.checkForPlayUpdate();
          if (playStatus.hasUpdate) {
            setHasUpdate(true);
            setPlayUpdateState(playStatus.isDownloaded ? 'downloaded' : 'available');
          }
          return;
        }
        const res = await updateService.checkForUpdates();
        if (res.hasUpdate) {
          setHasUpdate(true);
          setUpdateInfo(res);
          setShowUpdateBanner(true);
        }
      } catch {
        // Silencioso en caso de no conexión o error de red
      }
    }, 1500);

    return () => {
      clearTimeout(timer);
      if (IS_PLAY_STORE) {
        void playInAppUpdateService.cleanupListener();
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => setIsWideViewport(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape' && isSettingsOpen) {
        setIsSettingsOpen(false);
        setAutoManageCourses(false);
        return;
      }
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        if (isWideViewport) {
          setIsSidebarCollapsed((prev) => !prev);
        } else {
          setIsDrawerOpen((prev) => !prev);
        }
      } else if (key === 'n' && !e.shiftKey) {
        e.preventDefault();
        handleNewConversation();
      } else if (key === ',') {
        e.preventDefault();
        setSettingsTab('ai');
        setIsSettingsOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isWideViewport, isSettingsOpen, handleNewConversation]);

  const handleSendMessage = async (text: string, attachments?: ChatFileAttachment[]) => {
    if (!activeProfile) {
      setSettingsTab('moodle');
      setAutoManageCourses(false);
      setIsSettingsOpen(true);
      return;
    }
    if (!activeProfile.enabledCourses || activeProfile.enabledCourses.length === 0) {
      setSettingsTab('moodle');
      setAutoManageCourses(true);
      setIsSettingsOpen(true);
      return;
    }

    const hasAttachments = Boolean(attachments && attachments.length > 0);
    const { displayText, llmPrompt } = buildMessageWithAttachments(text, attachments || []);

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}`,
      sender: 'user',
      text: displayText,
      timestamp: new Date(),
    };

    // Creación perezosa (lazy) de la conversación al enviar el primer mensaje real
    let convMeta = activeConversationMetaRef.current;
    if (!convMeta && activeProfile) {
      const courseId = activeProfile.activeCourseId ?? null;
      const courseName = courseId
        ? (activeProfile.enabledCourses || []).find((c) => c.id === courseId)?.name
        : undefined;
      const now = Date.now();
      convMeta = {
        id: `conv-${now}-${Math.random().toString(36).slice(2, 7)}`,
        profileId: activeProfile.id,
        courseId,
        courseName,
        title: generateConversationTitle(displayText),
        createdAt: now,
        updatedAt: now,
        messageCount: 1,
      };
      activeConversationMetaRef.current = convMeta;
      setActiveConversationId(convMeta.id);
    }

    const withUserMsg = [...messagesRef.current.filter((m) => m.id !== 'welcome'), userMsg];
    setMessages(withUserMsg);
    void persistConversationSnapshot(withUserMsg, convMeta);

    setIsLoading(true);
    setStreamingText('');
    setLoadingStatusText('Procesando instrucción...');
    await KeepAwakeService.keepAwake();

    const appendAssistantMessage = (msg: ChatMessage) => {
      setMessages((prev) => {
        const next = [...prev, msg];
        void persistConversationSnapshot(next, convMeta);
        return next;
      });
    };

    try {
      const hasActiveAuth = Boolean(
        activeProfile?.credentials.token ||
          (activeProfile?.credentials.username && activeProfile?.credentials.password)
      );
      if (!activeProfile || !hasActiveAuth) {
        appendAssistantMessage({
          id: `sys-${Date.now()}`,
          sender: 'assistant',
          text: '⚠️ No tienes ningún perfil de Moodle con token configurado. Toca el icono ⚙️ en la esquina superior para añadir tu conexión a Moodle.',
          timestamp: new Date(),
        });
        setIsLoading(false);
        return;
      }

      const client = createMoodleClient(activeProfile);
      const lower = text.toLowerCase().trim();

      // Acciones de atajo rápido local (sin requerir LLM)
      if (lower.includes('verificar conexión') || lower.includes('probar conexion')) {
        setLoadingStatusText('Comprobando servidor de Moodle...');
        const conn = await client.testConnection();
        appendAssistantMessage({
          id: `reply-${Date.now()}`,
          sender: 'assistant',
          text: conn.ok
            ? `✅ Conexión establecida con éxito.\n• Sitio: ${conn.siteName}\n• Usuario: ${conn.username}`
            : `❌ No se pudo conectar: ${conn.error}`,
          timestamp: new Date(),
        });
        setIsLoading(false);
        return;
      }

      const directTaskQuery = hasAttachments
        ? null
        : detectDirectTaskQuery(text, Boolean(activeProfile.activeCourseId));
      if (directTaskQuery) {
        const needsAi =
          directTaskQuery.type === 'grade_task_direct' ||
          directTaskQuery.type === 'generate_rubric_direct' ||
          directTaskQuery.type === 'calibrate_model_direct';
        if (needsAi) {
          const missingAiMessage = getMissingAiConfigMessage(aiConfig);
          if (missingAiMessage) {
            appendAssistantMessage({
              id: `sys-${Date.now()}`,
              sender: 'assistant',
              text: missingAiMessage,
              timestamp: new Date(),
            });
            setIsLoading(false);
            return;
          }
        }
        if (directTaskQuery.type === 'grade_task_direct') {
          const targetCourseId =
            directTaskQuery.courseId || activeProfile.activeCourseId || 0;
          const taskTitle =
            directTaskQuery.taskName || `Tarea ${directTaskQuery.assignmentId}`;
          const displayLabel = directTaskQuery.studentName
            ? `${taskTitle} (${directTaskQuery.studentName})`
            : taskTitle;

          if (!targetCourseId) {
            appendAssistantMessage({
              id: `sys-${Date.now()}`,
              sender: 'assistant',
              text: '⚠️ No se pudo determinar el curso de esta tarea.',
              timestamp: new Date(),
            });
            setIsLoading(false);
            return;
          }

          const aiClientForJob = new OpenAiClient(aiConfig);
          const publishModeForJob = aiConfig.gradePublishMode ?? 'confirm';
          const includeBreakdownForJob = aiConfig.includeRubricBreakdownInFeedback ?? true;
          const doubleCheckForJob = aiConfig.doubleCheckGradingMode ?? 'off';
          const enabledCoursesSnapshot = activeProfile.enabledCourses || [];
          const activeCourseSnapshot = activeProfile.activeCourseId ?? null;

          const enqueueRes = gradingQueue.enqueue(
            {
              kind: 'grade',
              profileId: activeProfile.id,
              courseId: targetCourseId,
              assignmentId: directTaskQuery.assignmentId,
              taskName: taskTitle,
              userId: directTaskQuery.userId,
              studentName: directTaskQuery.studentName,
            },
            async ({ onProgress, onStudentProgress, signal }) => {
              const res = await runDirectTaskQuery({
                query: directTaskQuery,
                client,
                aiClient: aiClientForJob,
                gradePublishMode: publishModeForJob,
                includeRubricBreakdownInFeedback: includeBreakdownForJob,
                doubleCheckGradingMode: doubleCheckForJob,
                activeCourseId: activeCourseSnapshot,
                enabledCourses: enabledCoursesSnapshot,
                onProgress,
                onStudentProgress,
                signal,
              });
              return {
                text: res.text,
                pendingApproval: res.pendingApproval,
              };
            }
          );

          appendAssistantMessage({
            id: `reply-${Date.now()}`,
            sender: 'assistant',
            text: enqueueRes.enqueued
              ? t('queue.enqueuedNotice', { task: displayLabel })
              : t('queue.alreadyActiveNotice', { task: displayLabel }),
            timestamp: new Date(),
          });
          setIsLoading(false);
          return;
        }

        if (directTaskQuery.type === 'generate_rubric_direct') {
          const targetCourseId =
            directTaskQuery.courseId || activeProfile.activeCourseId || 0;
          const taskTitle =
            directTaskQuery.taskName || `Tarea ${directTaskQuery.assignmentId}`;

          if (!targetCourseId) {
            appendAssistantMessage({
              id: `sys-${Date.now()}`,
              sender: 'assistant',
              text: '⚠️ No se pudo determinar el curso de esta tarea.',
              timestamp: new Date(),
            });
            setIsLoading(false);
            return;
          }

          const aiClientForJob = new OpenAiClient(aiConfig);
          const enabledCoursesSnapshot = activeProfile.enabledCourses || [];
          const activeCourseSnapshot = activeProfile.activeCourseId ?? null;

          const enqueueRes = gradingQueue.enqueue(
            {
              kind: 'rubric',
              profileId: activeProfile.id,
              courseId: targetCourseId,
              assignmentId: directTaskQuery.assignmentId,
              taskName: taskTitle,
            },
            async ({ onProgress, signal }) => {
              const res = await runDirectTaskQuery({
                query: directTaskQuery,
                client,
                aiClient: aiClientForJob,
                activeCourseId: activeCourseSnapshot,
                enabledCourses: enabledCoursesSnapshot,
                onProgress,
                signal,
              });
              return {
                text: res.text,
                rubric: res.rubric,
              };
            }
          );

          appendAssistantMessage({
            id: `reply-${Date.now()}`,
            sender: 'assistant',
            text: enqueueRes.enqueued
              ? t('queue.rubricEnqueuedNotice', { task: taskTitle })
              : t('queue.rubricAlreadyActiveNotice', { task: taskTitle }),
            timestamp: new Date(),
          });
          setIsLoading(false);
          return;
        }

        const directRes = await runDirectTaskQuery({
          query: directTaskQuery,
          client,
          aiClient: needsAi ? new OpenAiClient(aiConfig) : undefined,
          gradePublishMode: aiConfig.gradePublishMode ?? 'confirm',
          includeRubricBreakdownInFeedback: aiConfig.includeRubricBreakdownInFeedback ?? true,
          doubleCheckGradingMode: aiConfig.doubleCheckGradingMode ?? 'off',
          activeCourseId: activeProfile.activeCourseId ?? null,
          enabledCourses: activeProfile.enabledCourses || [],
          moodleProfile: activeProfile,
          onProgress: (st) => setLoadingStatusText(st),
        });
        appendAssistantMessage({
          id: `reply-${Date.now()}`,
          sender: 'assistant',
          text: directRes.text,
          timestamp: new Date(),
          taskList: directRes.taskList,
          pendingGradingList: directRes.pendingGradingList,
          pendingApproval: directRes.pendingApproval,
          rubric: directRes.rubric,
          courseReview: directRes.courseReview,
          missingSubmissions: directRes.missingSubmissions,
          gradebookAudit: directRes.gradebookAudit,
          gradebookExplorer: directRes.gradebookExplorer,
        });
        setIsLoading(false);
        return;
      }

      // Comprobar que el usuario tiene un motor de IA configurado antes de consultar al LLM
      const missingAiMessage = getMissingAiConfigMessage(aiConfig);
      if (missingAiMessage) {
        appendAssistantMessage({
          id: `sys-${Date.now()}`,
          sender: 'assistant',
          text: missingAiMessage,
          timestamp: new Date(),
        });
        setIsLoading(false);
        return;
      }

      // Para el resto de consultas (lenguaje natural y otros chips): Usar AgentEngine
      if (!agentEngineRef.current) {
        agentEngineRef.current = new AgentEngine({
          aiConfig,
          moodleClient: client,
          moodleProfile: activeProfile,
          enabledCourses: activeProfile.enabledCourses || [],
          activeCourseId: activeProfile.activeCourseId ?? null,
          onStatusUpdate: (st) => setLoadingStatusText(st),
          onStreamDelta: (delta) => setStreamingText(delta),
          onPendingApproval: (approval) => {
            pendingApprovalQueueRef.current.push(approval);
          },
          onPendingBulkReminder: (reminder) => {
            pendingBulkReminderQueueRef.current.push(reminder);
          },
          onPendingContentPublish: (draft) => {
            pendingContentPublishQueueRef.current.push(draft);
          },
          onPendingCourseBlueprint: (blueprint) => {
            pendingCourseBlueprintQueueRef.current.push(blueprint);
          },
          onTaskList: (taskList) => {
            taskListQueueRef.current.push(taskList);
          },
          onRubric: (rubric) => {
            rubricQueueRef.current.push(rubric);
          },
        });
      }

      pendingApprovalQueueRef.current = [];
      pendingBulkReminderQueueRef.current = [];
      pendingContentPublishQueueRef.current = [];
      pendingCourseBlueprintQueueRef.current = [];
      taskListQueueRef.current = [];
      rubricQueueRef.current = [];
      const assistantReply = await agentEngineRef.current.processUserMessage(llmPrompt);
      const latestApproval = pendingApprovalQueueRef.current.pop();
      const latestBulkReminder = pendingBulkReminderQueueRef.current.pop();
      const latestContentDraft = pendingContentPublishQueueRef.current.pop();
      const latestCourseBlueprint = pendingCourseBlueprintQueueRef.current.pop();
      const latestRubric = rubricQueueRef.current.pop();

      let mergedTaskList: TaskListAttachment | undefined;
      if (taskListQueueRef.current.length > 0) {
        const seenIds = new Set<number>();
        const mergedTasks = [];
        for (const list of taskListQueueRef.current) {
          for (const task of list.tasks) {
            if (!seenIds.has(task.id)) {
              seenIds.add(task.id);
              mergedTasks.push(task);
            }
          }
        }
        const firstList = taskListQueueRef.current[0];
        const isSingleCourse = taskListQueueRef.current.every(
          (l) => l.courseId === firstList.courseId
        );
        const courseName = isSingleCourse
          ? (activeProfile.enabledCourses || []).find((c) => c.id === firstList.courseId)?.name
          : undefined;
        if (mergedTasks.length > 0) {
          mergedTaskList = {
            courseId: isSingleCourse ? firstList.courseId : 0,
            courseName,
            tasks: mergedTasks,
          };
        }
      }

      appendAssistantMessage({
        id: `reply-${Date.now()}`,
        sender: 'assistant',
        text: assistantReply,
        timestamp: new Date(),
        pendingApproval: latestApproval,
        pendingBulkReminder: latestBulkReminder,
        pendingContentPublish: latestContentDraft
          ? {
              ...latestContentDraft,
              courseName:
                latestContentDraft.courseName ||
                (activeProfile.enabledCourses || []).find(
                  (c) => c.id === latestContentDraft.courseId
                )?.name,
            }
          : undefined,
        pendingCourseBlueprint: latestCourseBlueprint
          ? {
              ...latestCourseBlueprint,
              courseName:
                latestCourseBlueprint.courseName ||
                (activeProfile.enabledCourses || []).find(
                  (c) => c.id === latestCourseBlueprint.courseId
                )?.name,
            }
          : undefined,
        taskList: mergedTaskList,
        rubric: latestApproval ? undefined : latestRubric,
      });
    } catch (err) {
      appendAssistantMessage({
        id: `err-${Date.now()}`,
        sender: 'assistant',
        text: formatFriendlyAiError(err),
        timestamp: new Date(),
        retryPrompt: text,
      });
    } finally {
      setIsLoading(false);
      setStreamingText('');
      setLoadingStatusText('');
      const hasActiveQueueJobs = gradingQueue
        .getSnapshot()
        .some((j) => j.status === 'queued' || j.status === 'running');
      if (!hasActiveQueueJobs) {
        await KeepAwakeService.allowSleep();
      }
    }
  };

  if (!isLanguageChosen) {
    return <LanguageSelector />;
  }

  const hasEnabledCourses = Boolean(
    activeProfile?.enabledCourses && activeProfile.enabledCourses.length > 0
  );
  const chatLockBanner = !activeProfile
    ? {
        message:
          language === 'en'
            ? 'Connect your Moodle (or try Moodle Demo) to unlock the assistant.'
            : language === 'ca'
              ? 'Connecta el teu Moodle (o prova Moodle Demo) per desbloquejar l’assistent.'
              : 'Conecta tu Moodle (o prueba Moodle Demo) para desbloquear el asistente.',
        buttonLabel:
          language === 'en'
            ? '⚙️ Connect Moodle'
            : language === 'ca'
              ? '⚙️ Connectar Moodle'
              : '⚙️ Conectar Moodle',
        onAction: () => {
          setSettingsTab('moodle');
          setAutoManageCourses(false);
          setIsSettingsOpen(true);
        },
      }
    : !hasEnabledCourses
      ? {
          message:
            language === 'en'
              ? 'Select at least one course to work with before sending queries.'
              : language === 'ca'
                ? 'Tria almenys un curs per treballar amb la IA abans de fer consultes.'
                : 'Elige al menos un curso para trabajar con la IA antes de hacer consultas.',
          buttonLabel:
            language === 'en'
              ? '📚 Select courses'
              : language === 'ca'
                ? '📚 Triar cursos'
                : '📚 Elegir cursos',
          onAction: () => {
            setSettingsTab('moodle');
            setAutoManageCourses(true);
            setIsSettingsOpen(true);
          },
        }
      : null;

  const isSidebarVisible = isWideViewport && !isSidebarCollapsed;

  return (
    <div className={`app-shell ${isWideViewport ? 'is-wide' : ''}`}>
      {isSidebarVisible && (
        <ConversationDrawer
          mode="sidebar"
          isOpen={true}
          onClose={() => setIsSidebarCollapsed(true)}
          conversations={conversations}
          activeConversationId={activeConversationId}
          activeCourseId={activeProfile?.activeCourseId ?? null}
          profileName={activeProfile?.name}
          enabledCourses={activeProfile?.enabledCourses || []}
          hasUpdate={hasUpdate}
          onSelectConversation={handleSelectConversation}
          onNewConversation={handleNewConversation}
          onRenameConversation={handleRenameConversation}
          onDeleteConversation={handleDeleteConversation}
          onOpenSettings={() => {
            setSettingsTab('ai');
            setIsSettingsOpen(true);
          }}
        />
      )}
    <div className="app-container">
      <Header
        activeProfile={activeProfile}
        isConnected={isConnected}
        statusText={statusText}
        aiConfig={aiConfig}
        aiEndpointName={activeAiEndpointName}
        hasUpdate={hasUpdate}
        showDrawerButton={!isSidebarVisible}
        showNewButton={!isSidebarVisible}
        showSettingsButton={isWideViewport && isSidebarCollapsed}
        onOpenDrawer={() => {
          if (isWideViewport) {
            setIsSidebarCollapsed((prev) => !prev);
          } else {
            setIsDrawerOpen(true);
          }
        }}
        onNewConversation={handleNewConversation}
        onOpenSettings={() => {
          setSettingsTab('ai');
          setAutoManageCourses(false);
          setIsSettingsOpen(true);
        }}
        onOpenAiSettings={() => {
          setSettingsTab('ai');
          setAutoManageCourses(false);
          setIsSettingsOpen(true);
        }}
        onOpenMoodleSettings={() => {
          setSettingsTab('moodle');
          setAutoManageCourses(false);
          setIsSettingsOpen(true);
        }}
      />

      <GradeModeBar
        enabledCourses={activeProfile?.enabledCourses || []}
        activeCourseId={activeProfile?.activeCourseId ?? null}
        onChangeActiveCourse={activeProfile ? handleChangeActiveCourse : undefined}
        onManageCourses={() => {
          setSettingsTab('moodle');
          setAutoManageCourses(true);
          setIsSettingsOpen(true);
        }}
      />

      <GradingQueueBar
        jobs={visibleGradingJobs}
        isOfflinePaused={isQueueOfflinePaused}
        onReviewJob={(job: GradingQueueJob) => {
          const msg: ChatMessage = {
            id: `queue-review-${job.id}-${Date.now()}`,
            sender: 'assistant',
            text:
              job.resultText ||
              t('queue.reviewFallback', { task: job.taskName }),
            timestamp: new Date(),
            pendingApproval: job.pendingApproval,
            rubric: job.rubric,
          };
          const updated = [...messagesRef.current, msg];
          setMessages(updated);
          if (activeConversationMetaRef.current) {
            void persistConversationSnapshot(updated, activeConversationMetaRef.current);
          }
          gradingQueue.dismiss(job.id);
        }}
        onResumeJob={(job: GradingQueueJob) => {
          if (!activeProfile) return;
          const missingAi = getMissingAiConfigMessage(aiConfig);
          if (missingAi) {
            setSettingsTab('ai');
            setIsSettingsOpen(true);
            return;
          }
          const client = createMoodleClient(activeProfile);
          const aiClientForJob = new OpenAiClient(aiConfig);
          const publishModeForJob = aiConfig.gradePublishMode ?? 'confirm';
          const includeBreakdownForJob = aiConfig.includeRubricBreakdownInFeedback ?? true;
          const doubleCheckForJob = aiConfig.doubleCheckGradingMode ?? 'off';
          const enabledCoursesSnapshot = activeProfile.enabledCourses || [];
          const activeCourseSnapshot = activeProfile.activeCourseId ?? null;

          gradingQueue.resume(job.id, async ({ onProgress, onStudentProgress, signal }) => {
            const res = await runDirectTaskQuery({
              query:
                job.kind === 'rubric'
                  ? {
                      type: 'generate_rubric_direct',
                      courseId: job.courseId,
                      assignmentId: job.assignmentId,
                      taskName: job.taskName,
                    }
                  : {
                      type: 'grade_task_direct',
                      courseId: job.courseId,
                      assignmentId: job.assignmentId,
                      taskName: job.taskName,
                      ...(job.userId !== undefined ? { userId: job.userId } : {}),
                      ...(job.studentName ? { studentName: job.studentName } : {}),
                    },
              client,
              aiClient: aiClientForJob,
              gradePublishMode: publishModeForJob,
              includeRubricBreakdownInFeedback: includeBreakdownForJob,
              doubleCheckGradingMode: doubleCheckForJob,
              activeCourseId: activeCourseSnapshot,
              enabledCourses: enabledCoursesSnapshot,
              onProgress,
              onStudentProgress,
              signal,
            });
            return {
              text: res.text,
              pendingApproval: res.pendingApproval,
              rubric: res.rubric,
            };
          });
        }}
        onCancelJob={(jobId) => gradingQueue.cancel(jobId)}
        onDismissJob={(jobId) => gradingQueue.dismiss(jobId)}
        onClearFinished={() => gradingQueue.clearFinished(activeProfile?.id)}
      />

      {showUpdateBanner && updateInfo && (
        <div className="banner-update">
          <div>
            🚀 <strong>{t('banner.newVersion', { version: updateInfo.latestVersion })}</strong>{' '}
            {t('banner.available')}
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button
              type="button"
              className="btn-primary"
              style={{ padding: '4px 10px', fontSize: '0.8rem' }}
              onClick={() => {
                setSettingsTab('updates');
                setIsSettingsOpen(true);
                setShowUpdateBanner(false);
              }}
            >
              {t('banner.update')}
            </button>
            <button
              type="button"
              className="btn-icon"
              style={{ width: '24px', height: '24px', fontSize: '0.75rem', border: 'none' }}
              onClick={() => setShowUpdateBanner(false)}
              title={t('banner.dismiss')}
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {IS_PLAY_STORE && playUpdateState && (
        <div className="banner-update">
          <div>
            🚀{' '}
            {playUpdateState === 'downloaded'
              ? t('updates.playDownloadedReady')
              : playUpdateState === 'downloading'
                ? playDownloadPct !== undefined
                  ? t('updates.playDownloadingPct', { percent: playDownloadPct })
                  : t('updates.playDownloading')
                : t('updates.playAvailableBanner')}
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {playUpdateState === 'available' && (
              <button
                type="button"
                className="btn-primary"
                style={{ padding: '4px 10px', fontSize: '0.8rem' }}
                onClick={() => {
                  setPlayUpdateState('downloading');
                  void playInAppUpdateService
                    .startPlayUpdate((p) => {
                      if (p.status === 'downloading') {
                        setPlayUpdateState('downloading');
                        setPlayDownloadPct(p.percent);
                      } else if (p.status === 'downloaded') {
                        setPlayUpdateState('downloaded');
                      } else if (p.status === 'canceled' || p.status === 'failed') {
                        setPlayUpdateState('available');
                      }
                    })
                    .then((outcome) => {
                      if (outcome === 'canceled') setPlayUpdateState('available');
                      else if (outcome === 'error') {
                        setPlayUpdateState('available');
                        void playInAppUpdateService.openPlayStore();
                      }
                    });
                }}
              >
                {t('banner.update')}
              </button>
            )}
            {playUpdateState === 'downloaded' && (
              <button
                type="button"
                className="btn-primary"
                style={{ padding: '4px 10px', fontSize: '0.8rem' }}
                onClick={() => void playInAppUpdateService.completeFlexibleUpdate()}
              >
                {t('updates.playRestartInstall')}
              </button>
            )}
            <button
              type="button"
              className="btn-icon"
              style={{ width: '24px', height: '24px', fontSize: '0.75rem', border: 'none' }}
              onClick={() => setPlayUpdateState(null)}
              title={t('banner.dismiss')}
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <ChatArea
        messages={messages}
        onSelectChip={handleSendMessage}
        onPrefillPrompt={(promptText) =>
          setPrefillRequest({ id: Date.now(), text: promptText })
        }
        onApproveGrades={handleApproveGrades}
        onCancelGrades={handleCancelGrades}
        onDiscardGrades={handleDiscardGrades}
        moodleBaseUrl={activeProfile?.baseUrl}
        onConfirmBulkReminder={handleConfirmBulkReminder}
        onCancelBulkReminder={handleCancelBulkReminder}
        canPublishContentDirectly={isMoodleWebAuthoringSupported()}
        onPublishContent={handlePublishContent}
        onCancelContentPublish={handleCancelContentPublish}
        onBuildCourseBlueprint={handleBuildCourseBlueprint}
        onCancelCourseBlueprint={handleCancelCourseBlueprint}
        onStopCourseBlueprint={handleStopCourseBlueprint}
        onApproveRubric={handleApproveRubric}
        isLoading={isLoading}
        isChatLocked={Boolean(chatLockBanner)}
        loadingStatusText={loadingStatusText}
        streamingText={streamingText}
        hasActiveCourse={Boolean(activeProfile?.activeCourseId)}
        activeCourseId={activeProfile?.activeCourseId ?? null}
        activeGradingAssignments={activeGradingAssignments}
        activeRubricAssignments={activeRubricAssignments}
      />

      <ChatInput
        onSendMessage={handleSendMessage}
        disabled={isLoading}
        prefillRequest={prefillRequest}
        lockBanner={chatLockBanner}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => {
          setIsSettingsOpen(false);
          setAutoManageCourses(false);
        }}
        onProfileChanged={refreshProfileAndAi}
        initialTab={settingsTab}
        autoManageCourses={autoManageCourses}
        hasUpdate={hasUpdate}
      />

      {!isWideViewport && (
        <ConversationDrawer
          mode="overlay"
          isOpen={isDrawerOpen}
          onClose={() => setIsDrawerOpen(false)}
          conversations={conversations}
          activeConversationId={activeConversationId}
          activeCourseId={activeProfile?.activeCourseId ?? null}
          profileName={activeProfile?.name}
          enabledCourses={activeProfile?.enabledCourses || []}
          hasUpdate={hasUpdate}
          onSelectConversation={handleSelectConversation}
          onNewConversation={handleNewConversation}
          onRenameConversation={handleRenameConversation}
          onDeleteConversation={handleDeleteConversation}
          onOpenSettings={() => {
            setSettingsTab('ai');
            setIsSettingsOpen(true);
          }}
        />
      )}
    </div>
    </div>
  );
}

export default App;
