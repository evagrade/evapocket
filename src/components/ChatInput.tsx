import React, { useState, useRef, useEffect } from 'react';
import {
  CHAT_ATTACHMENT_ACCEPT,
  MAX_ATTACHMENTS_PER_MESSAGE,
  extractChatAttachment,
  type ChatFileAttachment,
} from '../utils/chatAttachments';
import { useI18n } from '../i18n/useI18n';

export interface PrefillRequest {
  id: number;
  text: string;
}

export interface ChatLockBanner {
  message: string;
  buttonLabel: string;
  onAction: () => void;
}

interface ChatInputProps {
  onSendMessage: (text: string, attachments?: ChatFileAttachment[]) => void;
  disabled?: boolean;
  prefillRequest?: PrefillRequest | null;
  lockBanner?: ChatLockBanner | null;
}

export const ChatInput: React.FC<ChatInputProps> = ({
  onSendMessage,
  disabled,
  prefillRequest = null,
  lockBanner = null,
}) => {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<ChatFileAttachment[]>([]);
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [lastPrefillId, setLastPrefillId] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (prefillRequest && prefillRequest.text && prefillRequest.id !== lastPrefillId) {
    setLastPrefillId(prefillRequest.id);
    setText(prefillRequest.text);
  }

  useEffect(() => {
    if (prefillRequest && prefillRequest.text) {
      inputRef.current?.focus();
    }
  }, [prefillRequest]);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setAttachError(null);
    setIsReadingFile(true);
    try {
      const remainingSlots = Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - attachments.length);
      const picked = Array.from(fileList).slice(0, remainingSlots);
      const parsed: ChatFileAttachment[] = [];
      for (const file of picked) {
        parsed.push(await extractChatAttachment(file));
      }
      if (parsed.length > 0) {
        setAttachments((prev) => [...prev, ...parsed]);
      }
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsReadingFile(false);
      e.target.value = '';
    }
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    setAttachError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if ((!text.trim() && attachments.length === 0) || disabled || isReadingFile) return;
    if (attachments.length > 0) {
      onSendMessage(text.trim(), attachments);
      setAttachments([]);
    } else {
      onSendMessage(text.trim());
    }
    setText('');
    setAttachError(null);
  };

  const isDisabled = Boolean(disabled || lockBanner);

  return (
    <footer className="chat-input-container" style={{ position: 'relative' }}>
      {lockBanner && (
        <div className="chat-lock-banner" role="status">
          <span className="chat-lock-text">{lockBanner.message}</span>
          <button
            type="button"
            className="btn-primary chat-lock-btn"
            onClick={lockBanner.onAction}
          >
            {lockBanner.buttonLabel}
          </button>
        </div>
      )}

      {(attachments.length > 0 || attachError) && (
        <div className="chat-attachments-bar">
          {attachments.map((att) => (
            <span key={att.id} className="chat-attachment-chip" title={att.warning || att.fileName}>
              <span>📎 {att.fileName}</span>
              <button
                type="button"
                className="chat-attachment-remove"
                aria-label={t('chat.removeAttachmentAria', { name: att.fileName })}
                onClick={() => handleRemoveAttachment(att.id)}
              >
                ✕
              </button>
            </span>
          ))}
          {attachError && <span className="chat-attachment-error">⚠️ {attachError}</span>}
        </div>
      )}

      <form onSubmit={handleSubmit} className="chat-input-form">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={CHAT_ATTACHMENT_ACCEPT}
          style={{ display: 'none' }}
          onChange={handleFilesSelected}
          aria-label={t('chat.attachAria')}
        />
        <button
          type="button"
          className="chat-actions-btn"
          disabled={isDisabled || isReadingFile || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
          onClick={() => fileInputRef.current?.click()}
          aria-label={t('chat.attachAria')}
          title={t('chat.attachTitle')}
        >
          {isReadingFile ? '⏳' : '📎'}
        </button>
        <input
          ref={inputRef}
          type="text"
          className="chat-input"
          placeholder={t('chat.placeholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={isDisabled}
        />
        <button
          type="submit"
          className="chat-submit-btn"
          disabled={isDisabled || isReadingFile || (!text.trim() && attachments.length === 0)}
          aria-label={t('chat.send')}
        >
          ➤
        </button>
      </form>
    </footer>
  );
};
