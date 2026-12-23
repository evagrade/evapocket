import { describe, it, expect } from 'vitest';
import type { MoodleAssignment, MoodleSubmission } from '../../types/moodle';
import { createDefaultFormatRegistry } from './FormatRegistry';
import { assessTaskFeasibility } from './TaskFeasibilityChecker';

function makeAssignment(overrides: Partial<MoodleAssignment> = {}): MoodleAssignment {
  return {
    id: 1,
    cmid: 10,
    course: 100,
    name: 'Tarea de prueba',
    nosubmissions: 0,
    duedate: 0,
    cutoffdate: 0,
    gradingduedate: 0,
    grade: 10,
    ...overrides,
  };
}

function makeFileSubmission(
  userid: number,
  files: Array<{ filename: string; mimetype?: string; filesize?: number }>
): MoodleSubmission {
  return {
    id: userid,
    userid,
    attemptnumber: 0,
    timecreated: 0,
    timemodified: 100,
    status: 'submitted',
    groupid: 0,
    plugins: [
      {
        type: 'file',
        name: 'Archivos enviados',
        fileareas: [
          {
            area: 'submission_files',
            files: files.map((f) => ({
              filename: f.filename,
              filepath: '/',
              filesize: f.filesize ?? 1024,
              fileurl: `https://moodle.test/${f.filename}`,
              timemodified: 100,
              mimetype: f.mimetype,
            })),
          },
        ],
      },
    ],
  };
}

describe('TaskFeasibilityChecker', () => {
  it('devuelve supported sin avisos para tareas de código o texto compatibles', () => {
    const assignment = makeAssignment({
      configs: [
        { plugin: 'file', subtype: 'assignsubmission', name: 'enabled', value: '1' },
        { plugin: 'file', subtype: 'assignsubmission', name: 'filetypeslist', value: '.py,.txt' },
      ],
    });
    const submissions = [
      makeFileSubmission(1, [{ filename: 'practica.py', mimetype: 'text/x-python' }]),
    ];

    const report = assessTaskFeasibility(assignment, submissions);
    expect(report.level).toBe('supported');
    expect(report.issues).toHaveLength(0);
    expect(report.warningMessage).toBeUndefined();
    expect(report.stats.supportedCount).toBe(1);
  });

  it('detecta tareas configuradas para AutoCAD (.dwg/.dxf) como unsupported', () => {
    const assignment = makeAssignment({
      name: 'Plano vivienda AutoCAD',
      configs: [
        { plugin: 'file', subtype: 'assignsubmission', name: 'enabled', value: '1' },
        { plugin: 'file', subtype: 'assignsubmission', name: 'filetypeslist', value: '.dwg, .dxf' },
      ],
    });

    const report = assessTaskFeasibility(assignment);
    expect(report.level).toBe('unsupported');
    expect(report.issues.some((i) => i.code === 'unsupported_configured_formats')).toBe(true);
    expect(report.warningMessage).toContain('.dwg');
    expect(report.warningMessage).toContain('.dxf');
  });

  it('avisa cuando el enunciado requiere hacer anotaciones sobre un PDF', () => {
    const assignment = makeAssignment({
      name: 'Comentario de texto',
      intro: '<p>Descarga el documento y debes anotar en el PDF los errores detectados.</p>',
    });

    const report = assessTaskFeasibility(assignment);
    expect(report.level).toBe('partial');
    expect(report.issues.some((i) => i.code === 'pdf_annotations_not_supported')).toBe(true);
    expect(report.warningMessage).toBeDefined();
  });

  it('detecta tareas sin entrega digital (nosubmissions === 1)', () => {
    const assignment = makeAssignment({ nosubmissions: 1 });
    const report = assessTaskFeasibility(assignment);

    expect(report.level).toBe('unsupported');
    expect(report.issues.some((i) => i.code === 'no_submissions')).toBe(true);
  });

  it('analiza entregas reales mixtas y desglosa formatos no soportados y parciales', () => {
    const assignment = makeAssignment();
    const submissions = [
      makeFileSubmission(1, [{ filename: 'plano1.dwg' }]),
      makeFileSubmission(2, [{ filename: 'plano2.dwg' }]),
      makeFileSubmission(3, [{ filename: 'captura.png', mimetype: 'image/png', filesize: 50_000 }]),
      makeFileSubmission(4, [{ filename: 'codigo.py' }]),
    ];

    const report = assessTaskFeasibility(assignment, submissions);
    expect(report.level).toBe('partial');
    expect(report.stats.totalSubmitted).toBe(4);
    expect(report.stats.unsupportedCount).toBe(2);
    expect(report.stats.partialCount).toBe(1);
    expect(report.stats.supportedCount).toBe(1);
    expect(report.stats.unsupportedFormats).toEqual(['.dwg']);
    expect(report.issues.some((i) => i.code === 'unsupported_submitted_files')).toBe(true);
    expect(report.issues.some((i) => i.code === 'vision_required')).toBe(true);
  });

  it('pasa automáticamente a supported al registrar un futuro handler para .dwg en FormatRegistry', () => {
    const registry = createDefaultFormatRegistry();
    const assignment = makeAssignment({
      configs: [
        { plugin: 'file', subtype: 'assignsubmission', name: 'enabled', value: '1' },
        { plugin: 'file', subtype: 'assignsubmission', name: 'filetypeslist', value: '.dwg' },
      ],
    });
    const submissions = [makeFileSubmission(1, [{ filename: 'plano.dwg' }])];

    expect(assessTaskFeasibility(assignment, submissions, registry).level).toBe('unsupported');

    registry.register({
      id: 'autocad-dwg',
      label: 'AutoCAD DWG',
      capability: 'full',
      extensions: ['dwg'],
      analyze: (fileName) => ({
        isScratch: false,
        fileName,
        fileType: 'dwg',
        content: 'Plano CAD analizado',
        lineCount: 1,
        readability: 'full',
      }),
    });

    const after = assessTaskFeasibility(assignment, submissions, registry);
    expect(after.level).toBe('supported');
    expect(after.issues).toHaveLength(0);
  });

  it('adapta el aviso de visión según el modelo activo (omite con Gemini, eleva con Llama 3.3)', () => {
    const assignment = makeAssignment();
    const submissions = [
      makeFileSubmission(1, [{ filename: 'captura.png', mimetype: 'image/png', filesize: 50_000 }]),
    ];

    const withVisionModel = assessTaskFeasibility(assignment, submissions, {
      modelName: 'gemini-2.5-flash',
    });
    expect(withVisionModel.issues.some((i) => i.code === 'vision_required')).toBe(false);

    const withTextOnlyModel = assessTaskFeasibility(assignment, submissions, {
      modelName: 'llama-3.3-70b-versatile',
    });
    const visionIssue = withTextOnlyModel.issues.find((i) => i.code === 'vision_required');
    expect(visionIssue?.severity).toBe('error');
    expect(visionIssue?.message).toContain('llama-3.3-70b-versatile');
  });
});
