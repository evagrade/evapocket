import React, { useRef, useEffect } from 'react';
import Markdown from 'markdown-to-jsx';
import {
  GradingDraftStore,
  type PendingGradeApproval,
  type PendingGradeItem,
} from '../services/grading/GradingDraftStore';
import type {
  BulkReminderRecipient,
  CourseReviewAttachment,
  GradebookAuditAttachment,
  GradebookExplorerAttachment,
  MissingSubmissionsAttachment,
  PendingBulkReminder,
  PendingContentPublish,
  PendingGradingListAttachment,
  RubricAttachment,
  TaskListAttachment,
} from '../types/conversation';
import type { PendingCourseBlueprint } from '../types/courseBlueprint';
import { GradeApprovalCard } from './GradeApprovalCard';
import { BulkReminderCard } from './BulkReminderCard';
import { ContentPublishCard } from './ContentPublishCard';
import { CoursePlanCard } from './CoursePlanCard';
import { TaskListCard } from './TaskListCard';
import { PendingGradingListCard } from './PendingGradingListCard';
import { RubricCard } from './RubricCard';
import { CourseReviewCard } from './CourseReviewCard';
import { MissingSubmissionsCard } from './MissingSubmissionsCard';
import { GradebookAuditCard } from './GradebookAuditCard';
import { GradebookExplorerCard } from './GradebookExplorerCard';
import { getQuickChips } from '../utils/quickActions';
import { useI18n } from '../i18n/useI18n';

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: Date;
  pendingApproval?: PendingGradeApproval;
  pendingBulkReminder?: PendingBulkReminder;
  pendingContentPublish?: PendingContentPublish;
  pendingCourseBlueprint?: PendingCourseBlueprint;
  taskList?: TaskListAttachment;
  pendingGradingList?: PendingGradingListAttachment;
  rubric?: RubricAttachment;
  courseReview?: CourseReviewAttachment;
  missingSubmissions?: MissingSubmissionsAttachment;
  gradebookAudit?: GradebookAuditAttachment;
  gradebookExplorer?: GradebookExplorerAttachment;
  retryPrompt?: string;
}

interface ChatAreaProps {
  messages: ChatMessage[];
  onSelectChip: (text: string) => void;
  onPrefillPrompt?: (text: string) => void;
  onApproveGrades?: (approvalId: string, selectedItems: PendingGradeItem[]) => Promise<void>;
  onCancelGrades?: (approvalId: string) => void;
  onDiscardGrades?: (approvalId: string, itemsToDiscard: PendingGradeItem[]) => void;
  onConfirmBulkReminder?: (
    reminderId: string,
    selectedRecipients: BulkReminderRecipient[],
    messageText: string
  ) => Promise<void>;
  onCancelBulkReminder?: (reminderId: string) => void;
  canPublishContentDirectly?: boolean;
  onPublishContent?: (draftId: string, edited: PendingContentPublish) => Promise<void>;
  onCancelContentPublish?: (draftId: string) => void;
  onBuildCourseBlueprint?: (blueprintId: string, edited: PendingCourseBlueprint) => Promise<void>;
  onCancelCourseBlueprint?: (blueprintId: string) => void;
  onStopCourseBlueprint?: (blueprintId: string) => void;
  onApproveRubric?: (rubric: RubricAttachment) => Promise<void>;
  isLoading: boolean;
  isChatLocked?: boolean;
  loadingStatusText?: string;
  streamingText?: string;
  hasActiveCourse?: boolean;
  activeCourseId?: number | null;
  moodleBaseUrl?: string;
  activeGradingAssignments?: ReadonlyMap<number, 'queued' | 'running'>;
  activeRubricAssignments?: ReadonlyMap<number, 'queued' | 'running'>;
}

export const ChatArea: React.FC<ChatAreaProps> = ({
  messages,
  onSelectChip,
  onPrefillPrompt,
  onApproveGrades,
  onCancelGrades,
  onDiscardGrades,
  onConfirmBulkReminder,
  onCancelBulkReminder,
  canPublishContentDirectly = false,
  onPublishContent,
  onCancelContentPublish,
  onBuildCourseBlueprint,
  onCancelCourseBlueprint,
  onStopCourseBlueprint,
  onApproveRubric,
  isLoading,
  isChatLocked = false,
  loadingStatusText,
  streamingText,
  hasActiveCourse = false,
  activeCourseId = null,
  moodleBaseUrl,
  activeGradingAssignments,
  activeRubricAssignments,
}) => {
  const { t } = useI18n();
  const bottomRef = useRef<HTMLDivElement>(null);
  const pendingDraftsCount = GradingDraftStore.listDraftAssignments(activeCourseId).reduce(
    (acc, s) => acc + s.draftCount,
    0
  );
  const chips = getQuickChips(hasActiveCourse, t, pendingDraftsCount);

  useEffect(() => {
    if (typeof bottomRef.current?.scrollIntoView === 'function') {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isLoading, loadingStatusText, streamingText]);

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <>
      <div className="chat-messages">
        {messages.map((m) => {
          const hasCard = Boolean(
            m.pendingApproval ||
              m.pendingBulkReminder ||
              m.pendingContentPublish ||
              m.pendingCourseBlueprint ||
              (m.taskList && m.taskList.tasks.length > 0) ||
              (m.pendingGradingList && m.pendingGradingList.students.length > 0) ||
              (m.rubric && m.rubric.criteria.length > 0) ||
              m.courseReview ||
              (m.missingSubmissions && m.missingSubmissions.students.length > 0) ||
              m.gradebookAudit ||
              m.gradebookExplorer
          );
          return (
          <div key={m.id} className={`message ${m.sender}${hasCard ? ' has-card' : ''}`}>
            <div className="message-bubble">
              <Markdown>{m.text}</Markdown>
            </div>
            {m.pendingApproval && onApproveGrades && onCancelGrades && (
              <GradeApprovalCard
                approval={m.pendingApproval}
                moodleBaseUrl={moodleBaseUrl}
                onApprove={onApproveGrades}
                onCancel={onCancelGrades}
                onDiscardDrafts={onDiscardGrades}
              />
            )}
            {m.pendingBulkReminder && onConfirmBulkReminder && onCancelBulkReminder && (
              <BulkReminderCard
                reminder={m.pendingBulkReminder}
                onConfirm={onConfirmBulkReminder}
                onCancel={onCancelBulkReminder}
              />
            )}
            {m.pendingContentPublish && onPublishContent && onCancelContentPublish && (
              <ContentPublishCard
                draft={m.pendingContentPublish}
                canPublishDirectly={canPublishContentDirectly}
                onPublish={onPublishContent}
                onCancel={onCancelContentPublish}
              />
            )}
            {m.pendingCourseBlueprint && onBuildCourseBlueprint && onCancelCourseBlueprint && (
              <CoursePlanCard
                blueprint={m.pendingCourseBlueprint}
                canPublishDirectly={canPublishContentDirectly}
                onBuild={onBuildCourseBlueprint}
                onCancel={onCancelCourseBlueprint}
                onStop={onStopCourseBlueprint}
              />
            )}
            {m.taskList && m.taskList.tasks.length > 0 && (
              <TaskListCard
                taskList={m.taskList}
                disabled={isLoading}
                activeGradingAssignments={activeGradingAssignments}
                activeRubricAssignments={activeRubricAssignments}
                onSendPrompt={onSelectChip}
                onPrefillPrompt={onPrefillPrompt ?? onSelectChip}
              />
            )}
            {m.pendingGradingList && m.pendingGradingList.students.length > 0 && (
              <PendingGradingListCard
                list={m.pendingGradingList}
                disabled={isLoading}
                activeQueueStatus={activeGradingAssignments?.get(m.pendingGradingList.assignmentId)}
                onSendPrompt={onSelectChip}
              />
            )}
            {m.rubric && m.rubric.criteria.length > 0 && (
              <RubricCard
                rubric={m.rubric}
                disabled={isLoading}
                activeQueueStatus={activeGradingAssignments?.get(m.rubric.assignmentId)}
                onSendPrompt={onSelectChip}
                onPrefillPrompt={onPrefillPrompt ?? onSelectChip}
                onApproveRubric={onApproveRubric}
              />
            )}
            {m.courseReview && (
              <CourseReviewCard
                review={m.courseReview}
                disabled={isLoading}
                onSendPrompt={onSelectChip}
                onPrefillPrompt={onPrefillPrompt ?? onSelectChip}
              />
            )}
            {m.missingSubmissions && m.missingSubmissions.students.length > 0 && (
              <MissingSubmissionsCard
                data={m.missingSubmissions}
                disabled={isLoading}
                onSendPrompt={onSelectChip}
              />
            )}
            {m.gradebookAudit && (
              <GradebookAuditCard
                audit={m.gradebookAudit}
                disabled={isLoading}
                onSendPrompt={onSelectChip}
                onPrefillPrompt={onPrefillPrompt ?? onSelectChip}
              />
            )}
            {m.gradebookExplorer && (
              <GradebookExplorerCard
                explorer={m.gradebookExplorer}
                disabled={isLoading}
                onSendPrompt={onSelectChip}
              />
            )}
            {m.retryPrompt && (
              <div className="chat-retry-row">
                <button
                  type="button"
                  className="chat-retry-btn"
                  disabled={isLoading}
                  onClick={() => onSelectChip(m.retryPrompt!)}
                >
                  {t('chat.retry')}
                </button>
              </div>
            )}
            <span className="message-time">{formatTime(m.timestamp)}</span>
          </div>
          );
        })}

        {isLoading && (
          <div className="message assistant">
            {streamingText ? (
              <div className="message-bubble">
                <Markdown>{streamingText}</Markdown>
              </div>
            ) : (
              <div className="message-bubble" style={{ color: 'var(--text-secondary)' }}>
                <span>{loadingStatusText || t('chat.thinking')}</span>
              </div>
            )}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      <div className="quick-chips">
        {chips.map((chip) => (
          <button
            key={chip.id}
            className="chip"
            disabled={isLoading || isChatLocked}
            onClick={() =>
              chip.mode === 'prefill'
                ? (onPrefillPrompt ?? onSelectChip)(chip.prompt)
                : onSelectChip(chip.prompt)
            }
          >
            {chip.label}
          </button>
        ))}
      </div>
    </>
  );
};
