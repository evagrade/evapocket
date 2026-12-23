import { describe, it, expect } from 'vitest';
import {
  auditGradebookStructure,
  parseGradebookFromRestItems,
  parseGradebookTreeHtml,
} from './GradebookAuditService';

describe('GradebookAuditService', () => {
  it('parsea el árbol HTML de Moodle y detecta tareas sueltas, pesos incorrectos y categorías vacías', () => {
    const sampleHtml = `
      <table id="grade_edit_tree_table">
        <tr class="category level1" data-category="1">
          <th class="column-name"><span class="gradeitemheader">3º ESO PIAR</span></th>
          <td class="column-range">10,00</td>
        </tr>
        <tr class="item level2" data-id="item_loose" data-parent-category="1">
          <th class="column-name"><a class="gradeitemheader">Tarea suelta en raíz</a></th>
          <td class="column-range">100,00</td>
        </tr>
        <tr class="category level2" data-category="10" data-parent-category="1">
          <th class="column-name"><span class="gradeitemheader">1ª Evaluación</span></th>
          <td><input name="weight_10" value="40" /></td>
          <td class="column-range">10,00</td>
        </tr>
        <tr class="item level3" data-id="item_1" data-parent-category="10">
          <th class="column-name"><a class="gradeitemheader">Práctica 1</a></th>
          <td class="column-range">10,00</td>
        </tr>
        <tr class="category level2" data-category="20" data-parent-category="1">
          <th class="column-name"><span class="gradeitemheader">2ª Evaluación</span></th>
          <td><input name="weight_20" value="40" /></td>
          <td class="column-range">10,00</td>
        </tr>
      </table>
    `;

    const parsed = parseGradebookTreeHtml(sampleHtml);
    expect(parsed.source).toBe('web_tree');
    expect(parsed.categories).toHaveLength(3);
    expect(parsed.items).toHaveLength(2);

    const audit = auditGradebookStructure({
      courseId: 385143,
      courseName: '3º ESO PIAR',
      structure: parsed,
    });

    expect(audit.healthy).toBe(false);
    expect(audit.totalCategories).toBe(2);
    expect(audit.uncategorizedItems).toEqual(['Tarea suelta en raíz']);

    const issueIds = audit.issues.map((i) => i.id);
    expect(issueIds).toContain('uncategorized_items');
    expect(issueIds).toContain('weights_not_100');
    expect(issueIds).toContain('mixed_scales');
    expect(issueIds).toContain('empty_categories');
  });

  it('reconstruye y audita desde REST cuando no hay categorías definidas', () => {
    const parsed = parseGradebookFromRestItems('2º ESO PIAR', [
      {
        userid: 1,
        gradeitems: [
          {
            id: 1,
            itemname: 'Actividad 1',
            itemtype: 'mod',
            graderaw: 8,
            grademax: 10,
          },
          {
            id: 2,
            itemname: 'Actividad 2',
            itemtype: 'mod',
            graderaw: 9,
            grademax: 10,
          },
        ],
      },
    ]);

    const audit = auditGradebookStructure({
      courseId: 385142,
      courseName: '2º ESO PIAR',
      structure: parsed,
    });

    expect(audit.source).toBe('rest_items');
    expect(audit.healthy).toBe(false);
    expect(audit.issues.map((i) => i.id)).toEqual(['no_categories']);
  });

  it('marca healthy=true cuando categorías, pesos y escalas son coherentes', () => {
    const sampleHtml = `
      <table id="grade_edit_tree_table">
        <tr class="category level1" data-category="1">
          <th class="column-name"><span class="gradeitemheader">Curso</span></th>
          <td class="column-range">10,00</td>
        </tr>
        <tr class="category level2" data-category="10" data-parent-category="1">
          <th class="column-name"><span class="gradeitemheader">Prácticas</span></th>
          <td><input name="weight_10" value="60" /></td>
          <td class="column-range">10,00</td>
        </tr>
        <tr class="item level3" data-id="i1" data-parent-category="10">
          <th class="column-name"><a class="gradeitemheader">Act 1</a></th>
          <td class="column-range">10,00</td>
        </tr>
        <tr class="category level2" data-category="20" data-parent-category="1">
          <th class="column-name"><span class="gradeitemheader">Proyectos</span></th>
          <td><input name="weight_20" value="40" /></td>
          <td class="column-range">10,00</td>
        </tr>
        <tr class="item level3" data-id="i2" data-parent-category="20">
          <th class="column-name"><a class="gradeitemheader">Proyecto 1</a></th>
          <td class="column-range">10,00</td>
        </tr>
      </table>
    `;

    const audit = auditGradebookStructure({
      courseId: 385143,
      courseName: '3º ESO PIAR',
      structure: parseGradebookTreeHtml(sampleHtml),
    });

    expect(audit.healthy).toBe(true);
    expect(audit.issues).toHaveLength(0);
  });

  it('parsea jerarquía Moodle 4.x (catlevel1..3, category_ prefix y data-aggregation)', () => {
    const moodle4Html = `
      <table id="grade_edit_tree_table">
        <tr class="category catlevel1" data-category="462469" data-aggregation="10">
          <th class="column-name"><span class="gradeitemheader">TRDR 1º ESO</span></th>
        </tr>
        <tr class="category catlevel2" data-category="462495" data-parent-category="category_462469" data-aggregation="10">
          <th class="column-name"><span class="gradeitemheader">1ª Evaluación</span></th>
          <td><input name="weight_462495" value="33,33" /></td>
        </tr>
        <tr class="category catlevel3" data-category="462498" data-parent-category="category_462495" data-aggregation="13">
          <th class="column-name"><span class="gradeitemheader">Retos y SdA (90%)</span></th>
          <td><input name="weight_462498" value="90" /></td>
        </tr>
        <tr class="item catlevel4" data-id="2270541" data-parent-category="category_462498">
          <th class="column-name"><a class="gradeitemheader">Actividad 1</a></th>
          <td class="column-range">10,00</td>
        </tr>
      </table>
    `;

    const parsed = parseGradebookTreeHtml(moodle4Html);
    expect(parsed.categories).toHaveLength(3);
    expect(parsed.categories[0]).toMatchObject({
      id: '462469',
      depth: 0,
      aggregation: 'Media ponderada',
      isCourseRoot: true,
    });
    expect(parsed.categories[1]).toMatchObject({
      id: '462495',
      parentId: '462469',
      depth: 1,
      weight: 33.33,
      aggregation: 'Media ponderada',
    });
    expect(parsed.categories[2]).toMatchObject({
      id: '462498',
      parentId: '462495',
      depth: 2,
      weight: 90,
      aggregation: 'Natural (Suma)',
    });
    expect(parsed.items[0].parentCategoryId).toBe('462498');
  });

  it('extrae ID propio desde category.php?id=, usa data-category como padre, captura gradeItemId y elimina nombres duplicados', () => {
    const aulesHtml = `
      <table id="grade_edit_tree_table">
        <tr class="category" data-category="category_462469" data-aggregation="10">
          <th class="column-name"><span class="gradeitemheader">TRDR</span><a href="category.php?courseid=385141&amp;id=462469">Editar</a></th>
        </tr>
        <tr class="category" data-category="category_462469" data-aggregation="10">
          <th class="column-name">
            <span class="gradeitemheader">1ª Evaluación 1ª Evaluación</span>
            <a href="category.php?courseid=385141&amp;id=462495">Editar</a>
          </th>
          <td><input name="weight_9001" value="33,33" /></td>
        </tr>
        <tr class="category" data-category="category_462495" data-aggregation="13">
          <th class="column-name">
            <span class="gradeitemheader">Retos (90%) Retos (90%)</span>
            <a href="category.php?courseid=385141&amp;id=462498">Editar</a>
          </th>
          <td><input name="weight_9002" value="90" /></td>
        </tr>
      </table>
    `;

    const parsed = parseGradebookTreeHtml(aulesHtml);
    expect(parsed.categories.map((c) => ({
      id: c.id,
      gradeItemId: c.gradeItemId,
      name: c.name,
      parentId: c.parentId,
      depth: c.depth,
    }))).toEqual([
      { id: '462469', gradeItemId: undefined, name: 'TRDR', parentId: null, depth: 0 },
      { id: '462495', gradeItemId: '9001', name: '1ª Evaluación', parentId: '462469', depth: 1 },
      { id: '462498', gradeItemId: '9002', name: 'Retos (90%)', parentId: '462495', depth: 2 },
    ]);
  });
});
