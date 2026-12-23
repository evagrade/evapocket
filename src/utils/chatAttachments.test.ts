import { describe, it, expect } from 'vitest';
import {
  buildMessageWithAttachments,
  extractChatAttachment,
  MAX_ATTACHMENT_BYTES,
} from './chatAttachments';

describe('chatAttachments', () => {
  it('extrae texto de un archivo Markdown/texto local y construye displayText limpio + llmPrompt completo', async () => {
    const mdContent = '# Hoja de ruta 4º ESO\n\n## Semana 1\n- Introducción a HTML5\n- Práctica 1';
    const file = new File([mdContent], 'hoja_de_ruta_4ESO.md', { type: 'text/markdown' });

    const att = await extractChatAttachment(file);
    expect(att.fileName).toBe('hoja_de_ruta_4ESO.md');
    expect(att.extractedText).toContain('Semana 1');
    expect(att.extractedText).toContain('Introducción a HTML5');

    const built = buildMessageWithAttachments('Planifica las semanas 1 y 2', [att]);
    expect(built.displayText).toBe('Planifica las semanas 1 y 2\n\n📎 hoja_de_ruta_4ESO.md');
    expect(built.llmPrompt).toContain('Planifica las semanas 1 y 2');
    expect(built.llmPrompt).toContain('ARCHIVO ADJUNTO: hoja_de_ruta_4ESO.md');
    expect(built.llmPrompt).toContain('Introducción a HTML5');
  });

  it('rechaza archivos mayores al límite de 10 MB', async () => {
    const bigFile = new File(['x'], 'enorme.pdf', { type: 'application/pdf' });
    Object.defineProperty(bigFile, 'size', { value: MAX_ATTACHMENT_BYTES + 1 });

    await expect(extractChatAttachment(bigFile)).rejects.toThrow(/supera el límite/i);
  });
});
