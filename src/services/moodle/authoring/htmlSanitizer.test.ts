import { describe, it, expect } from 'vitest';
import { sanitizePreviewHtml } from './htmlSanitizer';

describe('sanitizePreviewHtml', () => {
  it('conserva HTML semántico limpio (Bootstrap, listas, encabezados)', () => {
    const html = '<div class="card"><h3>Reto 1</h3><p>Entrega tu <strong>poema</strong>.</p></div>';
    expect(sanitizePreviewHtml(html)).toBe(html);
  });

  it('elimina scripts, iframes, atributos on* y enlaces javascript:', () => {
    const dirty =
      '<div onclick="alert(1)"><script>evil()</script><iframe src="https://x"></iframe><a href="javascript:alert(2)">Click</a><img src="x" onerror="steal()" /></div>';
    const clean = sanitizePreviewHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
  });
});
