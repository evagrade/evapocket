import type { TranslationKey } from '../i18n/translations/es';
import { es } from '../i18n/translations/es';

export type QuickActionCategory = 'planning' | 'tracking' | 'grading' | 'drafts';

export interface QuickAction {
  id: string;
  label: string;
  prompt: string;
  category: QuickActionCategory;
  mode: 'send' | 'prefill';
}

type TranslateFn = (key: TranslationKey) => string;

const defaultT: TranslateFn = (key) => es[key];

/**
 * Barra minimalista de chips encima del input:
 * - Un único botón principal "Revisar curso" (o "Revisar cursos" en Todos)
 *   que analiza el estado real a 0 tokens y propone botones contextuales.
 * - El chip "Borradores (N)" aparece únicamente cuando hay borradores locales sin publicar.
 */
export function getQuickChips(
  hasActiveCourse: boolean,
  t: TranslateFn = defaultT,
  pendingDraftsCount = 0
): QuickAction[] {
  const draftsChip: QuickAction | null =
    pendingDraftsCount > 0
      ? {
          id: hasActiveCourse ? 'drafts_list' : 'drafts_list_all',
          label: `${t('quick.drafts')} (${pendingDraftsCount})`,
          prompt: 'Quiero revisar y publicar en Moodle los borradores de calificación pendientes.',
          category: 'drafts',
          mode: 'send',
        }
      : null;

  const reviewChip: QuickAction = hasActiveCourse
    ? {
        id: 'review_course',
        label: t('quick.reviewCourse'),
        prompt: 'Revisa este curso y sugiéreme los siguientes pasos.',
        category: 'tracking',
        mode: 'send',
      }
    : {
        id: 'review_all_courses',
        label: t('quick.reviewAllCourses'),
        prompt: 'Revisa mis cursos habilitados y sugiéreme los siguientes pasos.',
        category: 'tracking',
        mode: 'send',
      };

  return [reviewChip, ...(draftsChip ? [draftsChip] : [])];
}
