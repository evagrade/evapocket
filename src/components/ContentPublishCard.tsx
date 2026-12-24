import React, { useEffect, useMemo, useState } from 'react';
import type { ForumType, PendingContentPublish } from '../types/conversation';
import { sanitizePreviewHtml } from '../services/moodle/authoring/htmlSanitizer';
import {
  hasVisualBlocks,
  renderVisualBlocksToHtml,
} from '../services/moodle/authoring/VisualBlockRenderer';
import { useI18n } from '../i18n/useI18n';

interface ContentPublishCardProps {
  draft: PendingContentPublish;
  canPublishDirectly: boolean;
  onPublish: (draftId: string, edited: PendingContentPublish) => Promise<void>;
  onCancel: (draftId: string) => void;
}

export const ContentPublishCard: React.FC<ContentPublishCardProps> = ({
  draft,
  canPublishDirectly,
  onPublish,
  onCancel,
}) => {
  const { t } = useI18n();
  const [title, setTitle] = useState(draft.title);
  const [section, setSection] = useState(draft.section);
  const [sectionMode, setSectionMode] = useState<'create' | 'edit'>(draft.sectionMode ?? 'create');
  const [keepDefaultTitle, setKeepDefaultTitle] = useState(Boolean(draft.keepDefaultTitle));
  const [visible, setVisible] = useState(draft.visible);
  const [introHtml, setIntroHtml] = useState(draft.introHtml);
  const [pageHtml, setPageHtml] = useState(draft.pageHtml ?? '');
  const [externalUrl, setExternalUrl] = useState(draft.externalUrl ?? '');
  const [forumType, setForumType] = useState<ForumType>(draft.forumType ?? 'general');
  const [giftText, setGiftText] = useState(draft.giftText ?? '');
  const [quizAttempts, setQuizAttempts] = useState(draft.quizAttempts ?? 0);
  const [categoryWeight, setCategoryWeight] = useState(
    typeof draft.categoryWeight === 'number' ? String(draft.categoryWeight) : ''
  );
  const [fileName, setFileName] = useState(draft.fileName ?? '');
  const [fileContent, setFileContent] = useState(draft.fileContent ?? '');
  const [courseFormat, setCourseFormat] = useState<'topics' | 'weeks'>(
    draft.courseFormat ?? 'topics'
  );
  const [courseStartDateIso, setCourseStartDateIso] = useState(draft.courseStartDateIso ?? '');
  const [dueDateIso, setDueDateIso] = useState(draft.dueDateIso ?? '');
  const [maxGrade, setMaxGrade] = useState(draft.maxGrade ?? 10);
  const [fileSub, setFileSub] = useState(draft.submissionTypes?.file ?? true);
  const [onlineTextSub, setOnlineTextSub] = useState(draft.submissionTypes?.onlineText ?? false);
  const [viewMode, setViewMode] = useState<'preview' | 'html'>('preview');
  const [copied, setCopied] = useState(false);
  const [renderedVisualPreview, setRenderedVisualPreview] = useState<{
    source: string;
    html: string;
  } | null>(null);

  const isPending = draft.status === 'pending' || draft.status === 'error';
  const isPublishing = draft.status === 'publishing';
  const isAssignment = draft.kind === 'assignment';
  const isSection = draft.kind === 'section';
  const isPage = draft.kind === 'page';
  const isUrl = draft.kind === 'url';
  const isForum = draft.kind === 'forum';
  const isLabel = draft.kind === 'label';
  const isQuiz = draft.kind === 'quiz';
  const isAddingToExistingQuiz = isQuiz && Boolean(draft.targetQuizCmid);
  const isGradeCategory = draft.kind === 'grade_category';
  const isFile = draft.kind === 'file';
  const isCourseSettings = draft.kind === 'course_settings';

  const sections = draft.availableSections?.length
    ? draft.availableSections
    : [{ section: draft.section, name: draft.section === 0 ? 'General' : `Tema ${draft.section}` }];

  const combinedRawHtml = useMemo(
    () =>
      isPage
        ? [introHtml.trim(), pageHtml.trim()].filter(Boolean).join('<hr />')
        : introHtml,
    [introHtml, pageHtml, isPage]
  );

  const containsVisualBlocks = useMemo(
    () => hasVisualBlocks(combinedRawHtml),
    [combinedRawHtml]
  );

  useEffect(() => {
    if (viewMode !== 'preview' || !containsVisualBlocks) {
      return;
    }
    let cancelled = false;
    void renderVisualBlocksToHtml(combinedRawHtml)
      .then((res) => {
        if (!cancelled) {
          setRenderedVisualPreview({ source: combinedRawHtml, html: res.html });
        }
      })
      .catch(() => {
        // Fallback al HTML original si el entorno no soporta canvas
      });
    return () => {
      cancelled = true;
    };
  }, [combinedRawHtml, containsVisualBlocks, viewMode]);

  const previewHtml = useMemo(() => {
    const effective =
      containsVisualBlocks && renderedVisualPreview?.source === combinedRawHtml
        ? renderedVisualPreview.html
        : combinedRawHtml;
    return sanitizePreviewHtml(effective);
  }, [combinedRawHtml, containsVisualBlocks, renderedVisualPreview]);

  const handleCopyHtml = async () => {
    const toCopy = isPage ? pageHtml || introHtml : introHtml;
    try {
      await navigator.clipboard.writeText(toCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked in headless/non-HTTPS environments
    }
  };

  const buildEditedDraft = (): PendingContentPublish => ({
    ...draft,
    title: title.trim() || draft.title,
    section,
    ...(isSection ? { sectionMode, keepDefaultTitle } : {}),
    visible,
    introHtml,
    ...(isAssignment
      ? {
          dueDateIso: dueDateIso.trim() || null,
          maxGrade: Number.isNaN(maxGrade) ? 10 : Math.max(0, maxGrade),
          submissionTypes: { file: fileSub, onlineText: onlineTextSub },
        }
      : isPage
        ? {
            pageHtml,
          }
        : isUrl
          ? {
              externalUrl: externalUrl.trim(),
            }
          : isForum
            ? {
                forumType,
              }
            : isQuiz
              ? {
                  giftText,
                  quizAttempts: Number.isNaN(quizAttempts) ? 0 : Math.max(0, quizAttempts),
                  maxGrade: Number.isNaN(maxGrade) ? 10 : Math.max(0, maxGrade),
                  dueDateIso: dueDateIso.trim() || null,
                }
              : isGradeCategory
                ? {
                    ...(categoryWeight.trim() !== '' && !Number.isNaN(parseFloat(categoryWeight))
                      ? { categoryWeight: Math.max(0, Math.min(100, parseFloat(categoryWeight))) }
                      : {}),
                  }
                : isFile
                  ? {
                      fileName: fileName.trim() || `${title.trim().replace(/\s+/g, '_')}.txt`,
                      fileContent,
                    }
                  : isCourseSettings
                    ? {
                        courseFormat,
                        courseStartDateIso: courseStartDateIso.trim() || null,
                      }
                    : {}),
  });

  const draftHeading = isSection
    ? sectionMode === 'edit'
      ? t('content.draftSectionEditTitle')
      : t('content.draftSectionCreateTitle')
    : isAssignment
      ? t('content.draftAssignmentTitle')
      : isUrl
        ? t('content.draftUrlTitle')
        : isForum
          ? t('content.draftForumTitle')
          : isLabel
            ? t('content.draftLabelTitle')
            : isAddingToExistingQuiz
              ? t('content.draftQuizAddQuestionsTitle')
              : isQuiz
                ? t('content.draftQuizTitle')
              : isGradeCategory
                ? t('content.draftGradeCategoryTitle')
                : isFile
                  ? t('content.draftFileTitle')
                  : isCourseSettings
                    ? t('content.draftCourseSettingsTitle')
                    : t('content.draftPageTitle');

  const canSubmit = isUrl
    ? Boolean(title.trim() && /^https?:\/\//i.test(externalUrl.trim()))
    : isFile
      ? Boolean(title.trim() && fileContent.trim())
      : isCourseSettings
        ? true
        : isLabel
          ? Boolean(introHtml.trim() || title.trim())
          : isSection && keepDefaultTitle
            ? true
            : Boolean(title.trim());

  return (
    <div className={`content-publish-card status-${draft.status}`}>
      <div className="content-publish-header">
        <strong>
          {draft.status === 'published'
            ? t('content.published')
            : draft.status === 'cancelled'
              ? t('content.cancelled')
              : draftHeading}
        </strong>
        {draft.courseName && <span className="grade-approval-sub">{draft.courseName}</span>}
      </div>

      {draft.resultSummary && (
        <div className="grade-approval-summary">{draft.resultSummary}</div>
      )}

      {draft.status === 'published' && draft.createdUrl && (
        <div className="grade-approval-moodle-links">
          <a
            href={draft.createdUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="grade-approval-link-btn"
          >
            {t('content.openInMoodle')}
          </a>
        </div>
      )}

      {(isPending || isPublishing) && (
        <>
          <div className="content-publish-fields">
            {!isLabel && (
              <label className="content-publish-field">
                <span>{t('content.titleLabel')}</span>
                <input
                  type="text"
                  className="form-input"
                  value={title}
                  disabled={isPublishing || (isSection && keepDefaultTitle)}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
            )}

            {isUrl && (
              <label className="content-publish-field">
                <span>{t('content.externalUrlLabel')}</span>
                <input
                  type="url"
                  className="form-input"
                  placeholder="https://..."
                  value={externalUrl}
                  disabled={isPublishing}
                  onChange={(e) => setExternalUrl(e.target.value)}
                />
              </label>
            )}

            {isForum && (
              <label className="content-publish-field">
                <span>{t('content.forumTypeLabel')}</span>
                <select
                  className="form-input"
                  value={forumType}
                  disabled={isPublishing}
                  onChange={(e) => setForumType(e.target.value as ForumType)}
                >
                  <option value="general">{t('content.forumTypeGeneral')}</option>
                  <option value="qanda">{t('content.forumTypeQanda')}</option>
                  <option value="single">{t('content.forumTypeSingle')}</option>
                  <option value="eachuser">{t('content.forumTypeEachuser')}</option>
                </select>
              </label>
            )}

            {isGradeCategory && (
              <label className="content-publish-field">
                <span>{t('content.categoryWeightLabel')}</span>
                <input
                  type="number"
                  className="form-input"
                  min={0}
                  max={100}
                  step="1"
                  placeholder="30"
                  value={categoryWeight}
                  disabled={isPublishing}
                  onChange={(e) => setCategoryWeight(e.target.value)}
                />
              </label>
            )}

            {isFile && (
              <>
                <label className="content-publish-field">
                  <span>{t('content.fileNameLabel')}</span>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="plantilla.py"
                    value={fileName}
                    disabled={isPublishing}
                    onChange={(e) => setFileName(e.target.value)}
                  />
                </label>
                <label className="content-publish-field">
                  <span>{t('content.fileContentLabel')}</span>
                  <textarea
                    className="grade-approval-feedback"
                    rows={6}
                    value={fileContent}
                    disabled={isPublishing}
                    onChange={(e) => setFileContent(e.target.value)}
                  />
                </label>
              </>
            )}

            {isCourseSettings && (
              <div className="content-publish-row">
                <label className="content-publish-field">
                  <span>{t('content.courseFormatLabel')}</span>
                  <select
                    className="form-input"
                    value={courseFormat}
                    disabled={isPublishing}
                    onChange={(e) =>
                      setCourseFormat(e.target.value === 'weeks' ? 'weeks' : 'topics')
                    }
                  >
                    <option value="topics">{t('content.courseFormatTopics')}</option>
                    <option value="weeks">{t('content.courseFormatWeeks')}</option>
                  </select>
                </label>
                <label className="content-publish-field">
                  <span>{t('content.courseStartDateLabel')}</span>
                  <input
                    type="datetime-local"
                    className="form-input"
                    value={courseStartDateIso}
                    disabled={isPublishing}
                    onChange={(e) => setCourseStartDateIso(e.target.value)}
                  />
                </label>
              </div>
            )}

            {!isGradeCategory && !isCourseSettings && (
            <div className="content-publish-row">
              {isSection ? (
                <label className="content-publish-field">
                  <span>{t('content.sectionModeLabel')}</span>
                  <select
                    className="form-input"
                    value={sectionMode}
                    disabled={isPublishing}
                    onChange={(e) => {
                      const nextMode = e.target.value === 'edit' ? 'edit' : 'create';
                      setSectionMode(nextMode);
                      if (nextMode === 'edit' && !sections.some((s) => s.section === section)) {
                        setSection(sections[sections.length - 1]?.section ?? 1);
                      }
                    }}
                  >
                    <option value="create">{t('content.sectionModeCreate')}</option>
                    {sections.length > 0 && (
                      <option value="edit">{t('content.sectionModeEdit')}</option>
                    )}
                  </select>
                </label>
              ) : (
                <label className="content-publish-field">
                  <span>{t('content.sectionLabel')}</span>
                  <select
                    className="form-input"
                    value={section}
                    disabled={isPublishing}
                    onChange={(e) => setSection(Number(e.target.value))}
                  >
                    {sections.map((s) => (
                      <option key={s.section} value={s.section}>
                        {s.section}. {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="content-publish-field">
                <span>{t('content.visibilityLabel')}</span>
                <select
                  className="form-input"
                  value={visible ? '1' : '0'}
                  disabled={isPublishing || (isSection && sectionMode === 'edit' && section === 0)}
                  onChange={(e) => setVisible(e.target.value === '1')}
                >
                  <option value="0">{t('content.visibilityHidden')}</option>
                  <option value="1">{t('content.visibilityVisible')}</option>
                </select>
              </label>
            </div>
            )}

            {isQuiz && (
              <>
                {!isAddingToExistingQuiz && (
                  <div className="content-publish-row">
                    <label className="content-publish-field">
                      <span>{t('content.quizAttemptsLabel')}</span>
                      <input
                        type="number"
                        className="form-input"
                        min={0}
                        max={20}
                        value={quizAttempts}
                        disabled={isPublishing}
                        onChange={(e) => setQuizAttempts(parseInt(e.target.value, 10))}
                      />
                    </label>
                    <label className="content-publish-field">
                      <span>{t('content.maxGradeLabel')}</span>
                      <input
                        type="number"
                        className="form-input"
                        min={0}
                        max={100}
                        step="0.5"
                        value={maxGrade}
                        disabled={isPublishing}
                        onChange={(e) => setMaxGrade(parseFloat(e.target.value))}
                      />
                    </label>
                  </div>
                )}
                <label className="content-publish-field">
                  <span>{t('content.giftQuestionsLabel')}</span>
                  <textarea
                    className="grade-approval-feedback"
                    rows={6}
                    value={giftText}
                    disabled={isPublishing}
                    onChange={(e) => setGiftText(e.target.value)}
                  />
                </label>
              </>
            )}

            {isSection && sectionMode === 'edit' && (
              <label className="content-publish-field">
                <span>{t('content.sectionLabel')}</span>
                <select
                  className="form-input"
                  value={section}
                  disabled={isPublishing}
                  onChange={(e) => setSection(Number(e.target.value))}
                >
                  {sections.map((s) => (
                    <option key={s.section} value={s.section}>
                      {s.section}. {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {isSection && (
              <div className="content-publish-checks">
                <label>
                  <input
                    type="checkbox"
                    checked={keepDefaultTitle}
                    disabled={isPublishing}
                    onChange={(e) => setKeepDefaultTitle(e.target.checked)}
                  />
                  <span>{t('content.keepDefaultTitle')}</span>
                </label>
              </div>
            )}

            {isAssignment && (
              <div className="content-publish-row">
                <label className="content-publish-field">
                  <span>{t('content.dueDateLabel')}</span>
                  <input
                    type="datetime-local"
                    className="form-input"
                    value={dueDateIso}
                    disabled={isPublishing}
                    onChange={(e) => setDueDateIso(e.target.value)}
                  />
                </label>

                <label className="content-publish-field">
                  <span>{t('content.maxGradeLabel')}</span>
                  <input
                    type="number"
                    className="form-input"
                    min={0}
                    max={100}
                    step="0.5"
                    value={maxGrade}
                    disabled={isPublishing}
                    onChange={(e) => setMaxGrade(parseFloat(e.target.value))}
                  />
                </label>
              </div>
            )}

            {isAssignment && (
              <div className="content-publish-checks">
                <label>
                  <input
                    type="checkbox"
                    checked={fileSub}
                    disabled={isPublishing}
                    onChange={(e) => setFileSub(e.target.checked)}
                  />
                  <span>{t('content.subFile')}</span>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={onlineTextSub}
                    disabled={isPublishing}
                    onChange={(e) => setOnlineTextSub(e.target.checked)}
                  />
                  <span>{t('content.subOnlineText')}</span>
                </label>
              </div>
            )}
          </div>

          <div className="content-publish-tabs">
            <button
              type="button"
              className={`content-publish-tab ${viewMode === 'preview' ? 'active' : ''}`}
              onClick={() => setViewMode('preview')}
            >
              {t('content.tabPreview')}
            </button>
            <button
              type="button"
              className={`content-publish-tab ${viewMode === 'html' ? 'active' : ''}`}
              onClick={() => setViewMode('html')}
            >
              {t('content.tabHtml')}
            </button>
          </div>

          {viewMode === 'preview' ? (
            <div
              className="content-publish-preview"
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          ) : (
            <div className="content-publish-editors">
              <label className="content-publish-field">
                <span>
                  {isAssignment
                    ? t('content.instructionsHtml')
                    : isSection
                      ? t('content.summaryHtml')
                      : isLabel
                        ? t('content.labelHtml')
                        : t('content.introHtml')}
                </span>
                <textarea
                  className="grade-approval-feedback"
                  rows={isAssignment ? 6 : 3}
                  value={introHtml}
                  disabled={isPublishing}
                  onChange={(e) => setIntroHtml(e.target.value)}
                />
              </label>
              {isPage && (
                <label className="content-publish-field">
                  <span>{t('content.pageHtml')}</span>
                  <textarea
                    className="grade-approval-feedback"
                    rows={6}
                    value={pageHtml}
                    disabled={isPublishing}
                    onChange={(e) => setPageHtml(e.target.value)}
                  />
                </label>
              )}
            </div>
          )}

          {!canPublishDirectly && (
            <div className="grade-approval-item-summary">{t('content.webFallbackHint')}</div>
          )}

          <div className="grade-approval-actions">
            {canPublishDirectly && (
              <button
                type="button"
                className="btn-primary"
                disabled={isPublishing || !canSubmit}
                onClick={() => onPublish(draft.id, buildEditedDraft())}
              >
                {isSection && sectionMode === 'edit'
                  ? isPublishing
                    ? t('content.savingSection')
                    : t('content.saveSectionBtn')
                  : isPublishing
                    ? t('content.publishing')
                    : t('content.publishBtn')}
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              disabled={isPublishing}
              onClick={handleCopyHtml}
            >
              {copied ? t('content.copiedHtml') : t('content.copyHtml')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={isPublishing}
              onClick={() => onCancel(draft.id)}
            >
              {t('approval.cancel')}
            </button>
          </div>
        </>
      )}
    </div>
  );
};
