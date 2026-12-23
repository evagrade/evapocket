/**
 * Sanitizador ligero y estricto para mostrar vistas previas HTML de tareas y páginas
 * de Moodle dentro del chat sin riesgo de XSS.
 * Elimina etiquetas ejecutables/embebidas, atributos `on*` y URLs `javascript:` / `data:text/html`.
 */
export function sanitizePreviewHtml(rawHtml: string): string {
  if (!rawHtml) return '';

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    const forbiddenTags = ['script', 'style', 'iframe', 'object', 'embed', 'form', 'link', 'meta', 'base'];
    for (const tag of forbiddenTags) {
      doc.querySelectorAll(tag).forEach((el) => el.remove());
    }

    const allElements = doc.body.querySelectorAll('*');
    allElements.forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim();
        if (name.startsWith('on') || name === 'srcdoc') {
          el.removeAttribute(attr.name);
          continue;
        }
        if (
          (name === 'href' || name === 'src' || name === 'action' || name === 'formaction') &&
          /^(?:javascript|vbscript|data\s*:\s*text\/html)/i.test(val)
        ) {
          el.removeAttribute(attr.name);
        }
      }
    });

    return doc.body.innerHTML;
  }

  // Fallback regex si DOMParser no está disponible
  return rawHtml
    .replace(/<(script|style|iframe|object|embed|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
}
