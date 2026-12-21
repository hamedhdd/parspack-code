import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  IHistoryStore,
  IProviderFactory,
  ISecretKeyStore,
  ISettingsService,
  IShellExecutor,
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
import { ContextService } from './contextService.js';
import { SHELL_TOOL_DEFINITION, SHELL_TOOL_NAME } from './shellExecutor.js';
import { UsageTracker } from './usageTracker.js';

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
  private readonly pendingApprovals = new Map<string, PendingApproval>();

  constructor(
    private readonly settingsService: ISettingsService,
    private readonly secretStore: ISecretKeyStore,
    private readonly providerFactory: IProviderFactory,
    private readonly historyStore: IHistoryStore,
    private readonly contextService: ContextService,
    private readonly shellExecutor: IShellExecutor,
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
      this.activeAbort = undefined;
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
    // Remove trailing failed/empty assistant or orphaned tool messages back to the last user prompt.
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

    this.stopGeneration();

    // Direct user shell command shortcut: `/sh <command>`
    if (/^\/sh\s+/i.test(trimmed)) {
      const command = trimmed.replace(/^\/sh\s+/i, '').trim();
      await this.runDirectShellCommand(command, callbacks);
      return;
    }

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
      this.activeConversation.messages.push(assistantMsg);
      this.activeConversation.updatedAt = Date.now();
      await this.historyStore.saveConversation(this.activeConversation);
      callbacks.onStreamEnd(this.activeConversation, assistantMsg.id, false);
      return;
    }

    const abortController = new AbortController();
    this.activeAbort = abortController;
    callbacks.onStatusChange(true);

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

        const allowToolsThisRound = toolsEnabledForTurn && !isFinalWrapUp;
        pendingFinalSummary = false;

        const assistantMsg: ChatMessage = {
          id: randomUUID(),
          role: 'assistant',
          content: '',
          createdAt: Date.now(),
          model: settings.model,
        };
        lastAssistantId = assistantMsg.id;
        this.activeConversation.messages.push(assistantMsg);
        callbacks.onConversationUpdate(this.activeConversation);

        const apiMessages = this.buildApiMessages(assistantMsg.id);
        let lastUsage: TokenUsage | undefined;

        const runAttempt = async (includeTools: boolean) => {
          return provider.streamChat(
            apiKey,
            baseUrl,
            {
              model: settings.model,
              messages: apiMessages,
              temperature: settings.temperature,
              maxTokens: settings.maxTokens,
              systemPrompt: includeTools ? systemPrompt : settings.systemPrompt,
              stream: true,
              signal: abortController.signal,
              tools: includeTools ? [SHELL_TOOL_DEFINITION] : undefined,
            },
            settings.requestTimeoutMs,
            (chunk) => {
              if (chunk.textDelta) {
                assistantMsg.content += chunk.textDelta;
                callbacks.onStreamDelta(
                  this.activeConversation.id,
                  assistantMsg.id,
                  chunk.textDelta
                );
              }
              if (chunk.usage) {
                lastUsage = chunk.usage;
              }
            }
          );
        };

        let result;
        try {
          result = await runAttempt(allowToolsThisRound);
        } catch (err) {
          const parsed = formatErrorAsParsPackError(err);
          const toolUnsupported =
            allowToolsThisRound &&
            (parsed.httpStatus === 400 || parsed.httpStatus === 422) &&
            /tool|function/i.test(`${parsed.code} ${parsed.message}`);
          if (toolUnsupported) {
            this.output.appendLine(
              `[shell] Model ${settings.model} rejected tool calling (${parsed.message}); retrying without tools.`
            );
            toolsEnabledForTurn = false;
            assistantMsg.content = '';
            result = await runAttempt(false);
          } else {
            throw err;
          }
        }

        assistantMsg.latencyMs = result.latencyMs;
        assistantMsg.usage = result.usage ?? lastUsage;
        assistantMsg.model = result.model;
        this.usageTracker.record(assistantMsg.usage, result.latencyMs);

        const allToolCalls = allowToolsThisRound ? (result.toolCalls ?? []) : [];

        if (allToolCalls.length === 0) {
          // Recover if model returned empty text right after a shell run/error.
          if (!assistantMsg.content.trim() && lastShellRun && !abortController.signal.aborted) {
            this.output.appendLine(
              `[shell] Empty response after shell command (exit ${lastShellRun.exitCode}); running continuation fallback.`
            );
            const fallbackMessages: ApiMessageParam[] = [
              ...apiMessages,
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
                },
                settings.requestTimeoutMs
              );
              if (fallbackRes.content.trim()) {
                assistantMsg.content = fallbackRes.content.trim();
                assistantMsg.latencyMs = (assistantMsg.latencyMs ?? 0) + fallbackRes.latencyMs;
                this.usageTracker.record(fallbackRes.usage, fallbackRes.latencyMs);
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
        callbacks.onConversationUpdate(this.activeConversation);

        for (const tc of allToolCalls) {
          if (abortController.signal.aborted) {
            break;
          }

          if (tc.name !== SHELL_TOOL_NAME) {
            const unknownPayload = JSON.stringify({
              error: `Unknown tool "${tc.name}". Only "${SHELL_TOOL_NAME}" is available.`,
            });
            this.activeConversation.messages.push({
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
          callbacks.onConversationUpdate(this.activeConversation);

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
              callbacks.onConversationUpdate(this.activeConversation);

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

          callbacks.onConversationUpdate(this.activeConversation);

          const toolMsg: ChatMessage = {
            id: randomUUID(),
            role: 'tool',
            toolCallId: tc.id,
            content: toolResultPayload,
            createdAt: Date.now(),
          };
          this.activeConversation.messages.push(toolMsg);
        }

        pendingFinalSummary = true;
      }
    } catch (err) {
      const parsed = formatErrorAsParsPackError(err);
      this.output.appendLine(`[chat] ${parsed.code} (HTTP ${parsed.httpStatus}): ${parsed.message}`);
      const target = this.activeConversation.messages.find((m) => m.id === lastAssistantId);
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
      if (this.activeAbort === abortController) {
        this.activeAbort = undefined;
      }
      // Remove any trailing completely empty assistant placeholder left behind.
      const last = this.activeConversation.messages[this.activeConversation.messages.length - 1];
      if (
        last &&
        last.role === 'assistant' &&
        !last.content.trim() &&
        !last.error &&
        (!last.shellRuns || last.shellRuns.length === 0)
      ) {
        this.activeConversation.messages.pop();
      }
      this.activeConversation.updatedAt = Date.now();
      await this.historyStore.saveConversation(this.activeConversation);
      callbacks.onStatusChange(false);
      callbacks.onStreamEnd(this.activeConversation, lastAssistantId, false);
    }
  }

  private async runDirectShellCommand(
    command: string,
    callbacks: ChatStreamCallbacks
  ): Promise<void> {
    const settings = this.settingsService.getSettings();
    const cwd = this.shellExecutor.getWorkingDirectory();

    const userMsg: ChatMessage = {
      id: randomUUID(),
      role: 'user',
      content: `/sh ${command}`,
      createdAt: Date.now(),
    };
    if (this.activeConversation.messages.length === 0) {
      this.activeConversation.title = `sh: ${command.slice(0, 56)}`;
    }
    this.activeConversation.messages.push(userMsg);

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
    this.activeConversation.messages.push(shellMsg);

    const abortController = new AbortController();
    this.activeAbort = abortController;
    callbacks.onStatusChange(true);
    callbacks.onConversationUpdate(this.activeConversation);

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
      if (this.activeAbort === abortController) {
        this.activeAbort = undefined;
      }
      this.activeConversation.updatedAt = Date.now();
      await this.historyStore.saveConversation(this.activeConversation);
      callbacks.onStatusChange(false);
      callbacks.onStreamEnd(this.activeConversation, shellMsg.id, false);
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
   */
  private buildApiMessages(excludeId: string): ApiMessageParam[] {
    const raw = this.activeConversation.messages.filter(
      (m) => m.id !== excludeId && !m.error
    );

    // Index all available tool result IDs so we only keep complete tool_call groups.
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
          const attached = this.contextService.formatAttachmentsForPrompt(m.attachments);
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
          m.toolCalls && m.toolCalls.length > 0 && m.toolCalls.every((tc) => availableToolIds.has(tc.id))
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
        } else if (m.content.trim()) {
          out.push({ role: 'assistant', content: m.content });
        } else if (m.shellRuns && m.shellRuns.length > 0) {
          out.push({
            role: 'assistant',
            content: m.shellRuns.map(formatShellFallbackSummary).join('\n'),
          });
        }
        continue;
      }

      if (m.role === 'tool') {
        if (m.toolCallId && validToolIds.has(m.toolCallId)) {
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
