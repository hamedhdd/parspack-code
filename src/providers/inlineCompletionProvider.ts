import * as vscode from 'vscode';
import { IProviderFactory, ISecretKeyStore, ISettingsService } from '../core/interfaces.js';
import { UsageTracker } from '../services/usageTracker.js';
import { stripMarkdownCodeFence } from '../services/codeApplyService.js';

export class InlineCompletionProvider implements vscode.InlineCompletionItemProvider {
  constructor(
    private readonly settingsService: ISettingsService,
    private readonly secretStore: ISecretKeyStore,
    private readonly providerFactory: IProviderFactory,
    private readonly usageTracker: UsageTracker,
    private readonly output: vscode.OutputChannel
  ) {}

  public async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    _context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[] | undefined> {
    const settings = this.settingsService.getSettings();
    if (!settings.inlineCompletionsEnabled) {
      return undefined;
    }

    const apiKey = await this.secretStore.getApiKey();
    if (!apiKey || token.isCancellationRequested) {
      return undefined;
    }

    // Debounce to avoid firing requests on every keystroke.
    const waited = await waitWithCancellation(settings.inlineCompletionsDebounceMs, token);
    if (!waited || token.isCancellationRequested) {
      return undefined;
    }

    const startLine = Math.max(0, position.line - 40);
    const endLine = Math.min(document.lineCount - 1, position.line + 15);
    const prefix = document.getText(new vscode.Range(new vscode.Position(startLine, 0), position));
    const suffix = document.getText(
      new vscode.Range(position, new vscode.Position(endLine, document.lineAt(endLine).text.length))
    );

    if (!prefix.trim()) {
      return undefined;
    }

    const abortController = new AbortController();
    const cancelSub = token.onCancellationRequested(() => abortController.abort());

    try {
      const provider = this.providerFactory.create(settings.protocol);
      const baseUrl = this.settingsService.getActiveBaseUrl(settings);

      const result = await provider.complete(
        apiKey,
        baseUrl,
        {
          model: settings.model,
          temperature: 0.1,
          maxTokens: settings.inlineCompletionsMaxTokens,
          stream: false,
          signal: abortController.signal,
          systemPrompt:
            'You are a code completion engine. Output ONLY the exact code to insert at <CURSOR>. Do not include markdown fences, commentary, or repeat prefix/suffix text.',
          messages: [
            {
              role: 'user',
              content: `Language: ${document.languageId}\nFile:\n${prefix}<CURSOR>${suffix}`,
            },
          ],
        },
        Math.min(settings.requestTimeoutMs, 15000)
      );

      this.usageTracker.record(result.usage, result.latencyMs);
      if (token.isCancellationRequested) {
        return undefined;
      }

      const text = stripMarkdownCodeFence(result.content);
      if (!text.trim()) {
        return undefined;
      }

      return [new vscode.InlineCompletionItem(text, new vscode.Range(position, position))];
    } catch (err) {
      if (!token.isCancellationRequested) {
        const msg = err instanceof Error ? err.message : String(err);
        this.output.appendLine(`[inline] Completion skipped: ${msg}`);
      }
      return undefined;
    } finally {
      cancelSub.dispose();
    }
  }
}

function waitWithCancellation(ms: number, token: vscode.CancellationToken): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sub.dispose();
      resolve(!token.isCancellationRequested);
    }, ms);
    const sub = token.onCancellationRequested(() => {
      clearTimeout(timer);
      sub.dispose();
      resolve(false);
    });
  });
}
