export interface CodeSyntaxResult {
  valid: boolean;
  issues: string[];
}

export interface CodeMetrics {
  totalLines: number;
  codeLines: number;
  commentLines: number;
  blankLines: number;
  language: string;
  functionsCount?: number;
  classesCount?: number;
  loopsCount?: number;
  conditionalsCount?: number;
  importsCount?: number;
  hasDoctype?: boolean;
  hasTitle?: boolean;
  semanticTagsCount?: number;
}

export interface CodeStructures {
  functions?: Array<{ name: string; params?: string; line: number }>;
  classes?: Array<{ name: string; line: number }>;
  imports?: string[];
  semanticTagsUsed?: string[];
}

export interface CodeAnalysis {
  success: boolean;
  filename: string;
  metrics: CodeMetrics;
  syntax: CodeSyntaxResult;
  structures: CodeStructures;
  summaryText: string;
}

const CODE_EXTENSIONS = new Set([
  'py',
  'js',
  'jsx',
  'ts',
  'tsx',
  'html',
  'htm',
  'css',
  'sh',
  'bash',
]);

export function isSupportedCodeFile(filename: string): boolean {
  const ext = filename.toLowerCase().split('.').pop() || '';
  return CODE_EXTENSIONS.has(ext);
}

/**
 * Analizador estático ligero para código fuente (.py, .js, .ts, .html, .css, .sh).
 * Detecta errores sintácticos comunes sin ejecutar el código del alumno.
 */
export function analyzeCode(codeContent: string, filename = 'script.py'): CodeAnalysis {
  const lowerName = filename.toLowerCase();
  const lines = codeContent.split(/\r?\n/);

  let language = 'text';
  if (lowerName.endsWith('.py')) language = 'python';
  else if (lowerName.endsWith('.js') || lowerName.endsWith('.jsx')) language = 'javascript';
  else if (lowerName.endsWith('.ts') || lowerName.endsWith('.tsx')) language = 'typescript';
  else if (lowerName.endsWith('.html') || lowerName.endsWith('.htm')) language = 'html';
  else if (lowerName.endsWith('.css')) language = 'css';
  else if (lowerName.endsWith('.sh') || lowerName.endsWith('.bash')) language = 'bash';

  let blankLines = 0;
  let commentLines = 0;
  let codeLines = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      blankLines++;
    } else if (
      ((language === 'python' || language === 'bash') && trimmed.startsWith('#')) ||
      ((language === 'javascript' || language === 'typescript') &&
        (trimmed.startsWith('//') || trimmed.startsWith('/*'))) ||
      (language === 'html' && trimmed.startsWith('<!--')) ||
      (language === 'css' && trimmed.startsWith('/*'))
    ) {
      commentLines++;
    } else {
      codeLines++;
    }
  }

  let specific: {
    syntax: CodeSyntaxResult;
    metrics: Partial<CodeMetrics>;
    structures: CodeStructures;
  } = {
    syntax: { valid: true, issues: [] },
    metrics: {},
    structures: {},
  };

  if (language === 'python') {
    specific = analyzePython(lines);
  } else if (language === 'javascript' || language === 'typescript') {
    specific = analyzeJavaScript(lines);
  } else if (language === 'html') {
    specific = analyzeHtml(codeContent);
  }

  const metrics: CodeMetrics = {
    totalLines: lines.length,
    codeLines,
    commentLines,
    blankLines,
    language,
    ...specific.metrics,
  };

  const analysis: CodeAnalysis = {
    success: true,
    filename,
    metrics,
    syntax: specific.syntax,
    structures: specific.structures,
    summaryText: '',
  };

  analysis.summaryText = generateCodeMarkdownSummary(analysis);
  return analysis;
}

function analyzePython(lines: string[]) {
  const issues: string[] = [];
  const functions: Array<{ name: string; params: string; line: number }> = [];
  const classes: Array<{ name: string; line: number }> = [];
  const imports: string[] = [];
  let loopsCount = 0;
  let conditionalsCount = 0;

  let openParens = 0;
  let openBrackets = 0;
  let openBraces = 0;
  let usesTabs = false;
  let usesSpaces = false;

  lines.forEach((line, index) => {
    const lineNum = index + 1;
    const trimmed = line.trim();

    const leadingSpaces = line.match(/^[ \t]+/);
    if (leadingSpaces) {
      if (leadingSpaces[0].includes('\t')) usesTabs = true;
      if (leadingSpaces[0].includes(' ')) usesSpaces = true;
    }

    if (!trimmed || trimmed.startsWith('#')) return;

    // Quitar comentarios en línea para analizar delimitadores y ':'
    const codeOnly = trimmed.replace(/#.*$/, '').trim();

    for (const char of codeOnly) {
      if (char === '(') openParens++;
      else if (char === ')') openParens--;
      else if (char === '[') openBrackets++;
      else if (char === ']') openBrackets--;
      else if (char === '{') openBraces++;
      else if (char === '}') openBraces--;
    }

    const defMatch = codeOnly.match(/^def\s+([A-Za-z0-9_]+)\s*\((.*?)\)\s*:/);
    if (defMatch) {
      functions.push({ name: defMatch[1], params: defMatch[2], line: lineNum });
    } else if (codeOnly.startsWith('def ') && !codeOnly.endsWith(':')) {
      issues.push(`Línea ${lineNum}: Falta ':' al final de la definición de función: \`${codeOnly}\``);
    }

    const classMatch = codeOnly.match(/^class\s+([A-Za-z0-9_]+)/);
    if (classMatch) {
      classes.push({ name: classMatch[1], line: lineNum });
      if (!codeOnly.endsWith(':')) {
        issues.push(`Línea ${lineNum}: Falta ':' al final de la declaración de clase: \`${codeOnly}\``);
      }
    }

    if (codeOnly.startsWith('for ') || codeOnly.startsWith('while ')) {
      loopsCount++;
      if (!codeOnly.endsWith(':') && openParens === 0) {
        issues.push(`Línea ${lineNum}: Falta ':' al final del bucle: \`${codeOnly}\``);
      }
    }

    if (codeOnly.startsWith('if ') || codeOnly.startsWith('elif ') || codeOnly === 'else' || codeOnly === 'else:') {
      conditionalsCount++;
      if (!codeOnly.endsWith(':') && openParens === 0) {
        issues.push(`Línea ${lineNum}: Falta ':' al final de la condición: \`${codeOnly}\``);
      }
    }

    if (codeOnly.startsWith('import ') || codeOnly.startsWith('from ')) {
      imports.push(codeOnly);
    }
  });

  if (usesTabs && usesSpaces) {
    issues.push('Mezcla de tabuladores y espacios en el sangrado (puede provocar TabError/IndentationError).');
  }
  if (openParens !== 0) {
    issues.push(`Paréntesis desbalanceados (diferencia: ${openParens > 0 ? '+' : ''}${openParens}).`);
  }
  if (openBrackets !== 0) {
    issues.push(`Corchetes '[]' desbalanceados (diferencia: ${openBrackets > 0 ? '+' : ''}${openBrackets}).`);
  }
  if (openBraces !== 0) {
    issues.push(`Llaves '{}' desbalanceadas (diferencia: ${openBraces > 0 ? '+' : ''}${openBraces}).`);
  }

  return {
    syntax: { valid: issues.length === 0, issues },
    metrics: {
      functionsCount: functions.length,
      classesCount: classes.length,
      loopsCount,
      conditionalsCount,
      importsCount: imports.length,
    },
    structures: { functions, classes, imports },
  };
}

function analyzeJavaScript(lines: string[]) {
  const issues: string[] = [];
  const functions: Array<{ name: string; line: number }> = [];
  let openBraces = 0;
  let openParens = 0;
  let loopsCount = 0;
  let conditionalsCount = 0;

  lines.forEach((line, index) => {
    const lineNum = index + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//')) return;

    for (const char of trimmed) {
      if (char === '{') openBraces++;
      else if (char === '}') openBraces--;
      else if (char === '(') openParens++;
      else if (char === ')') openParens--;
    }

    const fnMatch = trimmed.match(
      /(?:function\s+([A-Za-z0-9_]+)|const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/
    );
    if (fnMatch) {
      functions.push({ name: fnMatch[1] || fnMatch[2], line: lineNum });
    }

    if (
      trimmed.startsWith('for ') ||
      trimmed.startsWith('for(') ||
      trimmed.startsWith('while ') ||
      trimmed.startsWith('while(')
    ) {
      loopsCount++;
    }

    if (
      trimmed.startsWith('if ') ||
      trimmed.startsWith('if(') ||
      trimmed.startsWith('else if') ||
      trimmed === 'else'
    ) {
      conditionalsCount++;
    }
  });

  if (openBraces !== 0) {
    issues.push(`Llaves '{}' desbalanceadas (diferencia: ${openBraces}).`);
  }
  if (openParens !== 0) {
    issues.push(`Paréntesis '()' desbalanceados (diferencia: ${openParens}).`);
  }

  return {
    syntax: { valid: issues.length === 0, issues },
    metrics: {
      functionsCount: functions.length,
      loopsCount,
      conditionalsCount,
    },
    structures: { functions },
  };
}

function analyzeHtml(htmlContent: string) {
  const issues: string[] = [];
  const lower = htmlContent.toLowerCase();

  const hasDoctype = lower.includes('<!doctype html>');
  const hasHtml = lower.includes('<html') && lower.includes('</html>');
  const hasBody = lower.includes('<body') && lower.includes('</body>');
  const hasTitle = lower.includes('<title') && lower.includes('</title>');

  if (!hasDoctype) issues.push('Falta la declaración estándar `<!DOCTYPE html>`.');
  if (!hasHtml) issues.push('Faltan etiquetas estructurales `<html>` o `</html>`.');
  if (!hasBody) issues.push('Falta el cuerpo del documento `<body>` o `</body>`.');
  if (!hasTitle) issues.push('Falta la etiqueta `<title>` dentro del `<head>`.');

  const semanticTags = ['header', 'nav', 'main', 'section', 'article', 'footer', 'aside'];
  const detectedSemantics = semanticTags.filter((tag) => lower.includes(`<${tag}`));

  return {
    syntax: { valid: issues.length === 0, issues },
    metrics: {
      hasDoctype,
      hasTitle,
      semanticTagsCount: detectedSemantics.length,
    },
    structures: {
      semanticTagsUsed: detectedSemantics,
    },
  };
}

export function generateCodeMarkdownSummary(analysis: CodeAnalysis): string {
  const { filename, metrics, syntax, structures } = analysis;
  const lines = [
    `Análisis estático de \`${filename}\` (${metrics.language.toUpperCase()}):`,
    `- Líneas: ${metrics.totalLines} totales (${metrics.codeLines} código, ${metrics.commentLines} comentarios)`,
  ];

  if (metrics.functionsCount !== undefined) {
    lines.push(
      `- Funciones (${metrics.functionsCount}): ${structures.functions?.map((f) => f.name).join(', ') || 'Ninguna'}`
    );
  }
  if (metrics.loopsCount !== undefined) {
    lines.push(`- Bucles: ${metrics.loopsCount} | Condicionales: ${metrics.conditionalsCount ?? 0}`);
  }
  if (metrics.semanticTagsCount !== undefined) {
    lines.push(
      `- Etiquetas semánticas HTML5: ${structures.semanticTagsUsed?.join(', ') || 'Ninguna'}`
    );
  }

  if (syntax.valid) {
    lines.push(`- Diagnóstico sintáctico: OK (sin errores aparentes).`);
  } else {
    lines.push(`- ERRORES DE SINTAXIS DETECTADOS (${syntax.issues.length}):`);
    for (const iss of syntax.issues) {
      lines.push(`  - ${iss}`);
    }
  }

  return lines.join('\n');
}
