import { uint8ArrayToBase64 } from './MoodleDraftMedia';

export type VisualBlockLang = 'mermaid' | 'scratchblocks' | 'scratch' | 'microbit' | 'svg';

export interface RenderVisualBlocksOptions {
  maxWidth?: number;
  scale?: number;
  /** Inyectable para tests en jsdom sin canvas real. */
  rasterizeSvg?: (svgMarkup: string, maxWidth: number, scale: number) => Promise<string>;
  /** Inyectable para tests de mermaid. */
  renderMermaidSvg?: (code: string) => Promise<string>;
  /** Inyectable para tests de scratchblocks. */
  renderScratchblocksSvg?: (code: string, lang: string) => Promise<string>;
}

export interface RenderVisualBlocksResult {
  html: string;
  renderedCount: number;
  warnings: string[];
}

const FENCED_VISUAL_RE =
  /```(?<lang>mermaid|scratchblocks|scratch|microbit|svg)(?<meta>[^\n]*)\n(?<body>[\s\S]*?)```/gi;

/** Comprueba rápidamente si el texto contiene al menos un bloque visual cercado. */
export function hasVisualBlocks(content: string | undefined | null): boolean {
  if (!content) return false;
  FENCED_VISUAL_RE.lastIndex = 0;
  return FENCED_VISUAL_RE.test(content);
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeSvgText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Extrae `caption` opcional, idioma de Scratch (`es`/`ca`/`en`) y cuerpo limpio del bloque. */
export function extractBlockMeta(
  meta: string,
  rawBody: string
): { caption: string | null; extraLang: string | null; body: string } {
  let caption: string | null = null;
  let extraLang: string | null = null;
  let metaClean = (meta || '').trim();

  if (metaClean) {
    const capMatch =
      metaClean.match(/caption\s*=\s*"([^"]+)"/) || metaClean.match(/caption\s*=\s*'([^']+)'/);
    if (capMatch) {
      caption = capMatch[1].trim();
      metaClean = (
        metaClean.slice(0, capMatch.index) +
        metaClean.slice((capMatch.index ?? 0) + capMatch[0].length)
      ).trim();
    }

    const tokens = metaClean.split(/\s+/).filter(Boolean);
    if (tokens[0] && /^[a-z]{2}(?:[-_][A-Za-z0-9]{2,4})?$/.test(tokens[0])) {
      extraLang = tokens[0].toLowerCase();
    }
  }

  let body = rawBody;
  const lines = body.split(/\r?\n/);
  if (!caption && lines.length > 0) {
    const first = lines[0].trim();
    const mLine = first.match(
      /^(?:%%|\/\/|#|<!--)\s*caption\s*:\s*(.+?)(?:-->)?\s*$/i
    );
    if (mLine) {
      caption = mLine[1].trim();
      body = lines.slice(1).join('\n');
    }
  }

  return { caption, extraLang, body: body.trim() };
}

/** Construye un SVG nítido de la placa Micro:bit con su matriz LED 5×5. */
export function buildMicrobitSvg(body: string): string {
  let title: string | null = null;
  const gridRows: boolean[][] = [];

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^title\s*:/i.test(line)) {
      title = line.slice(line.indexOf(':') + 1).trim();
      continue;
    }
    const cells = Array.from(line).filter((ch) => '#*1XxoO.0_-'.includes(ch));
    if (cells.length >= 5) {
      gridRows.push(cells.slice(0, 5).map((c) => '#*1Xx'.includes(c)));
    }
  }

  while (gridRows.length < 5) {
    gridRows.push([false, false, false, false, false]);
  }
  const rows = gridRows.slice(0, 5);

  const ledsSvg: string[] = [];
  const startX = 112;
  const startY = 72;
  const step = 24;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const on = rows[r][c];
      const cx = startX + c * step;
      const cy = startY + r * step;
      if (on) {
        ledsSvg.push(
          `<rect x="${cx - 6}" y="${cy - 9}" width="12" height="18" rx="3" fill="#ff2e4c" stroke="#ff8fa3" stroke-width="1.5"/>`
        );
      } else {
        ledsSvg.push(
          `<rect x="${cx - 5}" y="${cy - 8}" width="10" height="16" rx="2.5" fill="#2d333b" stroke="#444c56" stroke-width="1"/>`
        );
      }
    }
  }

  const height = title ? 266 : 232;
  const titleSvg = title
    ? `<text x="160" y="250" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="600" fill="#1f2937">${escapeSvgText(title)}</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="${height}" viewBox="0 0 320 ${height}">
  <rect x="0" y="0" width="320" height="${height}" fill="#ffffff"/>
  <rect x="20" y="16" width="280" height="200" rx="22" fill="#181b20" stroke="#374151" stroke-width="3"/>
  <rect x="42" y="94" width="34" height="34" rx="6" fill="#2b303a" stroke="#6b7280" stroke-width="1.5"/>
  <circle cx="59" cy="111" r="9" fill="#111827"/>
  <text x="59" y="144" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="700" fill="#f3f4f6">A</text>
  <rect x="244" y="94" width="34" height="34" rx="6" fill="#2b303a" stroke="#6b7280" stroke-width="1.5"/>
  <circle cx="261" cy="111" r="9" fill="#111827"/>
  <text x="261" y="144" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="700" fill="#f3f4f6">B</text>
  <rect x="136" y="28" width="48" height="18" rx="9" fill="#e5b80b"/>
  <circle cx="150" cy="37" r="4" fill="#181b20"/>
  <circle cx="170" cy="37" r="4" fill="#181b20"/>
  ${ledsSvg.join('')}
  <g fill="#d4af37">
    <circle cx="56" cy="200" r="10"/><circle cx="108" cy="200" r="10"/>
    <circle cx="160" cy="200" r="10"/><circle cx="212" cy="200" r="10"/>
    <circle cx="264" cy="200" r="10"/>
  </g>
  <g fill="#181b20" font-family="sans-serif" font-size="10" font-weight="700" text-anchor="middle">
    <text x="56" y="204">0</text><text x="108" y="204">1</text>
    <text x="160" y="204">2</text><text x="212" y="204">3V</text>
    <text x="264" y="204">GND</text>
  </g>
  ${titleSvg}
</svg>`;
}

/** Elimina scripts y atributos ejecutables de un SVG arbitrario antes de rasterizarlo. */
export function sanitizeSvgMarkup(svg: string): string {
  let clean = svg
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .trim();

  if (!/<svg\b/i.test(clean)) {
    throw new Error('El bloque ```svg no contiene una etiqueta <svg> válida.');
  }
  if (!/\bxmlns\s*=/i.test(clean)) {
    clean = clean.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return clean;
}

function parseSvgDimensions(svgMarkup: string): { width: number; height: number } {
  const openTagMatch = svgMarkup.match(/<svg\b[^>]*>/i);
  const openTag = openTagMatch ? openTagMatch[0] : '';

  const widthMatch = openTag.match(/\bwidth\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i);
  const heightMatch = openTag.match(/\bheight\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i);
  if (widthMatch && heightMatch) {
    const w = parseFloat(widthMatch[1]);
    const h = parseFloat(heightMatch[1]);
    if (w > 0 && h > 0) return { width: w, height: h };
  }

  const vbMatch = openTag.match(/\bviewBox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
  if (vbMatch) {
    const w = parseFloat(vbMatch[3]);
    const h = parseFloat(vbMatch[4]);
    if (w > 0 && h > 0) return { width: w, height: h };
  }

  return { width: 640, height: 360 };
}

/**
 * Rasteriza cualquier SVG a `data:image/png;base64,...` 100 % en el navegador/WebView
 * usando `<canvas>` (compatible con Electron y Android/Capacitor).
 */
export async function rasterizeSvgToPngDataUrl(
  svgMarkup: string,
  maxWidth = 1200,
  scale = 2
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('El entorno actual no soporta rasterización de SVG en canvas.');
  }

  const cleanSvg = sanitizeSvgMarkup(svgMarkup);
  const { width: rawW, height: rawH } = parseSvgDimensions(cleanSvg);
  const padding = 16;

  // Asegurar que width/height numéricos existen en el <svg> para Chromium/WebView
  let sizedSvg = cleanSvg;
  const openTagMatch = sizedSvg.match(/<svg\b[^>]*>/i);
  if (openTagMatch && !/\bwidth\s*=\s*["'][0-9.]+/i.test(openTagMatch[0])) {
    sizedSvg = sizedSvg.replace(
      /<svg\b/i,
      `<svg width="${Math.ceil(rawW)}" height="${Math.ceil(rawH)}"`
    );
  }

  const utf8Bytes = new TextEncoder().encode(sizedSvg);
  const svgDataUrl = `data:image/svg+xml;base64,${uint8ArrayToBase64(utf8Bytes)}`;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('No se pudo cargar el SVG para rasterizarlo a PNG.'));
    image.src = svgDataUrl;
  });

  const intrinsicW = img.naturalWidth || rawW || 640;
  const intrinsicH = img.naturalHeight || rawH || 360;
  const totalW = intrinsicW + padding * 2;
  const totalH = intrinsicH + padding * 2;

  const targetScale = Math.min(scale, maxWidth / Math.max(1, totalW));
  const finalW = Math.max(1, Math.round(totalW * targetScale));
  const finalH = Math.max(1, Math.round(totalH * targetScale));

  const canvas = document.createElement('canvas');
  canvas.width = finalW;
  canvas.height = finalH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo obtener el contexto 2D de canvas.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, finalW, finalH);
  ctx.drawImage(
    img,
    Math.round(padding * targetScale),
    Math.round(padding * targetScale),
    Math.round(intrinsicW * targetScale),
    Math.round(intrinsicH * targetScale)
  );

  const dataUrl = canvas.toDataURL('image/png');
  if (!dataUrl.startsWith('data:image/png;base64,')) {
    throw new Error('El navegador no generó un PNG válido desde canvas.');
  }
  return dataUrl;
}

let mermaidInitialized = false;
let mermaidCounter = 0;

async function defaultRenderMermaidSvg(code: string): Promise<string> {
  const mod = await import('mermaid');
  const mermaid = mod.default;
  if (!mermaidInitialized) {
    mermaid.initialize({
      startOnLoad: false,
      theme: 'default',
      securityLevel: 'strict',
    });
    mermaidInitialized = true;
  }
  mermaidCounter += 1;
  const id = `evapocket-mmd-${Date.now()}-${mermaidCounter}`;
  const { svg } = await mermaid.render(id, code);
  return svg;
}

const loadedScratchLocales = new Set<string>(['en']);

async function loadScratchLocaleIfNeeded(
  scratchblocks: { loadLanguages: (locales: Record<string, unknown>) => void },
  lang: string
): Promise<void> {
  const normalized = lang.toLowerCase().split(/[-_]/)[0];
  if (!normalized || loadedScratchLocales.has(normalized)) return;

  try {
    let localeMod: { default: Record<string, unknown> } | null = null;
    if (normalized === 'es') {
      localeMod = await import('scratchblocks/locales/es.json');
    } else if (normalized === 'ca') {
      localeMod = await import('scratchblocks/locales/ca.json');
    } else if (normalized === 'fr') {
      localeMod = await import('scratchblocks/locales/fr.json');
    } else if (normalized === 'de') {
      localeMod = await import('scratchblocks/locales/de.json');
    } else if (normalized === 'pt') {
      localeMod = await import('scratchblocks/locales/pt.json');
    } else if (normalized === 'it') {
      localeMod = await import('scratchblocks/locales/it.json');
    }
    if (localeMod?.default) {
      scratchblocks.loadLanguages({ [normalized]: localeMod.default });
      loadedScratchLocales.add(normalized);
    }
  } catch {
    // Fallback silencioso a inglés
  }
}

async function defaultRenderScratchblocksSvg(code: string, lang: string): Promise<string> {
  const mod = await import('scratchblocks');
  const scratchblocks = mod.default;
  const normalized = (lang || 'es').toLowerCase().split(/[-_]/)[0];
  await loadScratchLocaleIfNeeded(scratchblocks, normalized);

  const languages = normalized === 'en' ? ['en'] : [normalized, 'en'];
  const doc = scratchblocks.parse(code, { languages });
  const svgEl = scratchblocks.render(doc, { style: 'scratch3', scale: 1.1 });
  return new XMLSerializer().serializeToString(svgEl);
}

/**
 * Detecta bloques cercados visuales (`mermaid`, `scratchblocks`, `microbit`, `svg`),
 * los renderiza a SVG en el cliente, los rasteriza a `data:image/png;base64,...` y
 * los sustituye por `<figure><img ...></figure>` listo para vista previa y subida a Moodle.
 */
export async function renderVisualBlocksToHtml(
  content: string,
  options: RenderVisualBlocksOptions = {}
): Promise<RenderVisualBlocksResult> {
  if (!hasVisualBlocks(content)) {
    return { html: content, renderedCount: 0, warnings: [] };
  }

  const maxWidth = options.maxWidth ?? 1200;
  const scale = options.scale ?? 2;
  const rasterize = options.rasterizeSvg ?? rasterizeSvgToPngDataUrl;
  const renderMermaid = options.renderMermaidSvg ?? defaultRenderMermaidSvg;
  const renderScratch = options.renderScratchblocksSvg ?? defaultRenderScratchblocksSvg;

  FENCED_VISUAL_RE.lastIndex = 0;
  const matches = Array.from(content.matchAll(FENCED_VISUAL_RE));
  if (matches.length === 0) {
    return { html: content, renderedCount: 0, warnings: [] };
  }

  const warnings: string[] = [];
  let renderedCount = 0;
  let resultHtml = content;

  // Reemplazar de atrás hacia adelante para conservar los índices exactos
  for (let i = matches.length - 1; i >= 0; i--) {
    const match = matches[i];
    const matchIndex = match.index ?? -1;
    if (matchIndex < 0) continue;

    const lang = (match.groups?.lang || '').toLowerCase() as VisualBlockLang;
    const meta = match.groups?.meta || '';
    const rawBody = match.groups?.body || '';
    const { caption, extraLang, body } = extractBlockMeta(meta, rawBody);
    if (!body) continue;

    try {
      let svgMarkup: string;
      if (lang === 'microbit') {
        svgMarkup = buildMicrobitSvg(body);
      } else if (lang === 'svg') {
        svgMarkup = sanitizeSvgMarkup(body);
      } else if (lang === 'mermaid') {
        svgMarkup = await renderMermaid(body);
      } else {
        svgMarkup = await renderScratch(body, extraLang || 'es');
      }

      const pngDataUrl = await rasterize(svgMarkup, maxWidth, scale);
      const altText = escapeHtmlAttr(caption || `Recurso visual (${lang})`);
      const figcaptionHtml = caption
        ? `<figcaption class="figure-caption text-muted mt-1">${escapeHtmlAttr(caption)}</figcaption>`
        : '';
      const figureHtml = `\n<figure class="figure my-3 d-block text-center"><img src="${pngDataUrl}" class="figure-img img-fluid rounded shadow-sm" alt="${altText}" />${figcaptionHtml}</figure>\n`;

      resultHtml =
        resultHtml.slice(0, matchIndex) +
        figureHtml +
        resultHtml.slice(matchIndex + match[0].length);
      renderedCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`No se pudo renderizar el bloque ${lang}: ${msg}`);
    }
  }

  return {
    html: resultHtml,
    renderedCount,
    warnings,
  };
}
