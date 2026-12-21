import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  IHistoryStore,
  IProviderFactory,
  ISecretKeyStore,
  ISettingsService,
} from '../core/interfaces.js';
import { ChatMessage, ContextAttachment, Conversation, TokenUsage } from '../core/types.js';
import { formatErrorAsParsPackError } from '../api/errorCatalog.js';
import { ContextService } from './contextService.js';
import { UsageTracker } from './usageTracker.js';

export interface ChatStreamCallbacks {
  onConversationUpdate: (conversation: Conversation) => void;
  onStreamDelta: (conversationId: string, messageId: string, delta: string) => void;
  onStreamEnd: (conversation: Conversation, messageId: string, streaming: boolean) => void;
  onStatusChange: (busy: boolean) => void;
}

export class ChatController {
  private activeConversation: Conversation;
  private activeAbort?: AbortController;

  constructor(
    private readonly settingsService: ISettingsService,
    private readonly secretStore: ISecretKeyStore,
    private readonly providerFactory: IProviderFactory,
    private readonly historyStore: IHistoryStore,
    private readonly contextService: ContextService,
    private readonly usageTracker: UsageTracker,
    private readonly output: vscode.OutputChannel
  ) {
    const existing = this.historyStore.listConversations();
    this.activeConversation = existing[0] ?? this.createEmptyConversation();
  }

  public getActiveConversation(): Conversation {
    return this.activeConversation;
  }

  public isStreaming(): boolean {
    return Boolean(this.activeAbort);
  }

  public newConversation(): Conversation {
    this.stopGeneration();
    this.activeConversation = this.createEmptyConversation();
    return this.activeConversation;
  }

  public loadConversation(id: string): Conversation | undefined {
    const found = this.historyStore.getConversation(id);
    if (!found) {
      return undefined;
    }
    this.stopGeneration();
    this.activeConversation = found;
    return found;
  }

  public stopGeneration(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = undefined;
    }
  }

  public async sendMessage(
    prompt: string,
    attachments: ContextAttachment[],
    callbacks: ChatStreamCallbacks
  ): Promise<void> {
    const trimmed = prompt.trim();
    if (!trimmed) {
      return;
    }

    this.stopGeneration();

    const settings = this.settingsService.getSettings();
    const apiKey = await this.secretStore.getApiKey();

    const userMsg: ChatMessage = {
      id: randomUUID(),
      role: 'user',
      content: trimmed,
      createdAt: Date.now(),
      attachments: attachments.length > 0 ? attachments : undefined,
    };

    if (this.activeConversation.messages.length === 0) {
      this.activeConversation.title = trimmed.slice(0, 64);
    }
    this.activeConversation.messages.push(userMsg);
    this.activeConversation.updatedAt = Date.now();

    const assistantMsg: ChatMessage = {
      id: randomUUID(),
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
      model: settings.model,
    };
    this.activeConversation.messages.push(assistantMsg);
    callbacks.onConversationUpdate(this.activeConversation);

    if (!apiKey) {
      assistantMsg.error = {
        httpStatus: 401,
        code: 'missing_api_key',
        message: 'API key is not configured.',
        recovery: 'Open Connection settings or run "ParsPack Code: Set API Key".',
      };
      this.activeConversation.updatedAt = Date.now();
      await this.historyStore.saveConversation(this.activeConversation);
      callbacks.onStreamEnd(this.activeConversation, assistantMsg.id, false);
      return;
    }

    const abortController = new AbortController();
    this.activeAbort = abortController;
    callbacks.onStatusChange(true);

    let lastUsage: TokenUsage | undefined;

    try {
      const baseUrl = this.settingsService.getActiveBaseUrl(settings);
      const provider = this.providerFactory.create(settings.protocol);

      const apiMessages = this.activeConversation.messages
        .filter((m) => m.id !== assistantMsg.id && !m.error)
        .map((m) => {
          if (m.role === 'user' && m.attachments && m.attachments.length > 0) {
            const attached = this.contextService.formatAttachmentsForPrompt(m.attachments);
            return {
              role: m.role,
              content: `${attached}\n\n${m.content}`,
            };
          }
          return { role: m.role, content: m.content };
        });

      const result = await provider.streamChat(
        apiKey,
        baseUrl,
        {
          model: settings.model,
          messages: apiMessages,
          temperature: settings.temperature,
          maxTokens: settings.maxTokens,
          systemPrompt: settings.systemPrompt,
          stream: true,
          signal: abortController.signal,
        },
        settings.requestTimeoutMs,
        (chunk) => {
          if (chunk.textDelta) {
            assistantMsg.content += chunk.textDelta;
            callbacks.onStreamDelta(this.activeConversation.id, assistantMsg.id, chunk.textDelta);
          }
          if (chunk.usage) {
            lastUsage = chunk.usage;
          }
        }
      );

      assistantMsg.latencyMs = result.latencyMs;
      assistantMsg.usage = result.usage ?? lastUsage;
      assistantMsg.model = result.model;
      this.usageTracker.record(assistantMsg.usage, result.latencyMs);
    } catch (err) {
      const parsed = formatErrorAsParsPackError(err);
      this.output.appendLine(`[chat] ${parsed.code} (HTTP ${parsed.httpStatus}): ${parsed.message}`);
      if (parsed.code === 'request_aborted') {
        if (!assistantMsg.content) {
          assistantMsg.content = '_Generation stopped._';
        }
      } else {
        assistantMsg.error = {
          httpStatus: parsed.httpStatus || undefined,
          code: parsed.code,
          message: parsed.message,
          recovery: parsed.recovery,
        };
      }
    } finally {
      if (this.activeAbort === abortController) {
        this.activeAbort = undefined;
      }
      this.activeConversation.updatedAt = Date.now();
      await this.historyStore.saveConversation(this.activeConversation);
      callbacks.onStatusChange(false);
      callbacks.onStreamEnd(this.activeConversation, assistantMsg.id, false);
    }
  }

  private createEmptyConversation(): Conversation {
    const now = Date.now();
    return {
      id: randomUUID(),
      title: 'New chat',
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
  }
}
