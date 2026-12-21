import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { PARSPACK_API_KEYS_URL, PARSPACK_DOCS_URL, VIEW_ID } from '../core/constants.js';
import { IHistoryStore, ISecretKeyStore, ISettingsService } from '../core/interfaces.js';
import { ApiProtocol, ContextAttachment, ShellApprovalMode } from '../core/types.js';
import { ChatController } from '../services/chatController.js';
import { CodeApplyService } from '../services/codeApplyService.js';
import { ContextService } from '../services/contextService.js';
import { ModelService } from '../services/modelService.js';
import { UsageTracker } from '../services/usageTracker.js';
import { StatusBarController } from './statusBarController.js';

interface WebviewInboundMessage {
  type:
    | 'ready'
    | 'send'
    | 'stop'
    | 'newChat'
    | 'loadChat'
    | 'deleteChat'
    | 'clearHistory'
    | 'attachSelection'
    | 'attachActiveFile'
    | 'attachWorkspaceFile'
    | 'attachGitDiff'
    | 'insertCode'
    | 'copyCode'
    | 'selectModel'
    | 'refreshModels'
    | 'saveSettings'
    | 'setApiKey'
    | 'clearApiKey'
    | 'testConnection'
    | 'exportChat'
    | 'openDocs'
    | 'openApiKeysDocs'
    | 'shellApprove'
    | 'shellDeny'
    | 'retryLast';
  prompt?: string;
  attachments?: ContextAttachment[];
  conversationId?: string;
  shellRunId?: string;
  code?: string;
  model?: string;
  protocol?: ApiProtocol;
  baseUrl?: string;
  anthropicBaseUrl?: string;
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
  inlineCompletionsEnabled?: boolean;
  shellApprovalMode?: ShellApprovalMode;
  shellTimeoutMs?: number;
  shellMaxRounds?: number;
  apiKey?: string;
}

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = VIEW_ID;
  private view?: vscode.WebviewView;
  private pendingPrompt?: { prompt: string; attachments: ContextAttachment[]; autoSend: boolean };

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly settingsService: ISettingsService,
    private readonly secretStore: ISecretKeyStore,
    private readonly modelService: ModelService,
    private readonly historyStore: IHistoryStore,
    private readonly contextService: ContextService,
    private readonly codeApplyService: CodeApplyService,
    private readonly chatController: ChatController,
    private readonly usageTracker: UsageTracker,
    private readonly statusBar: StatusBarController
  ) {
    this.modelService.onDidChange(() => this.postState());
    this.usageTracker.onDidChange(() => this.postState());
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('parspackCode')) {
        this.postState();
      }
    });
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')],
    };

    webviewView.webview.html = this.buildHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage((msg: WebviewInboundMessage) => {
      void this.handleMessage(msg);
    });

    webviewView.onDidDispose(() => {
      if (this.view === webviewView) {
        this.view = undefined;
      }
    });
  }

  public async focusAndSend(
    prompt: string,
    attachments: ContextAttachment[],
    autoSend = true
  ): Promise<void> {
    this.pendingPrompt = { prompt, attachments, autoSend };
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    if (this.view) {
      await this.flushPendingPrompt();
    }
  }

  public async postState(): Promise<void> {
    if (!this.view) {
      return;
    }
    const settings = this.settingsService.getSettings();
    const keySource = await this.secretStore.getKeySource();
    const activeConversation = this.chatController.getActiveConversation();
    const history = this.historyStore.listConversations().map((c) => ({
      id: c.id,
      title: c.title,
      updatedAt: c.updatedAt,
      messageCount: c.messages.length,
    }));

    await this.view.webview.postMessage({
      type: 'state',
      settings,
      keySource,
      models: this.modelService.getCachedModels(),
      conversation: activeConversation,
      history,
      busy: this.chatController.isStreaming(),
      usage: this.usageTracker.getSnapshot(),
    });
  }

  public async resetChat(): Promise<void> {
    this.chatController.newConversation();
    await this.postState();
  }

  private async flushPendingPrompt(): Promise<void> {
    if (!this.pendingPrompt || !this.view) {
      return;
    }
    const item = this.pendingPrompt;
    this.pendingPrompt = undefined;

    if (item.autoSend) {
      await this.runSend(item.prompt, item.attachments);
    } else {
      await this.view.webview.postMessage({
        type: 'prefillPrompt',
        prompt: item.prompt,
        attachments: item.attachments,
      });
    }
  }

  private async runSend(prompt: string, attachments: ContextAttachment[]): Promise<void> {
    await this.chatController.sendMessage(prompt, attachments, {
      onConversationUpdate: (conversation) => {
        void this.view?.webview.postMessage({ type: 'conversation', conversation });
      },
      onStreamDelta: (conversationId, messageId, delta) => {
        void this.view?.webview.postMessage({
          type: 'streamDelta',
          conversationId,
          messageId,
          delta,
        });
      },
      onStreamEnd: (conversation, messageId, streaming) => {
        void this.view?.webview.postMessage({
          type: 'streamEnd',
          conversation,
          messageId,
          streaming,
        });
        void this.postState();
      },
      onStatusChange: (busy) => {
        this.statusBar.setBusy(busy);
        void this.view?.webview.postMessage({ type: 'busy', busy });
      },
    });
  }

  private async handleMessage(msg: WebviewInboundMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        await this.postState();
        await this.flushPendingPrompt();
        break;

      case 'send':
        await this.runSend(msg.prompt ?? '', msg.attachments ?? []);
        break;

      case 'stop':
        this.chatController.stopGeneration();
        break;

      case 'shellApprove':
        if (msg.shellRunId) {
          this.chatController.resolveShellApproval(msg.shellRunId, true);
        }
        break;

      case 'shellDeny':
        if (msg.shellRunId) {
          this.chatController.resolveShellApproval(msg.shellRunId, false);
        }
        break;

      case 'retryLast':
        await this.chatController.retryLastMessage({
          onConversationUpdate: (conversation) => {
            void this.view?.webview.postMessage({ type: 'conversation', conversation });
          },
          onStreamDelta: (conversationId, messageId, delta) => {
            void this.view?.webview.postMessage({
              type: 'streamDelta',
              conversationId,
              messageId,
              delta,
            });
          },
          onStreamEnd: (conversation, messageId, streaming) => {
            void this.view?.webview.postMessage({
              type: 'streamEnd',
              conversation,
              messageId,
              streaming,
            });
            void this.postState();
          },
          onStatusChange: (busy) => {
            this.statusBar.setBusy(busy);
            void this.view?.webview.postMessage({ type: 'busy', busy });
          },
        });
        break;

      case 'newChat':
        this.chatController.newConversation();
        await this.postState();
        break;

      case 'loadChat':
        if (msg.conversationId) {
          this.chatController.loadConversation(msg.conversationId);
          await this.postState();
        }
        break;

      case 'deleteChat':
        if (msg.conversationId) {
          await this.historyStore.deleteConversation(msg.conversationId);
          if (this.chatController.getActiveConversation().id === msg.conversationId) {
            this.chatController.newConversation();
          }
          await this.postState();
        }
        break;

      case 'clearHistory':
        await this.historyStore.clearAll();
        this.chatController.newConversation();
        await this.postState();
        break;

      case 'attachSelection': {
        const attachment = this.contextService.captureSelection();
        if (!attachment) {
          void this.view?.webview.postMessage({
            type: 'notice',
            level: 'warn',
            text: 'Select code in the active editor first.',
          });
        } else {
          void this.view?.webview.postMessage({ type: 'attachmentAdded', attachment });
        }
        break;
      }

      case 'attachActiveFile': {
        const attachment = this.contextService.captureActiveFile();
        if (!attachment) {
          void this.view?.webview.postMessage({
            type: 'notice',
            level: 'warn',
            text: 'Open a file in the editor to attach it.',
          });
        } else {
          void this.view?.webview.postMessage({ type: 'attachmentAdded', attachment });
        }
        break;
      }

      case 'attachWorkspaceFile': {
        try {
          const attachment = await this.contextService.pickWorkspaceFile();
          if (attachment) {
            void this.view?.webview.postMessage({ type: 'attachmentAdded', attachment });
          }
        } catch (err) {
          void this.view?.webview.postMessage({
            type: 'notice',
            level: 'error',
            text: err instanceof Error ? err.message : String(err),
          });
        }
        break;
      }

      case 'attachGitDiff': {
        const attachment = await this.contextService.captureGitDiff();
        if (attachment) {
          void this.view?.webview.postMessage({ type: 'attachmentAdded', attachment });
        }
        break;
      }

      case 'insertCode':
        if (msg.code) {
          await this.codeApplyService.insertAtCursor(msg.code);
        }
        break;

      case 'copyCode':
        if (msg.code) {
          await vscode.env.clipboard.writeText(msg.code);
          void this.view?.webview.postMessage({
            type: 'notice',
            level: 'info',
            text: 'Code copied to clipboard.',
          });
        }
        break;

      case 'selectModel':
        if (msg.model?.trim()) {
          await this.settingsService.updateSetting('model', msg.model.trim());
          await this.postState();
        }
        break;

      case 'refreshModels':
        await this.modelService.refreshModels(true);
        await this.postState();
        break;

      case 'saveSettings':
        try {
          if (msg.protocol === 'openai' || msg.protocol === 'anthropic') {
            await this.settingsService.updateSetting('protocol', msg.protocol);
          }
          if (typeof msg.baseUrl === 'string' && msg.baseUrl.trim()) {
            await this.settingsService.updateSetting('baseUrl', msg.baseUrl.trim());
          }
          if (typeof msg.anthropicBaseUrl === 'string' && msg.anthropicBaseUrl.trim()) {
            await this.settingsService.updateSetting('anthropicBaseUrl', msg.anthropicBaseUrl.trim());
          }
          if (typeof msg.model === 'string' && msg.model.trim()) {
            await this.settingsService.updateSetting('model', msg.model.trim());
          }
          if (typeof msg.temperature === 'number' && !Number.isNaN(msg.temperature)) {
            await this.settingsService.updateSetting('temperature', msg.temperature);
          }
          if (typeof msg.maxTokens === 'number' && !Number.isNaN(msg.maxTokens)) {
            await this.settingsService.updateSetting('maxTokens', Math.round(msg.maxTokens));
          }
          if (typeof msg.systemPrompt === 'string') {
            await this.settingsService.updateSetting('systemPrompt', msg.systemPrompt);
          }
          if (typeof msg.inlineCompletionsEnabled === 'boolean') {
            await this.settingsService.updateSetting(
              'inlineCompletionsEnabled',
              msg.inlineCompletionsEnabled
            );
          }
          if (
            msg.shellApprovalMode === 'ask' ||
            msg.shellApprovalMode === 'auto' ||
            msg.shellApprovalMode === 'disabled'
          ) {
            await this.settingsService.updateSetting('shellApprovalMode', msg.shellApprovalMode);
          }
          if (typeof msg.shellTimeoutMs === 'number' && !Number.isNaN(msg.shellTimeoutMs)) {
            await this.settingsService.updateSetting(
              'shellTimeoutMs',
              Math.round(msg.shellTimeoutMs)
            );
          }
          if (typeof msg.shellMaxRounds === 'number' && !Number.isNaN(msg.shellMaxRounds)) {
            await this.settingsService.updateSetting(
              'shellMaxRounds',
              Math.round(msg.shellMaxRounds)
            );
          }
          await this.postState();
          void this.view?.webview.postMessage({ type: 'settingsSaved' });
          void this.view?.webview.postMessage({
            type: 'notice',
            level: 'info',
            text: 'Settings saved.',
          });
        } catch (err) {
          void this.view?.webview.postMessage({
            type: 'notice',
            level: 'error',
            text: err instanceof Error ? err.message : String(err),
          });
        }
        break;

      case 'setApiKey':
        try {
          if (msg.apiKey?.trim()) {
            await this.secretStore.setApiKey(msg.apiKey.trim());
            await this.modelService.refreshModels(true);
            void this.view?.webview.postMessage({
              type: 'notice',
              level: 'info',
              text: 'API key stored securely in VS Code SecretStorage.',
            });
            await this.postState();
          } else {
            await vscode.commands.executeCommand('parspackCode.setApiKey');
            await this.postState();
          }
        } catch (err) {
          void this.view?.webview.postMessage({
            type: 'notice',
            level: 'error',
            text: err instanceof Error ? err.message : String(err),
          });
        }
        break;

      case 'clearApiKey':
        await this.secretStore.clearApiKey();
        void this.view?.webview.postMessage({
          type: 'notice',
          level: 'info',
          text: 'Stored API key removed.',
        });
        await this.postState();
        break;

      case 'testConnection': {
        const result = await this.modelService.testConnection();
        void this.view?.webview.postMessage({ type: 'connectionResult', result });
        await this.postState();
        break;
      }

      case 'exportChat':
        await vscode.commands.executeCommand('parspackCode.exportChat');
        break;

      case 'openDocs':
        void vscode.env.openExternal(vscode.Uri.parse(PARSPACK_DOCS_URL));
        break;

      case 'openApiKeysDocs':
        void vscode.env.openExternal(vscode.Uri.parse(PARSPACK_API_KEYS_URL));
        break;
    }
  }

  private buildHtml(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'webview', 'main.css')
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'webview', 'main.js')
    );

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>ParsPack Code</title>
</head>
<body>
  <div id="app" class="app-shell"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
