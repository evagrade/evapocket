import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  buildCourseBlueprintInMoodle,
  computeWeeklyDueDate,
} from './CourseBuilderService';
import * as WebAuthoring from './MoodleWebAuthoring';
import { MoodleClient } from '../MoodleClient';
import type { MoodleProfile } from '../../../types/moodle';
import type { PendingCourseBlueprint } from '../../../types/courseBlueprint';
import type { MoodleWebTransport } from './MoodleWebTransport';

const dummyTransport: MoodleWebTransport = {
  request: vi.fn(),
  clearSession: vi.fn().mockResolvedValue(undefined),
};

const sampleProfile: MoodleProfile = {
  id: 'prof-1',
  name: 'Moodle Test',
  baseUrl: 'https://moodle.test',
  authType: 'credentials',
  credentials: { username: 'teacher', password: 'secret', token: 'tok' },
};

describe('CourseBuilderService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('calcula fechas límite semanales coherentes a partir de la fecha de inicio del curso', () => {
    // 2026-09-07 es lunes -> +4 días = viernes 2026-09-11
    expect(computeWeeklyDueDate('2026-09-07', 1)).toBe('2026-09-11T23:55');
    // Semana 2 -> viernes 2026-09-18
    expect(computeWeeklyDueDate('2026-09-07', 2)).toBe('2026-09-18T23:55');
    // Semana 1 con domingo (+6 días)
    expect(computeWeeklyDueDate('2026-09-07', 1, 6, '23:59')).toBe('2026-09-13T23:59');
    expect(computeWeeklyDueDate('invalida', 1)).toBeNull();
  });

  it('construye secciones e ítems con idempotencia omitiendo los que ya existen en Moodle', async () => {
    const client = new MoodleClient(sampleProfile);
    vi.spyOn(client, 'getCourseSections').mockResolvedValue([
      {
        id: 10,
        section: 1,
        name: 'Unidad 1: HTML5',
        visible: false,
        modules: [
          {
            id: 201,
            name: 'Guía HTML5',
            modname: 'page',
            url: 'https://moodle.test/mod/page/view.php?id=201',
          },
        ],
      },
    ]);

    const publishSpy = vi
      .spyOn(WebAuthoring, 'publishMoodleContentDraft')
      .mockResolvedValue({
        cmid: 202,
        url: 'https://moodle.test/mod/assign/view.php?id=202',
        verified: true,
      });

    const blueprint: PendingCourseBlueprint = {
      id: 'bp-1',
      courseId: 10,
      title: 'Plan Web',
      courseFormat: 'topics',
      defaultVisible: false,
      status: 'pending',
      sections: [
        {
          tempId: 's1',
          mode: 'create',
          title: 'Unidad 1: HTML5',
          visible: false,
          enabled: true,
          items: [
            {
              tempId: 's1-i1',
              kind: 'page',
              title: 'Guía HTML5',
              brief: 'Etiquetas básicas',
              visible: false,
              enabled: true,
            },
            {
              tempId: 's1-i2',
              kind: 'assignment',
              title: 'Práctica 1',
              brief: 'Crea tu primera web',
              maxGrade: 10,
              visible: false,
              enabled: true,
            },
          ],
        },
        {
          tempId: 's2',
          mode: 'create',
          title: 'Unidad 2: CSS3 (desmarcada)',
          visible: false,
          enabled: false,
          items: [],
        },
      ],
    };

    const progressSteps: number[] = [];
    const res = await buildCourseBlueprintInMoodle(sampleProfile, client, blueprint, {
      transport: dummyTransport,
      onProgress: (p) => progressSteps.push(p.current),
    });

    expect(res.status).toBe('completed');
    expect(res.skippedCount).toBe(2); // sección ya existe + página ya existe
    expect(res.createdCount).toBe(1); // solo crea Práctica 1
    expect(res.failedCount).toBe(0);
    expect(publishSpy).toHaveBeenCalledTimes(1);
    expect(progressSteps).toEqual([1, 2, 3]);
  });

  it('respeta AbortSignal para detener la construcción limpiamente', async () => {
    const client = new MoodleClient(sampleProfile);
    const controller = new AbortController();
    controller.abort();

    const res = await buildCourseBlueprintInMoodle(
      sampleProfile,
      client,
      {
        id: 'bp-abort',
        courseId: 10,
        title: 'Plan cancelado',
        defaultVisible: false,
        status: 'pending',
        sections: [
          {
            tempId: 's1',
            mode: 'create',
            title: 'Tema 1',
            visible: false,
            enabled: true,
            items: [],
          },
        ],
      },
      { transport: dummyTransport, signal: controller.signal }
    );

    expect(res.status).toBe('cancelled');
    expect(res.results).toHaveLength(0);
  });
});
