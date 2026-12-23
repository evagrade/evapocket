export type ModelVisionSupport = boolean | 'unknown';

const VISION_MODEL_PATTERNS: readonly RegExp[] = [
  /(?:^|[/:-])gemini-(?:1\.5|2|3|pro-vision)/i,
  /(?:^|[/:-])gpt-(?:4o|4\.1|4\.5|5)/i,
  /(?:^|[/:-])o(?:1|3|4)(?:-|$)/i,
  /(?:^|[/:-])claude-(?:3|4|sonnet-4|opus-4|haiku-4)/i,
  /(?:^|[/:-])llama-4/i,
  /(?:^|[/:-])gemma-?3/i,
  /(?:^|[/:-])(?:llava|bakllava|moondream|pixtral|minicpm-v)/i,
  /(?:^|[/:-])nova-(?:lite|pro)/i,
  /(?:^|[/:-])grok-(?:2-vision|3|4)/i,
  /(?:-vision|-vl)(?:$|[-:@])/i,
];

const TEXT_ONLY_MODEL_PATTERNS: readonly RegExp[] = [
  /(?:^|[/:-])llama-?3(?:\.[013])?(?:-|$)/i,
  /(?:^|[/:-])deepseek/i,
  /(?:^|[/:-])qwen/i,
  /(?:^|[/:-])(?:mistral-7b|mixtral|codellama|starcoder|codestral)/i,
  /(?:^|[/:-])(?:phi-?3|gemma-?2|gpt-3\.5)/i,
];

/**
 * Estima si el modelo configurado soporta entrada multimodal (imágenes).
 * Devuelve `true` para modelos multimodales conocidos, `false` para modelos solo-texto
 * conocidos y `'unknown'` si no se puede determinar con certeza.
 */
export function modelSupportsVision(modelName?: string): ModelVisionSupport {
  const normalized = (modelName || '').trim().toLowerCase();
  if (!normalized) return 'unknown';

  if (VISION_MODEL_PATTERNS.some((re) => re.test(normalized))) {
    return true;
  }

  if (TEXT_ONLY_MODEL_PATTERNS.some((re) => re.test(normalized))) {
    return false;
  }

  return 'unknown';
}
