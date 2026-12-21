export type ApiProtocol = 'openai' | 'anthropic';

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export type ShellApprovalMode = 'ask' | 'auto' | 'disabled';

export interface ToolCallRequest {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface ShellExecutionRecord {
  id: string;
  command: string;
  cwd: string;
  status: 'pending' | 'running' | 'completed' | 'denied' | 'failed';
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  durationMs?: number;
  truncated?: boolean;
  timedOut?: boolean;
}

export interface ShellExecutionResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  cwd: string;
  truncated: boolean;
  timedOut: boolean;
}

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
  toolCalls?: ToolCallRequest[];
  toolCallId?: string;
  shellRuns?: ShellExecutionRecord[];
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

export interface ApiMessageParam {
  role: ChatRole;
  content: string;
  toolCalls?: ToolCallRequest[];
  toolCallId?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface CompletionRequest {
  model: string;
  messages: ApiMessageParam[];
  temperature: number;
  maxTokens: number;
  systemPrompt?: string;
  stream: boolean;
  signal?: AbortSignal;
  tools?: ToolDefinition[];
  toolChoice?: 'auto' | 'none';
}

export interface StreamChunk {
  textDelta?: string;
  usage?: TokenUsage;
  finishReason?: string;
  toolCalls?: ToolCallRequest[];
}

export interface CompletionResult {
  content: string;
  model: string;
  latencyMs: number;
  usage?: TokenUsage;
  toolCalls?: ToolCallRequest[];
  finishReason?: string;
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
  shellApprovalMode: ShellApprovalMode;
  shellTimeoutMs: number;
  shellMaxOutputBytes: number;
  shellMaxRounds: number;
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
