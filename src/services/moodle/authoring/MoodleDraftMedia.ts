import type { MoodleMultipartEntry, MoodleWebTransport } from './MoodleWebTransport';
import { extractClientId, extractUploadRepoId } from './MoodleQuizAndGradebook';

export interface UploadedDraftFile {
  url: string;
  fileName: string;
  itemId: string;
}

export interface EmbeddedImageUploadResult {
  html: string;
  uploadedCount: number;
  uploadedUrls: string[];
}

const DATA_IMAGE_SRC_RE =
  /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+))\2/gi;

/** Convierte un `Uint8Array` en base64 sin desbordar la pila en imágenes grandes. */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

/** Extrae el `contextid` activo del HTML de `modedit.php` o `editsection.php` si está disponible. */
export function extractContextId(html: string): string | undefined {
  const m =
    html.match(/"contextid"\s*:\s*(\d+)/) ||
    html.match(/"ctx_id"\s*:\s*(\d+)/) ||
    html.match(/name=["']contextid["'][^>]*value=["'](\d+)["']/i);
  return m ? m[1] : undefined;
}

/**
 * Obtiene el `itemid` del área draft asociado a un editor de Moodle
 * (`introeditor`, `page`, `summary_editor`, etc.).
 */
export function extractEditorDraftItemId(
  formFields: Record<string, string>,
  editorPrefix: string,
  formHtml?: string
): string | null {
  const key = `${editorPrefix}[itemid]`;
  const direct = formFields[key]?.trim();
  if (direct && /^\d+$/.test(direct)) {
    return direct;
  }

  if (formHtml) {
    const escaped = editorPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const reA = new RegExp(`name=["']${escaped}\\[itemid\\]["'][^>]*value=["'](\\d+)["']`, 'i');
    const reB = new RegExp(`value=["'](\\d+)["'][^>]*name=["']${escaped}\\[itemid\\]["']`, 'i');
    const match = formHtml.match(reA) || formHtml.match(reB);
    if (match?.[1]) return match[1];
  }

  return null;
}

/**
 * Sube un archivo binario (PNG, JPEG, WebP, etc.) al área draft (`itemid`) de Moodle
 * mediante `/repository/repository_ajax.php?action=upload` usando transporte multipart binario
 * compatible con Electron y Android (CapacitorHttp).
 */
export async function uploadDraftBinaryFile(params: {
  baseUrl: string;
  sessionKey: string;
  transport: MoodleWebTransport;
  sesskey: string;
  itemId: string;
  repoId: string;
  clientId?: string;
  ctxId?: string;
  env?: 'editor' | 'filepicker' | 'filemanager';
  fileName: string;
  contentType: string;
  data: string | Uint8Array;
}): Promise<UploadedDraftFile> {
  const base64Data =
    typeof params.data === 'string'
      ? params.data.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '')
      : uint8ArrayToBase64(params.data);

  if (!base64Data) {
    throw new Error(`El archivo binario "${params.fileName}" está vacío.`);
  }

  const multipart: MoodleMultipartEntry[] = [
    { type: 'string', key: 'repo_id', value: params.repoId },
    { type: 'string', key: 'itemid', value: params.itemId },
    { type: 'string', key: 'sesskey', value: params.sesskey },
    { type: 'string', key: 'env', value: params.env || 'editor' },
    { type: 'string', key: 'savepath', value: '/' },
    { type: 'string', key: 'title', value: params.fileName },
    { type: 'string', key: 'author', value: 'EvaPocket' },
    { type: 'string', key: 'license', value: 'unknown' },
  ];

  if (params.clientId) {
    multipart.push({ type: 'string', key: 'client_id', value: params.clientId });
  }
  if (params.ctxId) {
    multipart.push({ type: 'string', key: 'ctx_id', value: params.ctxId });
  }

  multipart.push({
    type: 'base64File',
    key: 'repo_upload_file',
    value: base64Data,
    fileName: params.fileName,
    contentType: params.contentType,
  });

  const normalizedBaseUrl = params.baseUrl.trim().replace(/\/+$/, '');
  const res = await params.transport.request({
    sessionKey: params.sessionKey,
    url: `${normalizedBaseUrl}/repository/repository_ajax.php?action=upload`,
    method: 'POST',
    multipart,
  });

  if (res.status >= 400) {
    throw new Error(`Error subiendo imagen "${params.fileName}" a Moodle (HTTP ${res.status}).`);
  }

  let parsed: {
    url?: string;
    file?: string;
    newfile?: { url?: string };
    error?: string;
  };
  try {
    parsed = JSON.parse(res.body);
  } catch {
    throw new Error(
      `Moodle devolvió una respuesta no JSON al subir "${params.fileName}" (HTTP ${res.status}).`
    );
  }

  if (parsed.error) {
    throw new Error(`Moodle rechazó la imagen "${params.fileName}": ${parsed.error}`);
  }

  const draftUrl = parsed.url || parsed.newfile?.url;
  if (!draftUrl) {
    throw new Error(
      `Moodle aceptó "${params.fileName}" pero no devolvió URL de draftfile.php.`
    );
  }

  return {
    url: draftUrl,
    fileName: params.fileName,
    itemId: params.itemId,
  };
}

function extensionForImageSubtype(subtype: string): { ext: string; mime: string } {
  const lower = subtype.toLowerCase();
  if (lower === 'jpeg' || lower === 'jpg') return { ext: 'jpg', mime: 'image/jpeg' };
  if (lower === 'webp') return { ext: 'webp', mime: 'image/webp' };
  if (lower === 'gif') return { ext: 'gif', mime: 'image/gif' };
  return { ext: 'png', mime: 'image/png' };
}

function shortStableHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 8);
}

/**
 * Detecta imágenes embebidas como `data:image/...;base64,...` dentro del HTML de un editor,
 * las sube al área draft (`itemid`) de Moodle y sustituye sus `src` por las URLs
 * `draftfile.php/...` devueltas por Moodle para que persistan al guardar el formulario.
 */
export async function replaceEmbeddedDataImagesWithDraftUrls(params: {
  html: string;
  baseUrl: string;
  sessionKey: string;
  transport: MoodleWebTransport;
  sesskey: string;
  itemId: string;
  formHtml: string;
}): Promise<EmbeddedImageUploadResult> {
  if (!params.html || !params.html.includes('data:image/')) {
    return { html: params.html, uploadedCount: 0, uploadedUrls: [] };
  }

  const matches = Array.from(params.html.matchAll(DATA_IMAGE_SRC_RE));
  if (matches.length === 0) {
    return { html: params.html, uploadedCount: 0, uploadedUrls: [] };
  }

  const repoId = extractUploadRepoId(params.formHtml);
  const clientId = extractClientId(params.formHtml);
  const ctxId = extractContextId(params.formHtml);

  const cache = new Map<string, string>();
  const uploadedUrls: string[] = [];
  let imageCounter = 0;

  let resultHtml = params.html;
  // Reemplazar de atrás hacia adelante para conservar los índices exactos
  for (let i = matches.length - 1; i >= 0; i--) {
    const match = matches[i];
    const fullMatch = match[0];
    const prefix = match[1];
    const quote = match[2];
    const dataUri = match[3];
    const subtype = match[4];
    const rawBase64 = match[5].replace(/\s+/g, '');
    const matchIndex = match.index ?? -1;
    if (matchIndex < 0) continue;

    let draftUrl = cache.get(dataUri);
    if (!draftUrl) {
      imageCounter += 1;
      const { ext, mime } = extensionForImageSubtype(subtype);
      const fileName = `evapocket-img-${imageCounter}-${shortStableHash(rawBase64)}.${ext}`;
      const uploaded = await uploadDraftBinaryFile({
        baseUrl: params.baseUrl,
        sessionKey: params.sessionKey,
        transport: params.transport,
        sesskey: params.sesskey,
        itemId: params.itemId,
        repoId,
        clientId,
        ctxId,
        env: 'editor',
        fileName,
        contentType: mime,
        data: rawBase64,
      });
      draftUrl = uploaded.url;
      cache.set(dataUri, draftUrl);
      uploadedUrls.push(draftUrl);
    }

    const replacement = `${prefix}${quote}${draftUrl}${quote}`;
    resultHtml =
      resultHtml.slice(0, matchIndex) +
      replacement +
      resultHtml.slice(matchIndex + fullMatch.length);
  }

  return {
    html: resultHtml,
    uploadedCount: uploadedUrls.length,
    uploadedUrls,
  };
}
