import React, { useEffect, useMemo, useState } from 'react';
import type { ConversationMeta } from '../types/conversation';
import type { EnabledCourseRef } from '../types/moodle';
import { useI18n } from '../i18n/useI18n';

interface ConversationDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  mode?: 'overlay' | 'sidebar';
  conversations: ConversationMeta[];
  activeConversationId: string | null;
  activeCourseId?: number | null;
  profileName?: string;
  enabledCourses: EnabledCourseRef[];
  hasUpdate?: boolean;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onRenameConversation: (id: string, newTitle: string) => void;
  onDeleteConversation: (id: string) => void;
  onOpenSettings?: () => void;
}

type DateGroupKey = 'today' | 'yesterday' | 'week' | 'older';

function getDateGroup(timestamp: number, now: Date): DateGroupKey {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const oneDayMs = 24 * 60 * 60 * 1000;
  if (timestamp >= startOfToday) return 'today';
  if (timestamp >= startOfToday - oneDayMs) return 'yesterday';
  if (timestamp >= startOfToday - 7 * oneDayMs) return 'week';
  return 'older';
}

function formatShortTime(timestamp: number, group: DateGroupKey): string {
  const d = new Date(timestamp);
  if (group === 'today' || group === 'yesterday') {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

export const ConversationDrawer: React.FC<ConversationDrawerProps> = ({
  isOpen,
  onClose,
  mode = 'overlay',
  conversations,
  activeConversationId,
  activeCourseId = null,
  profileName,
  hasUpdate = false,
  onSelectConversation,
  onNewConversation,
  onRenameConversation,
  onDeleteConversation,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const isSidebar = mode === 'sidebar';
  const groupLabels: Record<DateGroupKey, string> = {
    today: t('drawer.groupToday'),
    yesterday: t('drawer.groupYesterday'),
    week: t('drawer.groupWeek'),
    older: t('drawer.groupOlder'),
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState<string>('');
  const [referenceDate] = useState<Date>(() => new Date());

  const handleClose = () => {
    setEditingId(null);
    onClose();
  };

  useEffect(() => {
    if (!isOpen || isSidebar) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingId) {
          setEditingId(null);
        } else {
          setEditingId(null);
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSidebar, editingId, onClose]);

  const filteredConversations = useMemo(() => {
    if (!activeCourseId) return conversations;
    return conversations.filter((c) => c.courseId === activeCourseId);
  }, [conversations, activeCourseId]);

  const grouped = useMemo(() => {
    const groups: Record<DateGroupKey, ConversationMeta[]> = {
      today: [],
      yesterday: [],
      week: [],
      older: [],
    };
    for (const conv of filteredConversations) {
      groups[getDateGroup(conv.updatedAt, referenceDate)].push(conv);
    }
    return groups;
  }, [filteredConversations, referenceDate]);

  if (!isOpen) return null;

  const startEditing = (conv: ConversationMeta, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const commitRename = (id: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed) {
      onRenameConversation(id, trimmed);
    }
    setEditingId(null);
  };

  const handleDelete = (conv: ConversationMeta, e: React.MouseEvent) => {
    e.stopPropagation();
    onDeleteConversation(conv.id);
  };

  const groupOrder: DateGroupKey[] = ['today', 'yesterday', 'week', 'older'];

  const panelContent = (
      <aside
        className={`drawer-panel ${isSidebar ? 'drawer-sidebar' : ''}`}
        aria-label={isSidebar ? t('drawer.aria') : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div className="drawer-title-wrap">
            <h2>{t('drawer.title')}</h2>
            {profileName && <span className="drawer-profile-subtitle">{profileName}</span>}
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={handleClose}
            aria-label={isSidebar ? t('drawer.hideSidebar') : t('drawer.close')}
            title={isSidebar ? t('drawer.hideSidebarTitle') : t('drawer.close')}
          >
            {isSidebar ? '«' : '✕'}
          </button>
        </div>

        <div className="drawer-actions-top">
          <button
            type="button"
            className="btn-primary drawer-new-btn"
            onClick={() => {
              onNewConversation();
              if (!isSidebar) onClose();
            }}
          >
            {t('drawer.newChat')}
          </button>
        </div>

        <div className="drawer-list">
          {filteredConversations.length === 0 ? (
            <div className="drawer-empty">
              {conversations.length === 0
                ? t('drawer.emptyAll')
                : t('drawer.emptyCourse')}
            </div>
          ) : (
            groupOrder.map((groupKey) => {
              const items = grouped[groupKey];
              if (items.length === 0) return null;
              return (
                <div key={groupKey} className="drawer-group">
                  <div className="drawer-group-label">{groupLabels[groupKey]}</div>
                  {items.map((conv) => {
                    const isActive = conv.id === activeConversationId;
                    const isEditing = editingId === conv.id;

                    return (
                      <div
                        key={conv.id}
                        className={`drawer-item ${isActive ? 'active' : ''}`}
                        onClick={() => {
                          if (!isEditing) {
                            onSelectConversation(conv.id);
                            if (!isSidebar) onClose();
                          }
                        }}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            onSelectConversation(conv.id);
                            if (!isSidebar) onClose();
                          }
                        }}
                      >
                        <div className="drawer-item-main">
                          {isEditing ? (
                            <input
                              type="text"
                              className="drawer-rename-input"
                              value={editingTitle}
                              autoFocus
                              aria-label={t('drawer.renameInputAria')}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onBlur={() => commitRename(conv.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitRename(conv.id);
                                } else if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  setEditingId(null);
                                }
                              }}
                            />
                          ) : (
                            <div className="drawer-item-title" title={conv.title}>
                              {conv.title}
                            </div>
                          )}

                          <div className="drawer-item-meta">
                            {conv.courseName && (
                              <span className="drawer-course-badge" title={conv.courseName}>
                                {conv.courseName}
                              </span>
                            )}
                            <span className="drawer-item-time">
                              {formatShortTime(conv.updatedAt, groupKey)}
                            </span>
                          </div>
                        </div>

                        {!isEditing && (
                          <div className="drawer-item-actions">
                            <button
                              type="button"
                              className="drawer-action-btn"
                              onClick={(e) => startEditing(conv, e)}
                              aria-label={t('drawer.renameAria', { title: conv.title })}
                              title={t('drawer.renameTitle')}
                            >
                              ✏️
                            </button>
                            <button
                              type="button"
                              className="drawer-action-btn danger"
                              onClick={(e) => handleDelete(conv, e)}
                              aria-label={t('drawer.deleteAria', { title: conv.title })}
                              title={t('drawer.deleteTitle')}
                            >
                              🗑️
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        {onOpenSettings && (
          <div className="drawer-footer">
            <button
              type="button"
              className="drawer-footer-btn"
              onClick={() => {
                if (!isSidebar) onClose();
                onOpenSettings();
              }}
            >
              <span>{t('drawer.settings')}</span>
              {hasUpdate && <span className="drawer-update-dot" aria-label={t('drawer.updateAvailable')} />}
            </button>
          </div>
        )}
      </aside>
  );

  if (isSidebar) {
    return panelContent;
  }

  return (
    <div
      className="drawer-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t('drawer.aria')}
      onClick={handleClose}
    >
      {panelContent}
    </div>
  );
};
