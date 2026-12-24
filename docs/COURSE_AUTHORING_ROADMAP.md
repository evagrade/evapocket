# Plan y Hoja de Ruta — Autoría Completa de Cursos en Moodle (EvaPocket)

Documento vivo para evolucionar EvaPocket desde la creación individual de elementos (v0.8.0) hasta la planificación, generación y construcción de **unidades didácticas y cursos completos** en Moodle (3.9–4.5 y sabores con subdirectorio como `/docent`, `/eso`, `/bat`, `/fp`).

---

## Principios arquitectónicos (obligatorios en todas las fases)

1. **100 % client-side / RGPD:** toda comunicación ocurre directamente entre el dispositivo (Electron o Android/Capacitor) y el Moodle del docente; cero backend propio.
2. **Human-in-the-Loop:** ninguna modificación masiva ni creación de estructura se ejecuta sin confirmación explícita previa del docente.
3. **Oculto por defecto:** todo recurso, actividad o sección recién creada nace con `visible = false` (oculto al alumnado) hasta que el docente decida abrirlo.
4. **Compatibilidad Moodle 3.9–4.5 y subdirectorios:**
   - Parsear formularios dinámicamente (`parseMoodleModEditForm`) preservando campos ocultos y `sesskey`.
   - Resolver siempre `form.action` contra la URL completa de la página del formulario (`new URL(parsed.action, formPageUrl)`), nunca contra `baseUrl`.
   - Verificar siempre la creación vía REST (`core_course_get_contents`) y fallar con diagnóstico explícito si no aparece.
5. **Modularidad y ahorro de tokens:** mantener el código de autoría desacoplado en `src/services/moodle/authoring/` y evitar inflar `ToolRegistry.ts` (preferir herramientas unificadas o grupos bien acotados en `TOOL_GROUPS`).

---

## Estado actual (Base completada en v0.8.0)

- [x] Transporte web autenticado con cookie jar en memoria:
  - Escritorio Electron: `electron/moodleWebSession.cjs`
  - Android nativo (`CapacitorHttp`): `src/services/moodle/authoring/MoodleWebTransport.ts`
- [x] Parser dinámico QuickForm + extracción de errores fatales/validación: `src/services/moodle/authoring/MoodleFormParser.ts`
- [x] Creación y verificación REST de:
  - Secciones nuevas y edición de secciones existentes (`changenumsections.php` + `editsection.php` + `hide`/`show`)
  - Páginas (`mod_page` vía `modedit.php`)
  - Tareas (`mod_assign` vía `modedit.php`)
- [x] Tarjeta editable con vista previa HTML sanitizada: `src/components/ContentPublishCard.tsx`
- [x] Herramientas LLM con herencia de contexto en respuestas cortas: `list_course_sections`, `draft_moodle_section`, `draft_moodle_page`, `draft_moodle_assignment`

---

## Fase 1 — Ampliar recursos, actividades y control de secciones

**Objetivo:** cubrir los recursos docentes habituales sin salir de EvaPocket.

### 1.1 Recursos ligeros sobre `modedit.php` *(prioridad alta, bajo esfuerzo)*
- [x] **Enlaces externos (`mod_url`):**
  - Campos: `name`, `externalurl`, `introeditor[text]`, `visible` (`applyUrlFields` en `MoodleFormParser.ts`).
- [x] **Foros (`mod_forum`):**
  - Campos: `name`, `introeditor[text]`, `type` (`general`, `qanda`, `single`, `eachuser`), `visible` (`applyForumFields` en `MoodleFormParser.ts`).
- [x] **Etiquetas / Áreas de texto y medios (`mod_label`):**
  - Campos: `introeditor[text]`, `visible` (`applyLabelFields` en `MoodleFormParser.ts` + verificación por ID nuevo en `MoodleWebAuthoring.ts`).
- [x] **Unificación de herramientas de borrador:**
  - Consolidados `url`, `forum` y `label` en una única herramienta compacta `draft_moodle_resource` para mantener acotado el número de tools.

### 1.2 Subida de archivos descargables (`mod_resource`)
- [x] Helper `uploadDraftTextFile` (`multipart/form-data` contra `/repository/repository_ajax.php?action=upload`) reutilizable en Electron y Android sin cambios de transporte.
- [x] Extracción del draft `itemid` (`files`) y `repo_id` desde `/course/modedit.php?add=resource`.
- [x] Soporte de plantillas/archivos generados (`.py`, `.html`, `.css`, `.csv`, `.md`, `.txt`) con editor en `ContentPublishCard` y dentro de `CourseBlueprint`.

### 1.3 Cuestionarios autoevaluables (`mod_quiz`) con formato GIFT
- [x] `src/services/moodle/authoring/GiftFormatter.ts` (validador y generador GIFT: opción múltiple, V/F, respuesta corta + categoría automática `$CATEGORY`) + tests unitarios.
- [x] Creación del cuestionario base vía `modedit.php?add=quiz` (`applyQuizFields`).
- [x] Importación del archivo GIFT al banco de preguntas vía `/repository/repository_ajax.php?action=upload` + `/question/bank/importquestions/import.php` (con fallback `/question/import.php` para Moodle 3.9–3.11).
- [x] Vinculación de todas las preguntas importadas al cuestionario vía `/mod/quiz/edit.php` (`addselectedquestions=1`) y verificación en Moodle 4.5 real.

### 1.4 Visibilidad y organización rápida
- [x] Acción rápida para **mostrar/ocultar una sección completa** (`/course/view.php?id=...&show=N` / `&hide=N`, con `keep_default_title=true` en `draft_moodle_section` para no alterar títulos ni rangos semanales).
- [ ] Acción para **duplicar un recurso o actividad** dentro del curso (útil para reutilizar plantillas de prácticas semanales).

**Criterio de cierre Fase 1:** tests unitarios en `MoodleFormParser.test.ts`, `MoodleWebAuthoring.test.ts`, `GiftFormatter.test.ts` y verificación manual en curso de pruebas.

---

## Fase 2 — Libro de calificaciones y ajustes del curso

**Objetivo:** que el curso quede configurado y listo para evaluar desde el primer día.

### 2.1 Categorías y pesos del libro de calificaciones
- [x] Crear categorías de calificación (`/grade/edit/tree/category.php`) con nombre y peso opcional (`grade_item_weightoverride` + `grade_item_aggregationcoef2`) y verificación en `/grade/edit/tree/index.php`.
- [x] Asignar `gradecat` por nombre o ID al crear tareas (`mod_assign`) y cuestionarios (`mod_quiz`) mediante `resolveGradeCategoryValue` en `MoodleFormParser.ts`.

### 2.2 Vinculación con rúbricas al crear tareas
- [ ] Permitir en `ContentPublishCard` una casilla opcional *"Generar también rúbrica de corrección para EvaPocket"* al crear una tarea.
- [ ] Tras confirmar la creación y obtener el `cmid` / `assignmentId`, guardar la rúbrica en `RubricStore` (lista para corregir sin paso intermedio).

### 2.3 Ajustes generales del curso
- [x] Soporte para editar metadatos básicos en `/course/edit.php?id={courseId}`: formato (`topics` / `weeks`), fecha de inicio (`startdate`), visibilidad y nombre completo (`kind: 'course_settings'`).
- [x] Confirmación obligatoria en `ContentPublishCard` antes de aplicar cambios globales al curso.

**Criterio de cierre Fase 2:** poder crear una estructura de evaluación (categorías + pesos) y asignar nuevas tareas directamente a su categoría.

---

## Fase 3 — Planificador de curso y construcción por lotes

**Objetivo:** pasar de crear elementos uno a uno a diseñar y construir **unidades completas o un curso entero** de forma fiable y reanudable.

### 3.1 Modelo de datos `CourseBlueprint` (`src/types/courseBlueprint.ts`)
- [x] Definir esquema compacto en JSON (`PendingCourseBlueprint`, `CourseBlueprintSection`, `CourseBlueprintItem`).
- [x] Dos pasos de generación LLM (`draft_course_blueprint` genera esquema ligero; `CourseBuilderService` redacta el HTML justo antes de publicar cada página/tarea).

### 3.2 Tarjeta interactiva de plan (`src/components/CoursePlanCard.tsx`)
- [x] Vista en árbol desplegable por secciones con badges de tipo (`📄 Página`, `📝 Tarea`, `🔗 Enlace`, `💬 Foro`, `🏷️ Etiqueta`).
- [x] Edición inline antes de ejecutar: renombrar, marcar/desmarcar ítems o secciones (construcción incremental).
- [x] Estimación visible del número de elementos a crear (`N secciones · M elementos`).
- [x] Botones: **«🚀 Construir en Moodle»**, **«⏹️ Detener»**, **«🔄 Reintentar fallidos»** y **«Cancelar»**.

### 3.3 Cola de construcción reanudable (`src/services/moodle/authoring/CourseBuilderService.ts`)
- [x] **Idempotencia estricta:** comprueba por REST (`getCourseSections`) si ya existe la sección o módulo antes de crearlo para evitar duplicados al reintentar o reanudar.
- [x] **Cancelación segura (`AbortSignal`) y tolerancia a fallos por ítem** (si un ítem falla, continúa con el resto y permite pulsar *«Reintentar fallidos»*).
- [x] **Resumen final** con enlaces directos a Moodle para cada sección/actividad creada u omitida.

### 3.4 Soporte específico para cursos en formato semanal (`weeks`)
- [x] **Respetar o personalizar títulos semanales:** flag `keepDefaultTitle` para mantener el rango de fechas automático de Moodle.
- [x] **Cálculo coherente de fechas de entrega (`computeWeeklyDueDate`):** calcula automáticamente la fecha límite de cada práctica a partir de `course_start_iso`.
- [x] **Construcción incremental por bloques:** checkboxes por sección en `CoursePlanCard` para construir solo las semanas deseadas hoy.

**Criterio de cierre Fase 3:** crear una unidad de 3 secciones × 3 actividades desde un solo prompt, interrumpir a mitad, reanudar sin duplicados y verificar todo en Moodle.

---

## Fase 4 — Ingesta de programación didáctica y plantillas reutilizables

**Objetivo:** alinear automáticamente el curso con la programación oficial del docente y acelerar la creación recurrente.

### 4.1 Programación didáctica como fuente de verdad
- [x] Botón 📎 en `ChatInput` para adjuntar archivos locales (`.pdf`, `.docx`, `.odt`, `.pptx`, `.odp`, `.md`, `.xlsx`/`.ods`, código, `.zip`) 100 % client-side reutilizando `SubmissionAnalyzer`, con chips eliminables y prompt enriquecido en `App.tsx`.
- [x] Reglas en `AgentEngine.ts` para extraer temporalización, bloques y actividades hacia `draft_course_blueprint` excluyendo siempre nombres de alumnado y fechas confidenciales de juntas de evaluación.

### 4.2 Plantillas de unidad / Situación de Aprendizaje (SdA)
- [ ] Almacenamiento local de plantillas (`src/services/storage/courseTemplateStorage.ts`) con presets iniciales:
  - *Unidad estándar:* Página introductoria + Práctica evaluable + Cuestionario de repaso.
  - *Situación de Aprendizaje (LOMLOE):* Reto inicial + Guía de contenidos + Foro de dudas + Entrega final con rúbrica.
  - *Semanal:* Presentación (Carousel Bootstrap 5 sin `<script>`) + Actividad guiada.
- [ ] Permitir guardar cualquier `CourseBlueprint` editado por el docente como plantilla propia.

### 4.3 Componentes visuales enriquecidos sin scripts
- [x] Instrucciones en `AgentEngine.ts` para generar HTML semántico Bootstrap 5 compatible con Moodle/Boost (tarjetas, alertas de objetivos, checklists y Carousel de diapositivas sin `<script>` ni `<iframe>`).
- [x] Pipeline 100 % client-side de bloques visuales pedagógicos (`VisualBlockRenderer.ts` + `MoodleDraftMedia.ts` + transporte multipart binario en Electron y Android `CapacitorHttp`): convierte ` ```mermaid `, ` ```scratchblocks `, ` ```microbit ` y ` ```svg ` a PNG en `<canvas>`, los previsualiza en `ContentPublishCard` y los sube automáticamente al área *draft* del editor de Moodle (`draftfile.php` → `pluginfile.php`).

---

## Fase 5 — Hojas de Ruta vivas y seguimiento del ritmo del aula

**Objetivo:** mantener una programación de aula viva por curso (equivalente a las hojas de ruta de `mcp_aules`), sincronizada entre Escritorio y Android sin backend propio, que se cruce con el progreso real en Moodle para adaptar contenidos semana a semana.

### 5.1 Modelo y almacén persistente por curso (`CourseRoadmapStore.ts`)
- [ ] Esquema `CourseRoadmap` asociado a `profileId + courseId`:
  - Metadatos privados del docente: etapa/nivel, evaluación activa, fechas de cierre de evaluaciones (confidenciales, nunca visibles al alumnado) y pautas DUA generales del grupo.
  - Lista ordenada de semanas/unidades (`id`, `weekOrUnit`, `title`, `objectives`, `plannedItems[]`, `linkedSectionNumber?`, `status: 'planned' | 'in_progress' | 'completed' | 'delayed' | 'adapted'`, `teacherNotes`).
  - Diario ligero de incidencias/ritmo con fecha (ej. festivos, excursiones, refuerzos necesarios).
- [ ] Sincronización 100 % client-side Escritorio ↔ Android reutilizando el patrón de `RubricStore` (`[EvaPocket_Roadmap_Sync]` en calendario privado del docente o página oculta `🔒 [DOCENTE] Hoja de Ruta`).
- [ ] Importación inicial en 1 clic desde `.md`, `.pdf`, `.docx` u `.odt` (reutilizando `SubmissionAnalyzer`) y exportación a Markdown (`.md`) compatible con hojas de ruta locales.

### 5.2 Cruce con el ritmo real de Moodle y herramientas LLM
- [ ] Dos herramientas compactas en el grupo de autoría (`ToolRegistry.ts`):
  - `get_course_roadmap`: devuelve la hoja de ruta del curso cruzada automáticamente con Moodle (secciones visibles/ocultas, tasa de entrega de tareas recientes y nota media).
  - `update_course_roadmap`: marca semanas completadas/retrasadas, desplaza temporalización ante imprevistos y registra notas pedagógicas antes de redactar la siguiente semana con `draft_moodle_*`.
- [ ] Resumen compacto opcional en el contexto del curso activo para que el asistente conozca la semana actual y posibles retrasos sin inflar el consumo de tokens.

### 5.3 Vista interactiva de seguimiento (`CourseRoadmapCard.tsx`)
- [ ] Panel/tarjeta por trimestres y semanas con barra de progreso (`Completadas · En curso · Retrasadas`).
- [ ] Acciones rápidas por semana: **«Preparar siguiente semana»**, **«Replanificar retraso»**, **«Añadir nota de aula»** y **«Exportar `.md`»**.

**Criterio de cierre Fase 5:** importar una programación `.md`/`.pdf` en un curso, ver el estado cruzado con Moodle, desplazar una semana por retraso, sincronizar entre Electron y Android y generar la siguiente semana adaptada.

---

## Secuencia recomendada de implementación

| Orden | Bloque | Impacto | Esfuerzo estimado |
| :---: | :--- | :---: | :---: |
| **1** | **Fase 1.1** (`mod_url`, `mod_forum`, `mod_label`) + **1.4** (visibilidad de sección) | Alto | Bajo |
| **2** | **Fase 3** (`CourseBlueprint` + `CoursePlanCard` + `CourseBuilderQueue` idempotente) | Muy alto | Medio-Alto |
| **3** | **Fase 1.3** (`mod_quiz` con GIFT) + **Fase 2.1/2.2** (categorías de notas y rúbricas vinculadas) | Muy alto | Medio |
| **4** | **Fase 1.2** (`mod_resource` subida de archivos) + **Fase 2.3** (ajustes de curso) | Medio | Medio |
| **5** | **Fase 4** (ingesta de programación didáctica + plantillas reutilizables) | Alto | Medio |
| **6** | **Fase 5** (Hojas de Ruta vivas por curso + sync Moodle + seguimiento del ritmo) | Muy alto | Medio |

---

## Registro de avance

- **2026-12-24 (Fase 4.3 — Imágenes pedagógicas client-side):** Añadido soporte multipart binario en `MoodleWebTransport` (Android `CapacitorHttp` `formData` + `electron/moodleWebSession.cjs`), `MoodleDraftMedia.ts` (subida automática de `data:image/*` al área *draft* de editores Moodle) y `VisualBlockRenderer.ts` (renderizado 100 % client-side de `mermaid`, `scratchblocks`, `microbit` y `svg` a PNG con carga diferida/code-splitting, vista previa en `ContentPublishCard` e instrucciones en `AgentEngine`).
- **2026-12-21 (Bloque 5.1):** Añadido botón 📎 de adjuntar archivos locales en el chat (`ChatInput` + `chatAttachments.ts` sobre `SubmissionAnalyzer`), permitiendo enviar programaciones, hojas de ruta, PDFs, DOCX, hojas de cálculo o código directamente al asistente.
- **2026-12-21 (Bloque 4):** Completadas **Fase 1.2** (subida de archivos/plantillas descargables `mod_resource` vía `filemanager` draft) y **Fase 2.3** (ajustes del curso vía `/course/edit.php`), verificadas con tests de integración reales en Moodle 4.5.
- **2026-12-21 (Bloque 3):** Completadas **Fase 1.3** (`GiftFormatter`, `mod_quiz` + subida draft `multipart/form-data` + importación GIFT + vinculación de preguntas al cuestionario) y **Fase 2.1** (categorías del libro de calificaciones con peso + asignación `gradecat` en tareas y cuestionarios), verificadas con tests reales en Moodle 4.5.
- **2026-12-21 (Bloque 2):** Completada **Fase 3** (`CourseBlueprint`, `CourseBuilderService` con idempotencia estricta y cálculo semanal, `CoursePlanCard`, herramienta `draft_course_blueprint`) + suite de **tests de integración reales contra Moodle 4.5 en `moodle-docker`** (`npm run test:integration`).
- **2026-12-21 (Bloque 1):** Completado Bloque 1 — Fase 1.1 (`mod_url`, `mod_forum`, `mod_label` mediante herramienta unificada `draft_moodle_resource`) + Fase 1.4 (mostrar/ocultar sección completa conservando título/fechas semanales con `keep_default_title`).
- **2026-12-20 (v0.8.0):** Base de autoría completada (secciones, páginas y tareas verificadas en Moodle/Aules con subdirectorio). Plan inicial creado.
