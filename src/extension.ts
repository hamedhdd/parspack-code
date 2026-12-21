import * as vscode from 'vscode';
import { ProviderFactory } from './api/providerFactory.js';
import { registerCommands } from './commands/registerCommands.js';
import { SettingsService } from './config/settingsService.js';
import { VIEW_ID } from './core/constants.js';
import { ChatViewProvider } from './providers/chatViewProvider.js';
import { DiagnosticsCodeActionProvider } from './providers/codeActionProvider.js';
import { InlineCompletionProvider } from './providers/inlineCompletionProvider.js';
import { StatusBarController } from './providers/statusBarController.js';
import { SecretKeyStore } from './security/secretKeyStore.js';
import { AgentConfigService } from './services/agentConfigService.js';
import { ChatController } from './services/chatController.js';
import { CodeApplyService } from './services/codeApplyService.js';
import { ContextService } from './services/contextService.js';
import { HistoryService } from './services/historyService.js';
import { ModelService } from './services/modelService.js';
import { ShellExecutor } from './services/shellExecutor.js';
import { UsageTracker } from './services/usageTracker.js';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('ParsPack Code');
  context.subscriptions.push(output);

  // Composition root (Dependency Inversion Principle)
  const settingsService = new SettingsService();
  const secretStore = new SecretKeyStore(context.secrets);
  const providerFactory = new ProviderFactory();
  const usageTracker = new UsageTracker();
  const modelService = new ModelService(
    context.globalState,
    settingsService,
    secretStore,
    providerFactory,
    output
  );
  const historyService = new HistoryService(context.globalState, settingsService);
  const contextService = new ContextService(settingsService);
  const codeApplyService = new CodeApplyService(context);
  const agentConfigService = new AgentConfigService(settingsService);
  const shellExecutor = new ShellExecutor(
    () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
  );
  const chatController = new ChatController(
    settingsService,
    secretStore,
    providerFactory,
    historyService,
    contextService,
    shellExecutor,
    usageTracker,
    output
  );
  const statusBar = new StatusBarController(settingsService, usageTracker);
  context.subscriptions.push(statusBar);

  const chatViewProvider = new ChatViewProvider(
    context.extensionUri,
    settingsService,
    secretStore,
    modelService,
    historyService,
    contextService,
    codeApplyService,
    chatController,
    usageTracker,
    statusBar
  );

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, chatViewProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider(
      { scheme: 'file' },
      new DiagnosticsCodeActionProvider(),
      { providedCodeActionKinds: DiagnosticsCodeActionProvider.providedCodeActionKinds }
    )
  );

  context.subscriptions.push(
    vscode.languages.registerInlineCompletionItemProvider(
      { pattern: '**' },
      new InlineCompletionProvider(
        settingsService,
        secretStore,
        providerFactory,
        usageTracker,
        output
      )
    )
  );

  registerCommands(context, {
    settingsService,
    secretStore,
    providerFactory,
    modelService,
    historyService,
    contextService,
    codeApplyService,
    agentConfigService,
    chatController,
    chatViewProvider,
    usageTracker,
    output,
  });

  // Refresh models quietly on startup if a key is already stored.
  void secretStore.hasApiKey().then((hasKey) => {
    if (hasKey) {
      void modelService.refreshModels(true);
    }
  });
}

export function deactivate(): void {
  // Cleanup is handled by context.subscriptions.
}
