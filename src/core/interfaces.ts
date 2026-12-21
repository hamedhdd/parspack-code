import {
  ApiProtocol,
  CompletionRequest,
  CompletionResult,
  ContextAttachment,
  Conversation,
  ExtensionSettings,
  ModelInfo,
  ShellExecutionResult,
  StreamChunk,
  TokenUsage,
} from './types.js';

export interface ILLMProvider {
  readonly protocol: ApiProtocol;
  listModels(apiKey: string, baseUrl: string, timeoutMs: number, signal?: AbortSignal): Promise<ModelInfo[]>;
  streamChat(
    apiKey: string,
    baseUrl: string,
    request: CompletionRequest,
    timeoutMs: number,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<CompletionResult>;
  complete(
    apiKey: string,
    baseUrl: string,
    request: CompletionRequest,
    timeoutMs: number
  ): Promise<CompletionResult>;
}

export interface IProviderFactory {
  create(protocol: ApiProtocol): ILLMProvider;
}

export interface ISecretKeyStore {
  getApiKey(): Promise<string | undefined>;
  setApiKey(apiKey: string): Promise<void>;
  clearApiKey(): Promise<void>;
  hasApiKey(): Promise<boolean>;
  getKeySource(): Promise<'secretStorage' | 'env' | 'none'>;
}

export interface ISettingsService {
  getSettings(): ExtensionSettings;
  getActiveBaseUrl(settings?: ExtensionSettings): string;
  updateSetting<K extends keyof ExtensionSettings>(key: K, value: ExtensionSettings[K]): Promise<void>;
}

export interface IHistoryStore {
  listConversations(): Conversation[];
  getConversation(id: string): Conversation | undefined;
  saveConversation(conversation: Conversation): Promise<void>;
  deleteConversation(id: string): Promise<void>;
  clearAll(): Promise<void>;
}

export interface IShellExecutor {
  getWorkingDirectory(): string;
  execute(
    command: string,
    options: { timeoutMs: number; maxOutputBytes: number; cwd?: string; signal?: AbortSignal }
  ): Promise<ShellExecutionResult>;
}

export interface IContextFormatter {
  formatAttachmentsForPrompt(attachments: ContextAttachment[]): string;
}

export interface IUsageRecorder {
  record(usage: TokenUsage | undefined, latencyMs: number): void;
}

export interface ILogger {
  appendLine(value: string): void;
}
