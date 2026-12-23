import { SubmissionAnalyzer } from '../services/analyzer/SubmissionAnalyzer';

export interface ChatFileAttachment {
  id: string;
  fileName: string;
  fileType: string;
  sizeBytes: number;
  extractedText: string;
  warning?: string;
}

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_ATTACHMENT_CHARS = 18_000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 4;

export const CHAT_ATTACHMENT_ACCEPT =
  '.md,.txt,.pdf,.docx,.odt,.pptx,.odp,.xlsx,.ods,.csv,.py,.js,.ts,.html,.css,.json,.xml,.sb3,.zip';

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error || new Error('Error leyendo el archivo'));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Analiza un archivo local seleccionado por el docente (100 % client-side)
 * reutilizando `SubmissionAnalyzer` y devuelve su texto listo para el contexto del chat.
 */
export async function extractChatAttachment(file: File): Promise<ChatFileAttachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error(`"${file.name}" supera el límite de 10 MB.`);
  }

  const bytes = await readFileBytes(file);
  const analysis = await SubmissionAnalyzer.analyzeFile(file.name, bytes, file.type);

  const rawText = analysis.isScratch ? analysis.summary : analysis.content || '';
  const trimmed = rawText.trim();
  const truncated =
    trimmed.length > MAX_ATTACHMENT_CHARS
      ? `${trimmed.slice(0, MAX_ATTACHMENT_CHARS)}\n\n[... contenido truncado a ${MAX_ATTACHMENT_CHARS} caracteres ...]`
      : trimmed;

  return {
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fileName: file.name,
    fileType: analysis.isScratch ? 'scratch' : analysis.fileType,
    sizeBytes: file.size,
    extractedText: truncated,
    warning: analysis.readabilityWarning,
  };
}

/**
 * Construye el texto compacto visible en la burbuja del chat y el prompt completo
 * con el contenido de los archivos adjuntos para enviar al LLM.
 */
export function buildMessageWithAttachments(
  userText: string,
  attachments: ChatFileAttachment[]
): { displayText: string; llmPrompt: string } {
  const cleanUser = userText.trim();
  if (!attachments || attachments.length === 0) {
    return { displayText: cleanUser, llmPrompt: cleanUser };
  }

  const badges = attachments.map((a) => `📎 ${a.fileName}`).join(' · ');
  const displayText = cleanUser ? `${cleanUser}\n\n${badges}` : badges;

  const fileBlocks = attachments
    .map(
      (a) =>
        `--- ARCHIVO ADJUNTO: ${a.fileName} (${a.fileType}) ---\n${a.extractedText || '(sin texto extraíble)'}\n--- FIN ARCHIVO: ${a.fileName} ---`
    )
    .join('\n\n');

  const promptLead =
    cleanUser || 'Analiza el archivo adjunto y dime cómo quieres que trabajemos con él en Moodle.';

  return {
    displayText,
    llmPrompt: `${promptLead}\n\n${fileBlocks}`,
  };
}
