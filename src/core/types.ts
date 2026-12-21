export type ApiProtocol = 'openai' | 'anthropic';

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ContextAttachment {
  id: string;
  kind: 'file' | 'selection' | 'diff' | 'diagnostics';
  label: string;
  path?: string;
  language?: string;
  content: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: number;
  model?: string;
  latencyMs?: number;
  usage?: TokenUsage;
  attachments?: ContextAttachment[];
  error?: {
    httpStatus?: number;
    code?: string;
    message: string;
    recovery?: string;
  };
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface ModelInfo {
  id: string;
  ownedBy?: string;
  contextWindow?: number;
  created?: number;
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
}

export interface CompletionRequest {
  model: string;
  messages: Array<{ role: ChatRole; content: string }>;
  temperature: number;
  maxTokens: number;
  systemPrompt?: string;
  stream: boolean;
  signal?: AbortSignal;
}

export interface StreamChunk {
  textDelta?: string;
  usage?: TokenUsage;
  finishReason?: string;
}

export interface CompletionResult {
  content: string;
  model: string;
  latencyMs: number;
  usage?: TokenUsage;
}

export interface ExtensionSettings {
  baseUrl: string;
  anthropicBaseUrl: string;
  protocol: ApiProtocol;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  requestTimeoutMs: number;
  inlineCompletionsEnabled: boolean;
  inlineCompletionsDebounceMs: number;
  inlineCompletionsMaxTokens: number;
  maxHistoryConversations: number;
  maxContextFileBytes: number;
}

export interface ParsPackApiError {
  httpStatus: number;
  code: string;
  message: string;
  recovery: string;
  retryable: boolean;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  modelCount?: number;
  protocol: ApiProtocol;
  baseUrl: string;
  error?: ParsPackApiError;
}

export interface SessionUsageSnapshot {
  requestCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  lastLatencyMs?: number;
}
