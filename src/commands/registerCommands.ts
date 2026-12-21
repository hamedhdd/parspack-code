import * as vscode from 'vscode';
import { PARSPACK_DOCS_URL, VIEW_ID } from '../core/constants.js';
import {
  IProviderFactory,
  ISecretKeyStore,
  ISettingsService,
} from '../core/interfaces.js';
import { ContextAttachment } from '../core/types.js';
import { formatErrorAsParsPackError } from '../api/errorCatalog.js';
import { AgentConfigService } from '../services/agentConfigService.js';
import { ChatController } from '../services/chatController.js';
import { CodeApplyService, stripMarkdownCodeFence } from '../services/codeApplyService.js';
import { ContextService } from '../services/contextService.js';
import { HistoryService } from '../services/historyService.js';
import { ModelService } from '../services/modelService.js';
import { UsageTracker } from '../services/usageTracker.js';
import { ChatViewProvider } from '../providers/chatViewProvider.js';

export interface CommandDependencies {
  settingsService: ISettingsService;
  secretStore: ISecretKeyStore;
  providerFactory: IProviderFactory;
  modelService: ModelService;
  historyService: HistoryService;
  contextService: ContextService;
  codeApplyService: CodeApplyService;
  agentConfigService: AgentConfigService;
  chatController: ChatController;
  chatViewProvider: ChatViewProvider;
  usageTracker: UsageTracker;
  output: vscode.OutputChannel;
}

export function registerCommands(
  context: vscode.ExtensionContext,
  deps: CommandDependencies
): void {
  const reg = (id: string, handler: (...args: unknown[]) => unknown) => {
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));
  };

  reg('parspackCode.openChat', async () => {
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
  });

  reg('parspackCode.newChat', async () => {
    await deps.chatViewProvider.resetChat();
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
  });

  reg('parspackCode.setApiKey', async () => {
    const key = await vscode.window.showInputBox({
      prompt: 'Enter your ParsPack AI Studio API key (stored securely in VS Code SecretStorage)',
      placeHolder: 'sk-...',
      password: true,
      ignoreFocusOut: true,
    });
    if (!key?.trim()) {
      return;
    }
    await deps.secretStore.setApiKey(key.trim());
    void vscode.window.showInformationMessage('ParsPack Code API key saved securely.');
    await deps.modelService.refreshModels(true);
    await deps.chatViewProvider.postState();
  });

  reg('parspackCode.clearApiKey', async () => {
    await deps.secretStore.clearApiKey();
    void vscode.window.showInformationMessage('ParsPack Code API key removed.');
    await deps.chatViewProvider.postState();
  });

  reg('parspackCode.testConnection', async () => {
    const result = await deps.modelService.testConnection();
    if (result.ok) {
      void vscode.window.showInformationMessage(
        `ParsPack AI Studio connected (${result.protocol}, ${result.modelCount ?? 0} models, ${result.latencyMs} ms).`
      );
    } else {
      const err = result.error;
      void vscode.window.showErrorMessage(
        `ParsPack AI Studio connection failed: ${err?.message ?? 'Unknown error'} ${err?.recovery ?? ''}`
      );
    }
    await deps.chatViewProvider.postState();
  });

  reg('parspackCode.selectModel', async () => {
    const picked = await deps.modelService.showModelPicker();
    if (picked) {
      void vscode.window.showInformationMessage(`ParsPack Code model set to ${picked}.`);
      await deps.chatViewProvider.postState();
    }
  });

  reg('parspackCode.refreshModels', async () => {
    await deps.modelService.refreshModels(false);
    await deps.chatViewProvider.postState();
  });

  const runSelectionPrompt = async (prompt: string, includeDiagnostics = false) => {
    const selection = deps.contextService.captureSelection();
    if (!selection) {
      void vscode.window.showInformationMessage('Select code in the editor first.');
      return;
    }
    const attachments: ContextAttachment[] = [selection];
    if (includeDiagnostics) {
      const editor = vscode.window.activeTextEditor;
      const diag = deps.contextService.captureDiagnostics(editor?.selection);
      if (diag) {
        attachments.push(diag);
      }
    }
    await deps.chatViewProvider.focusAndSend(prompt, attachments, true);
  };

  reg('parspackCode.explainSelection', () =>
    runSelectionPrompt('Explain what this code does, step by step, highlighting any subtle edge cases.')
  );

  reg('parspackCode.refactorSelection', () =>
    runSelectionPrompt('Refactor this code for clarity, maintainability, and minimal complexity without changing behavior.')
  );

  reg('parspackCode.fixSelection', () =>
    runSelectionPrompt('Diagnose and fix the bugs or diagnostics in this code. Return corrected code and briefly explain the root cause.', true)
  );

  reg('parspackCode.generateTests', () =>
    runSelectionPrompt('Write concise, thorough unit tests covering normal behavior and edge cases for this code.')
  );

  reg('parspackCode.addDocstrings', () =>
    runSelectionPrompt('Add concise, idiomatic docstrings and clarifying comments to this code without altering logic.')
  );

  reg('parspackCode.askAboutFile', async () => {
    const file = deps.contextService.captureActiveFile();
    if (!file) {
      void vscode.window.showInformationMessage('Open a file in the editor first.');
      return;
    }
    const question = await vscode.window.showInputBox({
      prompt: `Ask ParsPack Code about ${file.label}`,
      placeHolder: 'e.g. Where could this fail under concurrency?',
      ignoreFocusOut: true,
    });
    if (!question?.trim()) {
      return;
    }
    await deps.chatViewProvider.focusAndSend(question.trim(), [file], true);
  });

  reg('parspackCode.reviewGitDiff', async () => {
    const diff = await deps.contextService.captureGitDiff();
    if (!diff) {
      return;
    }
    await deps.chatViewProvider.focusAndSend(
      'Review this Git diff for correctness bugs, security risks, edge cases, and unnecessary changes.',
      [diff],
      true
    );
  });

  reg('parspackCode.inlineEdit', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) {
      void vscode.window.showInformationMessage('Select code in the editor to apply an inline edit.');
      return;
    }

    const instruction = await vscode.window.showInputBox({
      prompt: 'Describe the edit to preview as a diff',
      placeHolder: 'e.g. Convert to async/await with proper error handling',
      ignoreFocusOut: true,
    });
    if (!instruction?.trim()) {
      return;
    }

    const apiKey = await deps.secretStore.getApiKey();
    if (!apiKey) {
      void vscode.window.showWarningMessage(
        'ParsPack Code API key is not set. Run "ParsPack Code: Set API Key" first.'
      );
      return;
    }

    const selection = editor.selection;
    const selectedText = editor.document.getText(selection);
    const settings = deps.settingsService.getSettings();
    const baseUrl = deps.settingsService.getActiveBaseUrl(settings);
    const provider = deps.providerFactory.create(settings.protocol);

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `ParsPack Code: Generating edit (${settings.model})`,
        cancellable: true,
      },
      async (_progress, token) => {
        const abort = new AbortController();
        const sub = token.onCancellationRequested(() => abort.abort());
        try {
          const result = await provider.complete(
            apiKey,
            baseUrl,
            {
              model: settings.model,
              temperature: Math.min(settings.temperature, 0.2),
              maxTokens: settings.maxTokens,
              stream: false,
              signal: abort.signal,
              systemPrompt:
                'You are a precise code editor. Return ONLY the replacement code for the selected snippet. No explanations, no markdown fences.',
              messages: [
                {
                  role: 'user',
                  content: `Language: ${editor.document.languageId}\nInstruction: ${instruction.trim()}\n\nSelected code:\n${selectedText}`,
                },
              ],
            },
            settings.requestTimeoutMs
          );

          deps.usageTracker.record(result.usage, result.latencyMs);
          if (token.isCancellationRequested) {
            return;
          }

          const replacement = stripMarkdownCodeFence(result.content);
          await deps.codeApplyService.previewDiffAndApply(
            editor,
            selection,
            replacement,
            `ParsPack Code: ${instruction.trim().slice(0, 48)}`
          );
        } catch (err) {
          const parsed = formatErrorAsParsPackError(err);
          deps.output.appendLine(`[inlineEdit] ${parsed.code}: ${parsed.message}`);
          if (parsed.code !== 'request_aborted') {
            void vscode.window.showErrorMessage(`ParsPack Code: ${parsed.message} ${parsed.recovery}`);
          }
        } finally {
          sub.dispose();
        }
      }
    );
  });

  reg('parspackCode.exportChat', async () => {
    const conversation = deps.chatController.getActiveConversation();
    if (conversation.messages.length === 0) {
      void vscode.window.showInformationMessage('Current conversation is empty.');
      return;
    }
    const markdown = deps.historyService.formatAsMarkdown(conversation);
    const doc = await vscode.workspace.openTextDocument({
      language: 'markdown',
      content: markdown,
    });
    await vscode.window.showTextDocument(doc);
  });

  reg('parspackCode.generateClaudeConfig', () => deps.agentConfigService.generateClaudeCodeConfig());
  reg('parspackCode.generateCodexConfig', () => deps.agentConfigService.generateCodexConfig());
  reg('parspackCode.openDocs', () => vscode.env.openExternal(vscode.Uri.parse(PARSPACK_DOCS_URL)));
}
