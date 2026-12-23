import type {
  GradebookExplorerAttachment,
  GradebookExplorerCategory,
  GradebookExplorerStudentItem,
} from '../../types/conversation';
import type { MoodleEnrolledUser, MoodleGradeItem, MoodleUserGrades } from '../../types/moodle';
import type { ParsedGradebookCategory } from './GradebookAuditService';

type ExtendedGradeItem = MoodleGradeItem & {
  categoryid?: number;
  iteminstance?: number;
};

function toScoreOn10(raw: number | null | undefined, max: number | null | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const maxVal = typeof max === 'number' && max > 0 ? max : 10;
  return Math.round((raw / maxVal) * 100) / 10;
}

function cleanCategoryName(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw || '')
    .replace(/^Total de la categor[ií]a\s*/i, '')
    .replace(/^Total de la categoria\s*/i, '')
    .replace(/^Category total\s*/i, '')
    .replace(/^Total del curs[oo]?\s*/i, '')
    .trim();
  return cleaned || fallback;
}

/**
 * Construye los datos estructurados del explorador interactivo de notas por
 * categoría/subcategoría y alumno a partir de `gradereport_user_get_grade_items`.
 */
export function buildGradebookExplorer(params: {
  courseId: number;
  courseName: string;
  usergrades: MoodleUserGrades[];
  enrolledStudents?: MoodleEnrolledUser[];
  /** Árbol jerárquico real obtenido de `/grade/edit/tree/index.php` (nombres, niveles, pesos y agregación). */
  treeCategories?: ParsedGradebookCategory[];
}): GradebookExplorerAttachment {
  const { courseId, courseName, usergrades, enrolledStudents, treeCategories } = params;

  const studentIdSet =
    enrolledStudents && enrolledStudents.length > 0
      ? new Set(enrolledStudents.map((u) => u.id))
      : null;

  const filteredUsers = studentIdSet
    ? usergrades.filter((u) => studentIdSet.has(u.userid))
    : usergrades;

  // Descubrir categorías respetando el orden jerárquico del árbol HTML si está disponible
  const categoryOrder: Array<{
    id: string;
    rawCatKey: string;
    gradeItemId?: string;
    name: string;
    depth: number;
    parentId: string | null;
    aggregation?: string;
    weight?: number | null;
    isCourseTotal?: boolean;
  }> = [];
  const seenCatIds = new Set<string>();
  const seenGradeItemIds = new Set<string>();

  const firstWithItems = filteredUsers.find(
    (u) => Array.isArray(u.gradeitems) && u.gradeitems.length > 0
  );
  const templateItems = (firstWithItems?.gradeitems || []) as ExtendedGradeItem[];

  const rootTreeCat = treeCategories?.find((c) => c.isCourseRoot) || null;
  const treeCatById = new Map<string, ParsedGradebookCategory>(
    (treeCategories || []).map((c) => [String(c.id), c])
  );
  const treeCatByGradeItemId = new Map<string, ParsedGradebookCategory>(
    (treeCategories || [])
      .filter((c) => Boolean(c.gradeItemId))
      .map((c) => [String(c.gradeItemId), c])
  );

  // Siempre incluimos el Total del curso primero (nivel 0)
  categoryOrder.push({
    id: 'course_total',
    rawCatKey: 'course_total',
    name: 'Total del curso',
    depth: 0,
    parentId: null,
    ...(rootTreeCat?.aggregation ? { aggregation: rootTreeCat.aggregation } : {}),
    isCourseTotal: true,
  });
  seenCatIds.add('course_total');

  // Si tenemos árbol HTML real, respetamos su orden jerárquico exacto (padres seguidos de hijos)
  if (treeCategories && treeCategories.length > 0) {
    for (const tc of treeCategories) {
      if (tc.isCourseRoot) continue;
      const key = String(tc.id);
      const id = `cat_${key}`;
      if (seenCatIds.has(id)) continue;
      seenCatIds.add(id);
      if (tc.gradeItemId) seenGradeItemIds.add(String(tc.gradeItemId));
      categoryOrder.push({
        id,
        rawCatKey: key,
        ...(tc.gradeItemId ? { gradeItemId: String(tc.gradeItemId) } : {}),
        name: tc.name,
        depth: Math.max(1, tc.depth),
        parentId:
          tc.parentId && tc.parentId !== rootTreeCat?.id
            ? `cat_${tc.parentId}`
            : 'course_total',
        ...(tc.aggregation ? { aggregation: tc.aggregation } : {}),
        ...(tc.weight !== undefined ? { weight: tc.weight } : {}),
      });
    }
  }

  // Añadir cualquier categoría de REST que no apareciera en el árbol HTML (evitando duplicar por gradeItemId)
  let unnamedIdx = 0;
  for (const gi of templateItems) {
    if (gi.itemtype === 'category') {
      const key = String(gi.iteminstance ?? gi.categoryid ?? gi.id);
      const giIdStr = String(gi.id);
      const id = `cat_${key}`;
      if (seenCatIds.has(id) || seenGradeItemIds.has(giIdStr)) continue;
      seenCatIds.add(id);
      seenGradeItemIds.add(giIdStr);
      const tc =
        treeCatById.get(key) ||
        treeCatByGradeItemId.get(giIdStr) ||
        (gi.categoryid !== undefined ? treeCatById.get(String(gi.categoryid)) : undefined);
      const rawLabel = cleanCategoryName(tc?.name || gi.itemname, '');
      const finalName = rawLabel || `Categoría ${++unnamedIdx}`;
      categoryOrder.push({
        id,
        rawCatKey: key,
        gradeItemId: giIdStr,
        name: finalName,
        depth: tc ? Math.max(1, tc.depth) : 1,
        parentId:
          tc?.parentId && tc.parentId !== rootTreeCat?.id
            ? `cat_${tc.parentId}`
            : 'course_total',
        ...(tc?.aggregation ? { aggregation: tc.aggregation } : {}),
        ...(tc?.weight !== undefined ? { weight: tc.weight } : {}),
      });
    }
  }

  const categories: GradebookExplorerCategory[] = categoryOrder.map((catDef) => {
    const students: GradebookExplorerStudentItem[] = [];

    for (const ug of filteredUsers) {
      const items = (ug.gradeitems || []) as ExtendedGradeItem[];
      const studentName = ug.userfullname?.trim() || `Alumno ${ug.userid}`;

      if (catDef.isCourseTotal) {
        const courseTotalItem = items.find((gi) => gi.itemtype === 'course');
        const leafItems = items
          .filter((gi) => gi.itemtype === 'mod' || gi.itemtype === 'manual')
          .map((gi) => ({
            id: gi.id,
            name: (gi.itemname || `Ítem ${gi.id}`).trim(),
            grade: typeof gi.graderaw === 'number' ? Math.round(gi.graderaw * 100) / 100 : null,
            maxGrade: typeof gi.grademax === 'number' && gi.grademax > 0 ? gi.grademax : 10,
            scoreOn10: toScoreOn10(gi.graderaw, gi.grademax),
          }));

        let scoreOn10 = courseTotalItem
          ? toScoreOn10(courseTotalItem.graderaw, courseTotalItem.grademax)
          : null;
        if (scoreOn10 === null) {
          const gradedLeaves = leafItems.filter((li) => li.scoreOn10 !== null);
          if (gradedLeaves.length > 0) {
            const avg =
              gradedLeaves.reduce((acc, li) => acc + (li.scoreOn10 ?? 0), 0) / gradedLeaves.length;
            scoreOn10 = Math.round(avg * 10) / 10;
          }
        }

        students.push({
          userId: ug.userid,
          studentName,
          scoreOn10,
          items: leafItems,
        });
      } else {
        const catTotalItem = items.find(
          (gi) =>
            gi.itemtype === 'category' &&
            (String(gi.iteminstance ?? '') === catDef.rawCatKey ||
              String(gi.categoryid ?? '') === catDef.rawCatKey ||
              String(gi.id) === catDef.rawCatKey ||
              (catDef.gradeItemId !== undefined && String(gi.id) === catDef.gradeItemId))
        );

        // Si es una categoría padre con subcategorías, también incluimos sus subcategorías en el desglose
        const childCatDefs = categoryOrder.filter((c) => c.parentId === catDef.id);
        const childCatKeys = new Set(childCatDefs.map((c) => c.rawCatKey));

        const matchingLeaves = items
          .filter(
            (gi) =>
              (gi.itemtype === 'mod' || gi.itemtype === 'manual') &&
              gi.categoryid !== undefined &&
              (String(gi.categoryid) === catDef.rawCatKey || childCatKeys.has(String(gi.categoryid)))
          )
          .map((gi) => ({
            id: gi.id,
            name: (gi.itemname || `Ítem ${gi.id}`).trim(),
            grade: typeof gi.graderaw === 'number' ? Math.round(gi.graderaw * 100) / 100 : null,
            maxGrade: typeof gi.grademax === 'number' && gi.grademax > 0 ? gi.grademax : 10,
            scoreOn10: toScoreOn10(gi.graderaw, gi.grademax),
          }));

        let scoreOn10 = catTotalItem
          ? toScoreOn10(catTotalItem.graderaw, catTotalItem.grademax)
          : null;
        if (scoreOn10 === null && matchingLeaves.length > 0) {
          const gradedLeaves = matchingLeaves.filter((li) => li.scoreOn10 !== null);
          if (gradedLeaves.length > 0) {
            const avg =
              gradedLeaves.reduce((acc, li) => acc + (li.scoreOn10 ?? 0), 0) /
              gradedLeaves.length;
            scoreOn10 = Math.round(avg * 10) / 10;
          }
        }

        students.push({
          userId: ug.userid,
          studentName,
          scoreOn10,
          items: matchingLeaves,
        });
      }
    }

    const gradedScores = students
      .map((s) => s.scoreOn10)
      .filter((v): v is number => v !== null);
    const averageOn10 =
      gradedScores.length > 0
        ? Math.round((gradedScores.reduce((a, b) => a + b, 0) / gradedScores.length) * 10) / 10
        : null;
    const passedCount = gradedScores.filter((v) => v >= 5).length;
    const atRiskCount = gradedScores.filter((v) => v < 5).length;
    const passRatePct =
      gradedScores.length > 0 ? Math.round((passedCount / gradedScores.length) * 100) : null;

    return {
      id: catDef.id,
      name: catDef.name,
      depth: catDef.depth,
      parentId: catDef.parentId,
      ...(catDef.aggregation ? { aggregation: catDef.aggregation } : {}),
      ...(catDef.weight !== undefined ? { weight: catDef.weight } : {}),
      ...(catDef.isCourseTotal ? { isCourseTotal: true } : {}),
      averageOn10,
      passRatePct,
      gradedStudentsCount: gradedScores.length,
      atRiskCount,
      students,
    };
  });

  return {
    courseId,
    courseName,
    totalStudents: filteredUsers.length,
    categories,
  };
}
