import { randomUUID } from 'node:crypto';
import {
  IContextFormatter,
  IHistoryStore,
  ILogger,
  IProviderFactory,
  ISecretKeyStore,
  ISettingsService,
  IShellExecutor,
  IUsageRecorder,
} from '../core/interfaces.js';
import {
  ApiMessageParam,
  ChatMessage,
  ContextAttachment,
  Conversation,
  ShellExecutionRecord,
  TokenUsage,
} from '../core/types.js';
import { formatErrorAsParsPackError } from '../api/errorCatalog.js';
import { SHELL_TOOL_DEFINITION, SHELL_TOOL_NAME } from './shellExecutor.js';

export interface ChatStreamCallbacks {
  onConversationUpdate: (conversation: Conversation) => void;
  onStreamDelta: (conversationId: string, messageId: string, delta: string) => void;
  onStreamEnd: (conversation: Conversation, messageId: string, streaming: boolean) => void;
  onStatusChange: (busy: boolean) => void;
}

interface PendingApproval {
  resolve: (approved: boolean) => void;
}

export class ChatController {
  private activeConversation: Conversation;
  private activeAbort?: AbortController;
  private activeTurnPromise?: Promise<void>;
  private readonly pendingApprovals = new Map<string, PendingApproval>();

  constructor(
    private readonly settingsService: ISettingsService,
    private readonly secretStore: ISecretKeyStore,
    private readonly providerFactory: IProviderFactory,
    private readonly historyStore: IHistoryStore,
    private readonly contextFormatter: IContextFormatter,
    private readonly shellExecutor: IShellExecutor,
    private readonly usageRecorder: IUsageRecorder,
    private readonly output: ILogger
  ) {
    const existing = this.historyStore.listConversations();
    this.activeConversation = existing[0] ?? this.createEmptyConversation();
  }

  public getActiveConversation(): Conversation {
    return this.activeConversation;
  }

  public isStreaming(): boolean {
    return Boolean(this.activeAbort && !this.activeAbort.signal.aborted);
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

  public resolveShellApproval(shellRunId: string, approved: boolean): void {
    const pending = this.pendingApprovals.get(shellRunId);
    if (pending) {
      this.pendingApprovals.delete(shellRunId);
      pending.resolve(approved);
    }
  }

  public stopGeneration(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
    }
    for (const [id, pending] of this.pendingApprovals.entries()) {
      this.pendingApprovals.delete(id);
      pending.resolve(false);
    }
  }

  public async retryLastMessage(callbacks: ChatStreamCallbacks): Promise<void> {
    if (this.isStreaming()) {
      return;
    }
    const msgs = this.activeConversation.messages;
    let lastUserIdx = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx < 0) {
      return;
    }
    const lastUser = msgs[lastUserIdx];
    this.activeConversation.messages = msgs.slice(0, lastUserIdx);
    await this.sendMessage(lastUser.content, lastUser.attachments ?? [], callbacks);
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

    // Abort any prior turn and wait for its cleanup/save to finish before starting a new turn.
    this.stopGeneration();
    if (this.activeTurnPromise) {
      try {
        await this.activeTurnPromise;
      } catch {
        // Prior turn errors are already handled internally.
      }
    }

    // Capture the target conversation once so switching chats mid-turn cannot corrupt another chat.
    const conv = this.activeConversation;

    const turnPromise = /^\/sh\s+/i.test(trimmed)
      ? this.runDirectShellCommand(conv, trimmed.replace(/^\/sh\s+/i, '').trim(), callbacks)
      : this.runChatTurn(conv, trimmed, attachments, callbacks);

    this.activeTurnPromise = turnPromise;
    try {
      await turnPromise;
    } finally {
      if (this.activeTurnPromise === turnPromise) {
        this.activeTurnPromise = undefined;
      }
    }
  }

  private async runChatTurn(
    conv: Conversation,
    trimmed: string,
    attachments: ContextAttachment[],
    callbacks: ChatStreamCallbacks
  ): Promise<void> {
    const settings = this.settingsService.getSettings();
    const apiKey = await this.secretStore.getApiKey();

    const userMsg: ChatMessage = {
      id: randomUUID(),
      role: 'user',
      content: trimmed,
      createdAt: Date.now(),
      attachments: attachments.length > 0 ? attachments : undefined,
    };

    if (conv.messages.length === 0) {
      conv.title = trimmed.slice(0, 64);
    }
    conv.messages.push(userMsg);
    conv.updatedAt = Date.now();

    const isStillActive = () => this.activeConversation.id === conv.id;

    if (!apiKey) {
      const assistantMsg: ChatMessage = {
        id: randomUUID(),
        role: 'assistant',
        content: '',
        createdAt: Date.now(),
        model: settings.model,
        error: {
          httpStatus: 401,
          code: 'missing_api_key',
          message: 'API key is not configured.',
          recovery: 'Open Settings or run "ParsPack Code: Set API Key".',
        },
      };
      conv.messages.push(assistantMsg);
      conv.updatedAt = Date.now();
      await this.historyStore.saveConversation(conv);
      if (isStillActive()) {
        callbacks.onStreamEnd(conv, assistantMsg.id, false);
      }
      return;
    }

    const abortController = new AbortController();
    this.activeAbort = abortController;
    if (isStillActive()) {
      callbacks.onStatusChange(true);
    }

    let lastAssistantId = '';
    let toolsEnabledForTurn = settings.shellApprovalMode !== 'disabled';
    let lastShellRun: ShellExecutionRecord | undefined;
    let pendingFinalSummary = false;
    const maxRounds = settings.shellMaxRounds;
    const cwd = this.shellExecutor.getWorkingDirectory();

    const systemPrompt = toolsEnabledForTurn
      ? `${settings.systemPrompt}\n\nYou have access to the \`${SHELL_TOOL_NAME}\` tool to execute shell commands inside the workspace directory (${cwd}). Use concise, non-interactive commands. If a command fails (non-zero exit code or stderr), diagnose the error, try a corrected command if helpful, and always provide a clear final response to the user.`
      : settings.systemPrompt;

    try {
      const baseUrl = this.settingsService.getActiveBaseUrl(settings);
      const provider = this.providerFactory.create(settings.protocol);

      const totalIterations = maxRounds + 1; // +1 reserved for guaranteed final summary if maxRounds hit
      for (let round = 0; round < totalIterations; round++) {
        if (abortController.signal.aborted) {
          break;
        }

        const isFinalWrapUp = round === maxRounds;
        if (isFinalWrapUp && !pendingFinalSummary) {
          break;
        }

        const allowToolExecutionThisRound = toolsEnabledForTurn && !isFinalWrapUp;
        pendingFinalSummary = false;

        const assistantMsg: ChatMessage = {
          id: randomUUID(),
          role: 'assistant',
          content: '',
          createdAt: Date.now(),
          model: settings.model,
        };
        lastAssistantId = assistantMsg.id;
        conv.messages.push(assistantMsg);
        if (isStillActive()) {
          callbacks.onConversationUpdate(conv);
        }

        let lastUsage: TokenUsage | undefined;

        const runAttempt = async (mode: 'auto' | 'none' | 'omit') => {
          const flattenTools = mode === 'omit';
          const apiMessages = this.buildApiMessages(conv, assistantMsg.id, { flattenTools });
          const tools = mode === 'omit' ? undefined : [SHELL_TOOL_DEFINITION];
          const toolChoice = mode === 'omit' ? undefined : mode;

          return provider.streamChat(
            apiKey,
            baseUrl,
            {
              model: settings.model,
              messages: apiMessages,
              temperature: settings.temperature,
              maxTokens: settings.maxTokens,
              systemPrompt: mode === 'auto' ? systemPrompt : settings.systemPrompt,
              stream: true,
              signal: abortController.signal,
              tools,
              toolChoice,
            },
            settings.requestTimeoutMs,
            (chunk) => {
              if (chunk.textDelta) {
                assistantMsg.content += chunk.textDelta;
                if (isStillActive()) {
                  callbacks.onStreamDelta(conv.id, assistantMsg.id, chunk.textDelta);
                }
              }
              if (chunk.usage) {
                lastUsage = chunk.usage;
              }
            }
          );
        };

        const requestedMode: 'auto' | 'none' | 'omit' = !toolsEnabledForTurn
          ? 'omit'
          : isFinalWrapUp
          ? 'none'
          : 'auto';

        let result;
        try {
          result = await runAttempt(requestedMode);
        } catch (err) {
          const parsed = formatErrorAsParsPackError(err);
          const toolUnsupported =
            requestedMode !== 'omit' &&
            (parsed.httpStatus === 400 || parsed.httpStatus === 422) &&
            /tool|function/i.test(`${parsed.code} ${parsed.message}`);
          if (toolUnsupported) {
            this.output.appendLine(
              `[shell] Model ${settings.model} rejected tool calling (${parsed.message}); retrying with flattened history.`
            );
            toolsEnabledForTurn = false;
            assistantMsg.content = '';
            result = await runAttempt('omit');
          } else {
            throw err;
          }
        }

        assistantMsg.latencyMs = result.latencyMs;
        assistantMsg.usage = result.usage ?? lastUsage;
        assistantMsg.model = result.model;
        this.usageRecorder.record(assistantMsg.usage, result.latencyMs);

        const allToolCalls = allowToolExecutionThisRound ? (result.toolCalls ?? []) : [];

        if (allToolCalls.length === 0) {
          // Recover if model returned empty text right after a shell run/error.
          if (!assistantMsg.content.trim() && lastShellRun && !abortController.signal.aborted) {
            this.output.appendLine(
              `[shell] Empty response after shell command (exit ${lastShellRun.exitCode}); running continuation fallback.`
            );
            const fallbackMessages: ApiMessageParam[] = [
              ...this.buildApiMessages(conv, assistantMsg.id, {
                flattenTools: !toolsEnabledForTurn,
              }),
              {
                role: 'user',
                content:
                  'Summarize the result of the shell command above, explain any error, and state the recommended next step.',
              },
            ];
            try {
              const fallbackRes = await provider.complete(
                apiKey,
                baseUrl,
                {
                  model: settings.model,
                  messages: fallbackMessages,
                  temperature: settings.temperature,
                  maxTokens: settings.maxTokens,
                  systemPrompt: settings.systemPrompt,
                  stream: false,
                  signal: abortController.signal,
                  tools: toolsEnabledForTurn ? [SHELL_TOOL_DEFINITION] : undefined,
                  toolChoice: toolsEnabledForTurn ? 'none' : undefined,
                },
                settings.requestTimeoutMs
              );
              if (fallbackRes.content.trim()) {
                assistantMsg.content = fallbackRes.content.trim();
                assistantMsg.latencyMs = (assistantMsg.latencyMs ?? 0) + fallbackRes.latencyMs;
                this.usageRecorder.record(fallbackRes.usage, fallbackRes.latencyMs);
              }
            } catch (fallbackErr) {
              const parsedFallback = formatErrorAsParsPackError(fallbackErr);
              this.output.appendLine(`[shell] Fallback continuation failed: ${parsedFallback.message}`);
            }

            if (!assistantMsg.content.trim()) {
              assistantMsg.content = formatShellFallbackSummary(lastShellRun);
            }
          }
          break;
        }

        assistantMsg.toolCalls = allToolCalls;
        assistantMsg.shellRuns = [];
        if (isStillActive()) {
          callbacks.onConversationUpdate(conv);
        }

        for (const tc of allToolCalls) {
          if (abortController.signal.aborted) {
            break;
          }

          if (tc.name !== SHELL_TOOL_NAME) {
            const unknownPayload = JSON.stringify({
              error: `Unknown tool "${tc.name}". Only "${SHELL_TOOL_NAME}" is available.`,
            });
            conv.messages.push({
              id: randomUUID(),
              role: 'tool',
              toolCallId: tc.id,
              content: unknownPayload,
              createdAt: Date.now(),
            });
            continue;
          }

          const command = extractCommandArgument(tc.argumentsJson);
          const runRecord: ShellExecutionRecord = {
            id: randomUUID(),
            command: command || tc.argumentsJson,
            cwd,
            status: settings.shellApprovalMode === 'auto' ? 'running' : 'pending',
          };
          assistantMsg.shellRuns.push(runRecord);
          lastShellRun = runRecord;
          if (isStillActive()) {
            callbacks.onConversationUpdate(conv);
          }

          let toolResultPayload: string;
          if (!command) {
            runRecord.status = 'failed';
            runRecord.exitCode = 1;
            runRecord.stderr = 'Model requested shell tool without a valid command string.';
            toolResultPayload = JSON.stringify({ error: runRecord.stderr });
          } else {
            let approved = settings.shellApprovalMode === 'auto';
            if (!approved) {
              approved = await this.awaitUserApproval(runRecord.id, abortController.signal);
            }

            if (!approved || abortController.signal.aborted) {
              runRecord.status = 'denied';
              runRecord.stderr = abortController.signal.aborted
                ? 'Execution cancelled.'
                : 'User denied shell command execution.';
              toolResultPayload = JSON.stringify({
                denied: true,
                message: runRecord.stderr,
              });
            } else {
              runRecord.status = 'running';
              if (isStillActive()) {
                callbacks.onConversationUpdate(conv);
              }

              const execRes = await this.shellExecutor.execute(command, {
                timeoutMs: settings.shellTimeoutMs,
                maxOutputBytes: settings.shellMaxOutputBytes,
                cwd,
                signal: abortController.signal,
              });

              runRecord.exitCode = execRes.exitCode;
              runRecord.stdout = execRes.stdout;
              runRecord.stderr = execRes.stderr;
              runRecord.durationMs = execRes.durationMs;
              runRecord.truncated = execRes.truncated;
              runRecord.timedOut = execRes.timedOut;
              runRecord.status =
                execRes.exitCode === 0 && !execRes.timedOut ? 'completed' : 'failed';

              toolResultPayload = JSON.stringify({
                cwd: execRes.cwd,
                exitCode: execRes.exitCode,
                durationMs: execRes.durationMs,
                timedOut: execRes.timedOut,
                truncated: execRes.truncated,
                stdout: execRes.stdout,
                stderr: execRes.stderr,
              });
            }
          }

          if (isStillActive()) {
            callbacks.onConversationUpdate(conv);
          }

          const toolMsg: ChatMessage = {
            id: randomUUID(),
            role: 'tool',
            toolCallId: tc.id,
            content: toolResultPayload,
            createdAt: Date.now(),
          };
          conv.messages.push(toolMsg);
        }

        pendingFinalSummary = true;
      }
    } catch (err) {
      const parsed = formatErrorAsParsPackError(err);
      this.output.appendLine(`[chat] ${parsed.code} (HTTP ${parsed.httpStatus}): ${parsed.message}`);
      const target = conv.messages.find((m) => m.id === lastAssistantId);
      if (target) {
        if (parsed.code === 'request_aborted') {
          if (!target.content && (!target.shellRuns || target.shellRuns.length === 0)) {
            target.content = '_Generation stopped._';
          }
        } else {
          target.error = {
            httpStatus: parsed.httpStatus || undefined,
            code: parsed.code,
            message: parsed.message,
            recovery: parsed.recovery,
          };
        }
      }
    } finally {
      const ownsAbort = this.activeAbort === abortController;
      if (ownsAbort) {
        this.activeAbort = undefined;
      }
      // Remove any trailing completely empty assistant placeholder left behind on THIS conversation.
      const last = conv.messages[conv.messages.length - 1];
      if (
        last &&
        last.role === 'assistant' &&
        !last.content.trim() &&
        !last.error &&
        (!last.shellRuns || last.shellRuns.length === 0)
      ) {
        conv.messages.pop();
      }
      conv.updatedAt = Date.now();
      await this.historyStore.saveConversation(conv);
      if (ownsAbort) {
        callbacks.onStatusChange(false);
      }
      if (isStillActive()) {
        callbacks.onStreamEnd(conv, lastAssistantId, false);
      }
    }
  }

  private async runDirectShellCommand(
    conv: Conversation,
    command: string,
    callbacks: ChatStreamCallbacks
  ): Promise<void> {
    const settings = this.settingsService.getSettings();
    const cwd = this.shellExecutor.getWorkingDirectory();
    const isStillActive = () => this.activeConversation.id === conv.id;

    const userMsg: ChatMessage = {
      id: randomUUID(),
      role: 'user',
      content: `/sh ${command}`,
      createdAt: Date.now(),
    };
    if (conv.messages.length === 0) {
      conv.title = `sh: ${command.slice(0, 56)}`;
    }
    conv.messages.push(userMsg);

    const runRecord: ShellExecutionRecord = {
      id: randomUUID(),
      command,
      cwd,
      status: 'running',
    };
    const shellMsg: ChatMessage = {
      id: randomUUID(),
      role: 'assistant',
      content: '',
      model: 'shell',
      createdAt: Date.now(),
      shellRuns: [runRecord],
    };
    conv.messages.push(shellMsg);

    const abortController = new AbortController();
    this.activeAbort = abortController;
    if (isStillActive()) {
      callbacks.onStatusChange(true);
      callbacks.onConversationUpdate(conv);
    }

    try {
      const execRes = await this.shellExecutor.execute(command, {
        timeoutMs: settings.shellTimeoutMs,
        maxOutputBytes: settings.shellMaxOutputBytes,
        cwd,
        signal: abortController.signal,
      });

      runRecord.exitCode = execRes.exitCode;
      runRecord.stdout = execRes.stdout;
      runRecord.stderr = execRes.stderr;
      runRecord.durationMs = execRes.durationMs;
      runRecord.truncated = execRes.truncated;
      runRecord.timedOut = execRes.timedOut;
      runRecord.status = execRes.exitCode === 0 && !execRes.timedOut ? 'completed' : 'failed';
      shellMsg.latencyMs = execRes.durationMs;
    } finally {
      const ownsAbort = this.activeAbort === abortController;
      if (ownsAbort) {
        this.activeAbort = undefined;
      }
      conv.updatedAt = Date.now();
      await this.historyStore.saveConversation(conv);
      if (ownsAbort) {
        callbacks.onStatusChange(false);
      }
      if (isStillActive()) {
        callbacks.onStreamEnd(conv, shellMsg.id, false);
      }
    }
  }

  private awaitUserApproval(shellRunId: string, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      const onAbort = () => {
        this.pendingApprovals.delete(shellRunId);
        resolve(false);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.pendingApprovals.set(shellRunId, {
        resolve: (approved) => {
          signal.removeEventListener('abort', onAbort);
          resolve(approved);
        },
      });
    });
  }

  /**
   * Builds a strictly valid OpenAI/Anthropic message sequence:
   * - Guarantees every assistant.toolCalls entry is followed by matching role:'tool' responses.
   * - Strips orphaned toolCalls or orphaned tool results so prior aborts/errors never poison later turns.
   * - When flattenTools is true (used when retrying without tool definitions), converts tool calls
   *   and results into plain text so Anthropic/OpenAI never see tool blocks without tool definitions.
   */
  private buildApiMessages(
    conv: Conversation,
    excludeId: string,
    options: { flattenTools?: boolean } = {}
  ): ApiMessageParam[] {
    const flattenTools = Boolean(options.flattenTools);
    const raw = conv.messages.filter((m) => m.id !== excludeId && !m.error);

    const availableToolIds = new Set<string>();
    for (const m of raw) {
      if (m.role === 'tool' && m.toolCallId) {
        availableToolIds.add(m.toolCallId);
      }
    }

    const validToolIds = new Set<string>();
    const out: ApiMessageParam[] = [];

    for (const m of raw) {
      if (m.role === 'user') {
        if (m.attachments && m.attachments.length > 0) {
          const attached = this.contextFormatter.formatAttachmentsForPrompt(m.attachments);
          out.push({
            role: 'user',
            content: `${attached}\n\n${m.content}`,
          });
        } else {
          out.push({ role: 'user', content: m.content });
        }
        continue;
      }

      if (m.role === 'assistant' && m.model === 'shell' && m.shellRuns?.length) {
        const r = m.shellRuns[0];
        out.push({
          role: 'assistant',
          content: `Executed shell command \`${r.command}\` (exit ${r.exitCode ?? 'unknown'}):\nstdout:\n${r.stdout ?? ''}\nstderr:\n${r.stderr ?? ''}`,
        });
        continue;
      }

      if (m.role === 'assistant') {
        const completeToolCalls =
          !flattenTools &&
          m.toolCalls &&
          m.toolCalls.length > 0 &&
          m.toolCalls.every((tc) => availableToolIds.has(tc.id))
            ? m.toolCalls
            : undefined;

        if (completeToolCalls) {
          for (const tc of completeToolCalls) {
            validToolIds.add(tc.id);
          }
          out.push({
            role: 'assistant',
            content: m.content,
            toolCalls: completeToolCalls,
          });
        } else if (m.content.trim() || (m.shellRuns && m.shellRuns.length > 0)) {
          const parts: string[] = [];
          if (m.content.trim()) {
            parts.push(m.content.trim());
          }
          if (m.shellRuns && m.shellRuns.length > 0) {
            parts.push(m.shellRuns.map(formatShellFallbackSummary).join('\n'));
          }
          out.push({ role: 'assistant', content: parts.join('\n\n') });
        }
        continue;
      }

      if (m.role === 'tool') {
        if (!flattenTools && m.toolCallId && validToolIds.has(m.toolCallId)) {
          out.push({
            role: 'tool',
            toolCallId: m.toolCallId,
            content: m.content,
          });
        }
        continue;
      }

      out.push({ role: m.role, content: m.content });
    }

    return out;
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

function extractCommandArgument(argumentsJson: string): string {
  try {
    const parsed = JSON.parse(argumentsJson) as { command?: unknown };
    return typeof parsed.command === 'string' ? parsed.command.trim() : '';
  } catch {
    return '';
  }
}

function formatShellFallbackSummary(run: ShellExecutionRecord): string {
  const status =
    run.status === 'denied'
      ? 'was denied'
      : run.timedOut
      ? 'timed out'
      : `exited with code ${run.exitCode ?? 'unknown'}`;
  const detail = (run.stderr || run.stdout || '').trim();
  return detail
    ? `Shell command \`${run.command}\` ${status}:\n\`\`\`text\n${detail.slice(0, 1200)}\n\`\`\``
    : `Shell command \`${run.command}\` ${status}.`;
}
