import type { ScratchAnalysis } from './SubmissionAnalyzer';

export interface SimilaritySubmission {
  studentId: number;
  studentName: string;
  filename?: string;
  text?: string;
  scratchAnalysis?: ScratchAnalysis;
}

export interface PairwiseComparison {
  similarity: number;
  matchType: string;
  details: string;
}

export interface FlaggedPair {
  studentA: { id: number; name: string };
  studentB: { id: number; name: string };
  similarity: number;
  percentage: number;
  matchType: string;
  details: string;
}

export interface CohortSimilarityReport {
  totalAnalyzed: number;
  flaggedCount: number;
  threshold: number;
  flaggedPairs: FlaggedPair[];
}

export function normalizeText(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCode(code: string, language = 'python'): string {
  if (!code) return '';

  const lang = language.toLowerCase();
  const isPythonOrBash = lang === 'python' || lang === 'py' || lang === 'bash' || lang === 'sh';
  const isCStyle =
    lang === 'javascript' ||
    lang === 'js' ||
    lang === 'ts' ||
    lang === 'tsx' ||
    lang === 'jsx' ||
    lang === 'c' ||
    lang === 'cpp';

  const cleanLines: string[] = [];
  for (let line of code.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (isPythonOrBash) {
      if (trimmed.startsWith('#')) continue;
      const hashIdx = line.indexOf('#');
      if (hashIdx !== -1) line = line.slice(0, hashIdx);
    }

    if (isCStyle) {
      if (trimmed.startsWith('//') || trimmed.startsWith('/*')) continue;
      const slashIdx = line.indexOf('//');
      if (slashIdx !== -1) line = line.slice(0, slashIdx);
    }

    const normalized = line.replace(/\s+/g, ' ').trim();
    if (normalized) {
      cleanLines.push(normalized);
    }
  }

  return cleanLines.join('\n');
}

export function calculateJaccardSimilarity(textA: string, textB: string, n = 3): number {
  const normA = normalizeText(textA);
  const normB = normalizeText(textB);

  if (!normA || !normB) return 0.0;
  if (normA === normB) return 1.0;

  const wordsA = normA.split(' ');
  const wordsB = normB.split(' ');
  const effectiveN = wordsA.length < n || wordsB.length < n ? 1 : n;

  const getShingles = (words: string[], k: number): Set<string> => {
    const set = new Set<string>();
    for (let i = 0; i <= words.length - k; i++) {
      set.add(words.slice(i, i + k).join(' '));
    }
    return set;
  };

  const shinglesA = getShingles(wordsA, effectiveN);
  const shinglesB = getShingles(wordsB, effectiveN);
  if (shinglesA.size === 0 || shinglesB.size === 0) return 0.0;

  let intersection = 0;
  for (const s of shinglesA) {
    if (shinglesB.has(s)) intersection++;
  }

  const union = shinglesA.size + shinglesB.size - intersection;
  return union === 0 ? 0.0 : Number((intersection / union).toFixed(3));
}

export function calculateScratchSimilarity(a: ScratchAnalysis, b: ScratchAnalysis): number {
  if (a.totalBlocks === 0 && b.totalBlocks === 0) return 1.0;
  if (a.totalBlocks === 0 || b.totalBlocks === 0) return 0.0;

  // 1. Similitud de volumen de bloques y sprites
  const diffBlocks = Math.abs(a.totalBlocks - b.totalBlocks) / Math.max(a.totalBlocks, b.totalBlocks);
  const diffSprites =
    Math.abs(a.totalSprites - b.totalSprites) / Math.max(a.totalSprites || 1, b.totalSprites || 1);
  const metricSim = Math.max(0, 1 - (diffBlocks * 0.65 + diffSprites * 0.35));

  // 2. Similitud de categorías de bloques (distribución de opcodes)
  const allCats = new Set([
    ...Object.keys(a.blockCategories || {}),
    ...Object.keys(b.blockCategories || {}),
  ]);
  let catMin = 0;
  let catMax = 0;
  for (const cat of allCats) {
    const ca = a.blockCategories?.[cat] || 0;
    const cb = b.blockCategories?.[cat] || 0;
    catMin += Math.min(ca, cb);
    catMax += Math.max(ca, cb);
  }
  const catSim = catMax > 0 ? catMin / catMax : 1.0;

  // 3. Coincidencia de variables y sprites
  const setVarsA = new Set([...a.variables, ...a.sprites]);
  const setVarsB = new Set([...b.variables, ...b.sprites]);
  let matches = 0;
  for (const v of setVarsA) {
    if (setVarsB.has(v)) matches++;
  }
  const union = setVarsA.size + setVarsB.size - matches;
  const varSim = union > 0 ? matches / union : 1.0;

  const finalSim = metricSim * 0.35 + catSim * 0.4 + varSim * 0.25;
  return Number(Math.min(1.0, Math.max(0.0, finalSim)).toFixed(3));
}

export function compareTwoSubmissions(
  subA: SimilaritySubmission,
  subB: SimilaritySubmission
): PairwiseComparison {
  const textA = (subA.text || '').trim();
  const textB = (subB.text || '').trim();

  if (subA.scratchAnalysis && subB.scratchAnalysis) {
    const sim = calculateScratchSimilarity(subA.scratchAnalysis, subB.scratchAnalysis);
    return {
      similarity: sim,
      matchType: sim >= 0.85 ? 'high_scratch_structure' : 'scratch_partial',
      details: `Similitud estructural en Scratch: ${Math.round(sim * 100)}% (bloques, categorías y variables).`,
    };
  }

  if (textA && textA === textB) {
    return {
      similarity: 1.0,
      matchType: 'identical',
      details: 'Entregas 100% idénticas carácter por carácter.',
    };
  }

  const isCode =
    Boolean(subA.filename && /\.(py|js|jsx|ts|tsx|html|htm|css|cpp|c|sh)$/i.test(subA.filename)) ||
    Boolean(subB.filename && /\.(py|js|jsx|ts|tsx|html|htm|css|cpp|c|sh)$/i.test(subB.filename));

  if (isCode) {
    const lang = (subA.filename || subB.filename || '').split('.').pop() || 'python';
    const normA = normalizeCode(textA, lang);
    const normB = normalizeCode(textB, lang);

    if (normA && normA === normB) {
      return {
        similarity: 1.0,
        matchType: 'identical_code_normalized',
        details: 'Código idéntico tras eliminar comentarios y sangrado decorativo.',
      };
    }

    const sim = calculateJaccardSimilarity(normA, normB, 4);
    return {
      similarity: sim,
      matchType: sim >= 0.85 ? 'high_code_similarity' : 'code_partial',
      details: `Similitud estructural en código: ${Math.round(sim * 100)}%.`,
    };
  }

  const sim = calculateJaccardSimilarity(textA, textB, 3);
  return {
    similarity: sim,
    matchType: sim >= 0.85 ? 'high_text_overlap' : 'text_partial',
    details: `Similitud textual: ${Math.round(sim * 100)}%.`,
  };
}

export function analyzeCohortSimilarity(
  submissions: SimilaritySubmission[],
  threshold = 0.8
): CohortSimilarityReport {
  if (submissions.length < 2) {
    return {
      totalAnalyzed: submissions.length,
      flaggedCount: 0,
      threshold,
      flaggedPairs: [],
    };
  }

  const flaggedPairs: FlaggedPair[] = [];

  for (let i = 0; i < submissions.length; i++) {
    for (let j = i + 1; j < submissions.length; j++) {
      const subA = submissions[i];
      const subB = submissions[j];
      if (subA.studentId === subB.studentId) continue;

      const comp = compareTwoSubmissions(subA, subB);
      if (comp.similarity >= threshold) {
        flaggedPairs.push({
          studentA: { id: subA.studentId, name: subA.studentName },
          studentB: { id: subB.studentId, name: subB.studentName },
          similarity: comp.similarity,
          percentage: Math.round(comp.similarity * 100),
          matchType: comp.matchType,
          details: comp.details,
        });
      }
    }
  }

  flaggedPairs.sort((a, b) => b.similarity - a.similarity);

  return {
    totalAnalyzed: submissions.length,
    flaggedCount: flaggedPairs.length,
    threshold,
    flaggedPairs,
  };
}
