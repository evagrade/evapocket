import React, { useState } from 'react';
import type { BulkReminderRecipient, PendingBulkReminder } from '../types/conversation';
import { useI18n } from '../i18n/useI18n';

interface BulkReminderCardProps {
  reminder: PendingBulkReminder;
  onConfirm: (
    reminderId: string,
    selectedRecipients: BulkReminderRecipient[],
    messageText: string
  ) => Promise<void>;
  onCancel: (reminderId: string) => void;
}

export const BulkReminderCard: React.FC<BulkReminderCardProps> = ({
  reminder,
  onConfirm,
  onCancel,
}) => {
  const { t } = useI18n();
  const [message, setMessage] = useState<string>(reminder.message);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(
    () => new Set(reminder.recipients.map((r) => r.userId))
  );

  const isPending = reminder.status === 'pending';
  const isSending = reminder.status === 'sending';

  const toggleSelect = (userId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const allSelected =
    reminder.recipients.length > 0 && selectedIds.size === reminder.recipients.length;

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(reminder.recipients.map((r) => r.userId)));
    }
  };

  const selectedRecipients = reminder.recipients.filter((r) => selectedIds.has(r.userId));

  return (
    <div className={`grade-approval-card bulk-reminder-card status-${reminder.status}`}>
      <div className="grade-approval-header">
        <strong>
          {reminder.status === 'sent'
            ? t('reminder.sent')
            : reminder.status === 'cancelled'
              ? t('reminder.cancelled')
              : reminder.status === 'partial_error'
                ? t('reminder.partialError')
                : t('reminder.reviewTitle', { count: reminder.recipients.length })}
        </strong>
        {reminder.assignmentName && (
          <span className="grade-approval-sub">{reminder.assignmentName}</span>
        )}
      </div>

      {reminder.resultSummary && (
        <div className="grade-approval-summary">{reminder.resultSummary}</div>
      )}

      {(isPending || isSending) && (
        <>
          <div className="bulk-reminder-editor">
            <label className="bulk-reminder-label" htmlFor={`reminder-msg-${reminder.id}`}>
              {t('reminder.messageLabel')}
            </label>
            <textarea
              id={`reminder-msg-${reminder.id}`}
              className="grade-approval-feedback"
              rows={3}
              value={message}
              disabled={isSending}
              aria-label={t('reminder.messageAria')}
              onChange={(e) => setMessage(e.target.value)}
            />
            <span className="bulk-reminder-hint">
              {t('reminder.hintBefore')} <code>{'{nombre}'}</code> {t('reminder.hintAfter')}
            </span>
          </div>

          <div className="bulk-reminder-toolbar">
            <span>
              {t('reminder.recipients', {
                selected: selectedRecipients.length,
                total: reminder.recipients.length,
              })}
            </span>
            <button
              type="button"
              className="grade-approval-toggle-fb"
              disabled={isSending}
              onClick={toggleAll}
            >
              {allSelected ? t('reminder.unselectAll') : t('reminder.selectAll')}
            </button>
          </div>

          <div className="grade-approval-list bulk-reminder-list">
            {reminder.recipients.map((r) => {
              const checked = selectedIds.has(r.userId);
              return (
                <div
                  key={r.userId}
                  className={`grade-approval-item ${checked ? '' : 'unchecked'}`}
                >
                  <label className="grade-approval-student">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isSending}
                      onChange={() => toggleSelect(r.userId)}
                    />
                    <span>{r.fullname}</span>
                  </label>
                </div>
              );
            })}
          </div>

          <div className="grade-approval-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={isSending || selectedRecipients.length === 0 || !message.trim()}
              onClick={() => onConfirm(reminder.id, selectedRecipients, message.trim())}
            >
              {isSending
                ? t('reminder.sending')
                : t('reminder.confirmSend', { count: selectedRecipients.length })}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={isSending}
              onClick={() => onCancel(reminder.id)}
            >
              {t('approval.cancel')}
            </button>
          </div>
        </>
      )}
    </div>
  );
};
