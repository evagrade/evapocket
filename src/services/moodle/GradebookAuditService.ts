import type {
  GradebookAuditAttachment,
  GradebookAuditCategoryNode,
  GradebookAuditIssue,
} from '../../types/conversation';
import type { MoodleGradeItem, MoodleUserGrades } from '../../types/moodle';

export interface ParsedGradebookCategory {
  id: string;
  /** ID del `grade_item` asociado al total de la categoría (p. ej. de `weight_<id>`), útil para cruzar con REST. */
  gradeItemId?: string;
  name: string;
  parentId: string | null;
  depth: number;
  aggregation?: string;
  weight?: number | null;
  maxGrade?: number | null;
  isCourseRoot?: boolean;
}

export interface ParsedGradebookItem {
  id: string;
  name: string;
  parentCategoryId: string | null;
  weight?: number | null;
  maxGrade?: number | null;
  isExtraCredit?: boolean;
}

export interface ParsedGradebookStructure {
  source: 'web_tree' | 'rest_items';
  categories: ParsedGradebookCategory[];
  items: ParsedGradebookItem[];
}

function stripTags(html: string): string {
  return html
    .replace(/<(?:span|label|div)[^>]*class=["'][^"']*(?:sr-only|accesshide|visually-hidden)[^"']*["'][^>]*>[\s\S]*?<\/(?:span|label|div)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#039;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

const MOODLE_AGGREGATION_LABELS: Record<string, string> = {
  '0': 'Media de calificaciones',
  '2': 'Mediana',
  '4': 'Nota más baja',
  '6': 'Nota más alta',
  '8': 'Moda',
  '10': 'Media ponderada',
  '11': 'Media ponderada simple',
  '12': 'Media con crédito extra',
  '13': 'Natural (Suma)',
};

export function formatMoodleAggregation(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (MOODLE_AGGREGATION_LABELS[trimmed]) return MOODLE_AGGREGATION_LABELS[trimmed];
  if (/natural|suma de calificaciones|suma de qualificacions/i.test(trimmed)) {
    return 'Natural (Suma)';
  }
  if (/simple\s+weighted|ponderada\s+simple/i.test(trimmed)) {
    return 'Media ponderada simple';
  }
  if (/weighted|ponderada/i.test(trimmed)) {
    return 'Media ponderada';
  }
  if (/mean|media|mitjana/i.test(trimmed)) {
    return 'Media de calificaciones';
  }
  return trimmed;
}

function normalizeCategoryId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^category_/i, '').replace(/^cat_/i, '').replace(/^c(?=\d+$)/i, '');
  return cleaned || null;
}

function cleanMoodleTreeName(raw: string): string {
  let cleaned = raw
    .replace(/^Categor[ií]a\s+/i, '')
    .replace(/^Seleccionar\s+/i, '')
    .replace(/\b(Editar|Mover|Acciones|Mostrar más|Ocultar)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Moodle 4.x a veces duplica el texto (título + sr-only/aria-label adyacente)
  const dupMatch = cleaned.match(/^(.{3,}?)\s+\1$/i);
  if (dupMatch) {
    cleaned = dupMatch[1].trim();
  }
  return cleaned;
}
function parseLocaleNumber(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, '').replace('%', '').replace(',', '.');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Parsea la tabla HTML del árbol de calificaciones de Moodle (`/grade/edit/tree/index.php`).
 * Soporta tanto Moodle 3.x como Moodle 4.x/Aules (`catlevel1..N`, `data-aggregation`,
 * `data-category`, `data-parent-category`, `id="c..."` y filas `bagg` de totales).
 */
export function parseGradebookTreeHtml(html: string): ParsedGradebookStructure {
  const categories: ParsedGradebookCategory[] = [];
  const items: ParsedGradebookItem[] = [];
  const categoryById = new Map<string, ParsedGradebookCategory>();

  const rowRegex = /<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi;
  let match: RegExpExecArray | null;
  const categoryStack: Array<{ id: string; depth: number }> = [];

  while ((match = rowRegex.exec(html)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const classMatch = attrs.match(/class=["']([^"']+)["']/i);
    const classes = classMatch ? classMatch[1] : '';
    const idMatch = attrs.match(/data-id=["']([^"']+)["']/i) || attrs.match(/\bid=["']([^"']+)["']/i);
    const rowId = idMatch ? idMatch[1] : `row_${categories.length + items.length + 1}`;
    // En Moodle 4.x, `category.php?...id=462495` o `id="c462495"` es el ID propio de la categoría,
    // mientras que `data-category` en filas hijas suele indicar la categoría PADRE.
    const ownCatFromLink =
      inner.match(/category\.php\?[^"']*?(?:\?|&amp;|&)id=(\d+)/i)?.[1] ||
      attrs.match(/data-categoryid=["']([^"']+)["']/i)?.[1] ||
      attrs.match(/\bid=["'](?:c|cat_|category_)(\d+)["']/i)?.[1];
    const rawDataCategory = attrs.match(/data-category=["']([^"']+)["']/i)?.[1];
    const dataCategoryId = normalizeCategoryId(rawDataCategory);
    const ownCategoryId = normalizeCategoryId(ownCatFromLink) || dataCategoryId;
    const rawParentAttr = attrs.match(/data-parent-category=["']([^"']+)["']/i)?.[1];
    const explicitParentId = normalizeCategoryId(rawParentAttr);
    // Si la fila tiene su propio ID por enlace/id y además un data-category distinto, data-category es el padre
    const dataParentId =
      explicitParentId ||
      (ownCatFromLink && dataCategoryId && dataCategoryId !== ownCategoryId ? dataCategoryId : null);
    const dataAggAttr = attrs.match(/data-aggregation=["']([^"']+)["']/i)?.[1];

    // Filas de total de categoría (bagg / categorytotal): aprovechar para extraer agregación si faltaba
    if (/\bbagg\b|\bcategorytotal\b/i.test(classes)) {
      const aggFromTotal = formatMoodleAggregation(
        dataAggAttr ||
          inner.match(
            /(Suma de calificaciones|Suma de qualificacions|Natural|Media ponderada simple de calificaciones|Mitjana ponderada simple|Media ponderada de calificaciones|Mitjana ponderada|Media de calificaciones|Simple weighted mean|Weighted mean|Mean of grades)/i
          )?.[1]
      );
      const targetCatId = ownCategoryId || dataParentId || categoryStack.at(-1)?.id;
      if (aggFromTotal && targetCatId) {
        const targetCat = categoryById.get(targetCatId);
        if (targetCat && !targetCat.aggregation) {
          targetCat.aggregation = aggFromTotal;
        }
      }
      continue;
    }

    if (/\bspacer\b/i.test(classes)) {
      continue;
    }

    const levelMatch = classes.match(/\b(?:cat)?level(\d+)\b/i);
    const depth = levelMatch ? Math.max(0, Number(levelMatch[1]) - 1) : 0;

    const isCategoryRow = /\bcategory\b/i.test(classes) && !/\bitem\b/i.test(classes);
    const isItemRow = /\bitem\b/i.test(classes);

    if (!isCategoryRow && !isItemRow) continue;

    // Nombre del ítem o categoría (priorizando el elemento gradeitemheader / enlace / heading)
    const specificHeaderMatch =
      inner.match(/<(?:a|span|h4|h3)[^>]*class=["'][^"']*gradeitemheader[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|span|h4|h3)>/i) ||
      inner.match(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/i) ||
      inner.match(/<(?:th|td)[^>]*class=["'][^"']*(?:column-name|name)[^"']*["'][^>]*>([\s\S]*?)<\/(?:th|td)>/i);
    const rawName = specificHeaderMatch
      ? stripTags(specificHeaderMatch[1])
      : stripTags(inner.slice(0, 200));
    const name = cleanMoodleTreeName(rawName);
    if (!name) continue;

    // Peso (input weight_XX o celda weight)
    const weightInputMatch = inner.match(
      /<input[^>]*name=["']weight_(\d+)["'][^>]*value=["']([^"']*)["']/i
    );
    const gradeItemIdFromWeight = weightInputMatch?.[1];
    const weight = weightInputMatch ? parseLocaleNumber(weightInputMatch[2]) : null;

    // Nota máxima (celda range / c2)
    const rangeCellMatch = inner.match(
      /<td[^>]*class=["'][^"']*column-range[^"']*["'][^>]*>([\s\S]*?)<\/td>/i
    );
    const maxGrade = rangeCellMatch ? parseLocaleNumber(stripTags(rangeCellMatch[1])) : null;

    if (isCategoryRow) {
      const catId = ownCategoryId || normalizeCategoryId(rowId) || rowId;
      while (categoryStack.length > 0 && categoryStack[categoryStack.length - 1].depth >= depth) {
        categoryStack.pop();
      }
      const parentId =
        dataParentId && dataParentId !== catId
          ? dataParentId
          : categoryStack.length > 0
            ? categoryStack[categoryStack.length - 1].id
            : null;
      const isCourseRoot = categories.length === 0 && (depth === 0 || parentId === null);

      const aggMatch =
        dataAggAttr ||
        inner.match(
          /(Suma de calificaciones|Suma de qualificacions|Natural|Media ponderada simple de calificaciones|Mitjana ponderada simple|Media ponderada de calificaciones|Mitjana ponderada|Media de calificaciones|Simple weighted mean|Weighted mean|Mean of grades)/i
        )?.[1];
      const aggregation = formatMoodleAggregation(aggMatch);

      // Calcular profundidad real desde parentId si está disponible (más fiable que clases CSS)
      const parentNode = parentId ? categoryById.get(parentId) : undefined;
      const resolvedDepth = isCourseRoot
        ? 0
        : parentNode
          ? parentNode.depth + 1
          : Math.max(1, depth);

      const catNode: ParsedGradebookCategory = {
        id: catId,
        ...(gradeItemIdFromWeight ? { gradeItemId: gradeItemIdFromWeight } : {}),
        name,
        parentId,
        depth: resolvedDepth,
        ...(aggregation ? { aggregation } : {}),
        weight,
        maxGrade,
        isCourseRoot,
      };
      categories.push(catNode);
      categoryById.set(catId, catNode);
      categoryStack.push({ id: catId, depth: resolvedDepth });
    } else if (isItemRow) {
      const parentId =
        dataParentId ||
        (categoryStack.length > 0 ? categoryStack[categoryStack.length - 1].id : null);
      const isExtraCredit =
        /extra\s*credit|cr[eé]dito\s*extra|cr[eè]dit\s*extra/i.test(inner) ||
        /\bextracredit\b/i.test(classes);

      items.push({
        id: rowId,
        name,
        parentCategoryId: parentId,
        weight,
        maxGrade,
        isExtraCredit,
      });
    }
  }

  return { source: 'web_tree', categories, items };
}

/**
 * Fallback 100% REST: reconstruye una aproximación del árbol del libro de calificaciones
 * a partir de `gradereport_user_get_grade_items`.
 */
export function parseGradebookFromRestItems(
  courseName: string,
  usergrades: MoodleUserGrades[]
): ParsedGradebookStructure {
  const firstUser = usergrades.find((u) => Array.isArray(u.gradeitems) && u.gradeitems.length > 0);
  const rawItems: Array<MoodleGradeItem & { categoryid?: number; weightraw?: number | null }> =
    (firstUser?.gradeitems as Array<
      MoodleGradeItem & { categoryid?: number; weightraw?: number | null }
    >) || [];

  const rootId = 'course_root';
  const categories: ParsedGradebookCategory[] = [
    {
      id: rootId,
      name: courseName || 'Curso',
      parentId: null,
      depth: 0,
      isCourseRoot: true,
    },
  ];
  const items: ParsedGradebookItem[] = [];

  const categoryItems = rawItems.filter((gi) => gi.itemtype === 'category');
  const categoryIdSet = new Set<string>();

  for (const cat of categoryItems) {
    const cid = String(cat.categoryid ?? cat.id);
    if (categoryIdSet.has(cid)) continue;
    categoryIdSet.add(cid);
    const weight =
      typeof cat.weightraw === 'number' && Number.isFinite(cat.weightraw)
        ? Math.round(cat.weightraw * 1000) / 10
        : null;
    categories.push({
      id: cid,
      name: (cat.itemname || `Categoría ${cid}`).trim(),
      parentId: rootId,
      depth: 1,
      weight,
      maxGrade: typeof cat.grademax === 'number' ? cat.grademax : null,
    });
  }

  for (const gi of rawItems) {
    if (gi.itemtype !== 'mod' && gi.itemtype !== 'manual') continue;
    const rawCatId = gi.categoryid !== undefined ? String(gi.categoryid) : null;
    const parentCategoryId = rawCatId && categoryIdSet.has(rawCatId) ? rawCatId : rootId;
    const weight =
      typeof gi.weightraw === 'number' && Number.isFinite(gi.weightraw)
        ? Math.round(gi.weightraw * 1000) / 10
        : null;
    items.push({
      id: String(gi.id),
      name: (gi.itemname || `Ítem ${gi.id}`).trim(),
      parentCategoryId,
      weight,
      maxGrade: typeof gi.grademax === 'number' ? gi.grademax : null,
    });
  }

  return { source: 'rest_items', categories, items };
}

/**
 * Audita la estructura del libro de calificaciones y genera diagnóstico + acciones sugeridas.
 */
export function auditGradebookStructure(params: {
  courseId: number;
  courseName: string;
  structure: ParsedGradebookStructure;
}): GradebookAuditAttachment {
  const { courseId, courseName, structure } = params;
  const { categories, items, source } = structure;

  const rootCat = categories.find((c) => c.isCourseRoot) || categories[0] || null;
  const rootId = rootCat?.id ?? null;
  const nonRootCategories = categories.filter((c) => c.id !== rootId);

  const itemsByCategory = new Map<string, ParsedGradebookItem[]>();
  for (const item of items) {
    const pid = item.parentCategoryId ?? rootId ?? '__root__';
    const list = itemsByCategory.get(pid) || [];
    list.push(item);
    itemsByCategory.set(pid, list);
  }

  const rootDirectItems = rootId ? itemsByCategory.get(rootId) || [] : items;
  const uncategorizedItems =
    nonRootCategories.length > 0 ? rootDirectItems.map((i) => i.name) : [];

  const issues: GradebookAuditIssue[] = [];

  // 1. Sin categorías de evaluación
  if (nonRootCategories.length === 0 && items.length > 0) {
    issues.push({
      id: 'no_categories',
      severity: 'warning',
      title: 'Sin categorías de evaluación',
      detail: `Las ${items.length} tareas calificables están sueltas en la raíz del curso. Conviene agruparlas por evaluación o criterio.`,
      suggestedActionLabel: '🗺️ Diseñar categorías de evaluación',
      suggestedActionPrompt:
        'Ayúdame a diseñar las categorías y pesos del libro de calificaciones de este curso (puedo adjuntar la programación con 📎): ',
    });
  }

  // 2. Tareas sueltas en la raíz habiendo categorías
  if (uncategorizedItems.length > 0) {
    const preview = uncategorizedItems.slice(0, 4).join(', ');
    const extra = uncategorizedItems.length > 4 ? ` y ${uncategorizedItems.length - 4} más` : '';
    issues.push({
      id: 'uncategorized_items',
      severity: 'warning',
      title: `${uncategorizedItems.length} tarea${uncategorizedItems.length === 1 ? '' : 's'} fuera de categoría`,
      detail: `En la raíz del curso: ${preview}${extra}.`,
      suggestedActionLabel: '📂 Proponer reubicación',
      suggestedActionPrompt: `Revisa estas tareas sueltas en la raíz del libro de calificaciones (${preview}${extra}) y propón en qué categoría existente debería ir cada una.`,
    });
  }

  // 3. Pesos inconsistentes entre subcategorías directas de la raíz
  const topLevelSubcats = nonRootCategories.filter((c) => c.parentId === rootId);
  const weightedSubcats = topLevelSubcats.filter(
    (c) => typeof c.weight === 'number' && c.weight > 0
  );
  if (weightedSubcats.length >= 2 && weightedSubcats.length === topLevelSubcats.length) {
    const sum = weightedSubcats.reduce((acc, c) => acc + (c.weight ?? 0), 0);
    if (Math.abs(sum - 100) > 0.5) {
      issues.push({
        id: 'weights_not_100',
        severity: 'error',
        title: `Los pesos principales suman ${Math.round(sum * 10) / 10} %`,
        detail: `Las categorías principales (${weightedSubcats.map((c) => `${c.name}: ${c.weight}%`).join(', ')}) deberían sumar 100 %.`,
      });
    }
  }

  // 4. Escalas máximas mezcladas (p. ej. 10 y 100)
  const distinctMaxGrades = Array.from(
    new Set(
      items
        .map((i) => i.maxGrade)
        .filter((g): g is number => typeof g === 'number' && g > 0)
        .map((g) => Math.round(g * 100) / 100)
    )
  ).sort((a, b) => a - b);

  if (distinctMaxGrades.length > 1) {
    issues.push({
      id: 'mixed_scales',
      severity: 'warning',
      title: 'Escalas máximas mezcladas',
      detail: `Hay tareas puntuadas sobre ${distinctMaxGrades.join(' y ')}. Verifica el método de agregación para que no distorsione la media.`,
    });
  }

  // 5. Categorías vacías (sin ítems directos ni subcategorías)
  const parentIdsWithChildren = new Set(
    nonRootCategories.map((c) => c.parentId).filter((id): id is string => Boolean(id))
  );
  const emptyCategories = nonRootCategories.filter(
    (c) => (itemsByCategory.get(c.id)?.length ?? 0) === 0 && !parentIdsWithChildren.has(c.id)
  );
  if (emptyCategories.length > 0) {
    issues.push({
      id: 'empty_categories',
      severity: 'info',
      title: `${emptyCategories.length} categoría${emptyCategories.length === 1 ? '' : 's'} vacía${emptyCategories.length === 1 ? '' : 's'}`,
      detail: emptyCategories.map((c) => c.name).join(', '),
    });
  }

  const categoryNodes: GradebookAuditCategoryNode[] = categories.map((c) => ({
    id: c.id,
    name: c.name,
    depth: c.depth,
    ...(c.aggregation ? { aggregation: c.aggregation } : {}),
    ...(c.weight !== undefined ? { weight: c.weight } : {}),
    ...(c.maxGrade !== undefined ? { maxGrade: c.maxGrade } : {}),
    itemCount: itemsByCategory.get(c.id)?.length ?? 0,
    ...(c.isCourseRoot ? { isCourseRoot: true } : {}),
  }));

  return {
    courseId,
    courseName,
    source,
    totalItems: items.length,
    totalCategories: nonRootCategories.length,
    uncategorizedItems,
    categories: categoryNodes,
    issues,
    healthy: issues.filter((i) => i.severity !== 'info').length === 0,
  };
}
