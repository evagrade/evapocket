export type GradePublishMode = 'draft_only' | 'confirm' | 'direct';
export type DoubleCheckGradingMode = 'off' | 'low_confidence' | 'always';

export interface AiEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  models?: string[];
}

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature?: number;
  systemPrompt?: string;
  gradePublishMode?: GradePublishMode;
  /** Si es true (por defecto), añade el desglose por criterios de la rúbrica al texto del feedback del alumno. */
  includeRubricBreakdownInFeedback?: boolean;
  /** Doble corrección opcional para contrastar la nota antes de proponerla al docente. */
  doubleCheckGradingMode?: DoubleCheckGradingMode;
}

export interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string; // JSON string
  };
  /** Campos extra específicos del proveedor (p. ej. `google.thought_signature` en Gemini 2.5/3). */
  extra_content?: Record<string, unknown>;
}

export type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | OpenAiContentPart[] | null;
  reasoning_content?: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface OpenAiFunctionDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface OpenAiTool {
  type: 'function';
  function: OpenAiFunctionDefinition;
}

export interface OpenAiChatCompletionChoice {
  index: number;
  message: OpenAiMessage;
  finish_reason: 'stop' | 'tool_calls' | 'length' | string;
}

export interface OpenAiChatCompletionResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: OpenAiChatCompletionChoice[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}
