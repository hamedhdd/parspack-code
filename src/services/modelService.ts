import * as vscode from 'vscode';
import { FALLBACK_MODELS, MODELS_CACHE_KEY } from '../core/constants.js';
import { IProviderFactory, ISecretKeyStore, ISettingsService } from '../core/interfaces.js';
import { ConnectionTestResult, ModelInfo } from '../core/types.js';
import { formatErrorAsParsPackError } from '../api/errorCatalog.js';

interface CachedModels {
  updatedAt: number;
  baseUrl: string;
  models: ModelInfo[];
}

export class ModelService {
  private models: ModelInfo[];
  private readonly onDidChangeEmitter = new vscode.EventEmitter<ModelInfo[]>();
  public readonly onDidChange = this.onDidChangeEmitter.event;

  constructor(
    private readonly globalState: vscode.Memento,
    private readonly settingsService: ISettingsService,
    private readonly secretStore: ISecretKeyStore,
    private readonly providerFactory: IProviderFactory,
    private readonly output: vscode.OutputChannel
  ) {
    const cached = this.globalState.get<CachedModels>(MODELS_CACHE_KEY);
    if (cached && Array.isArray(cached.models) && cached.models.length > 0) {
      this.models = cached.models;
    } else {
      this.models = FALLBACK_MODELS.map((id) => ({ id }));
    }
  }

  public getCachedModels(): ModelInfo[] {
    return [...this.models];
  }

  public async refreshModels(silent = false): Promise<ModelInfo[]> {
    const apiKey = await this.secretStore.getApiKey();
    if (!apiKey) {
      if (!silent) {
        void vscode.window.showWarningMessage(
          'ParsPack Code API key is not set. Run "ParsPack Code: Set API Key" first.'
        );
      }
      return this.getCachedModels();
    }

    const settings = this.settingsService.getSettings();
    const baseUrl = this.settingsService.getActiveBaseUrl(settings);
    const provider = this.providerFactory.create(settings.protocol);

    try {
      const fetched = await provider.listModels(apiKey, baseUrl, settings.requestTimeoutMs);
      if (fetched.length > 0) {
        this.models = fetched;
        await this.globalState.update(MODELS_CACHE_KEY, {
          updatedAt: Date.now(),
          baseUrl,
          models: fetched,
        } satisfies CachedModels);
        this.onDidChangeEmitter.fire(this.getCachedModels());
      }
      if (!silent) {
        void vscode.window.showInformationMessage(
          `ParsPack Code loaded ${fetched.length} models from AI Studio.`
        );
      }
      return this.getCachedModels();
    } catch (err) {
      const parsed = formatErrorAsParsPackError(err);
      this.output.appendLine(`[models] Failed to refresh models: ${parsed.code} - ${parsed.message}`);
      if (!silent) {
        void vscode.window.showErrorMessage(`ParsPack Code: ${parsed.message} ${parsed.recovery}`);
      }
      return this.getCachedModels();
    }
  }

  public async testConnection(): Promise<ConnectionTestResult> {
    const settings = this.settingsService.getSettings();
    const baseUrl = this.settingsService.getActiveBaseUrl(settings);
    const apiKey = await this.secretStore.getApiKey();
    const startedAt = Date.now();

    if (!apiKey) {
      return {
        ok: false,
        latencyMs: 0,
        protocol: settings.protocol,
        baseUrl,
        error: {
          httpStatus: 401,
          code: 'missing_api_key',
          message: 'No API key configured.',
          recovery: 'Enter your ParsPack AI Studio API key using Set API Key.',
          retryable: false,
        },
      };
    }

    try {
      const provider = this.providerFactory.create(settings.protocol);
      const models = await provider.listModels(apiKey, baseUrl, settings.requestTimeoutMs);
      const latencyMs = Date.now() - startedAt;

      if (models.length > 0) {
        this.models = models;
        await this.globalState.update(MODELS_CACHE_KEY, {
          updatedAt: Date.now(),
          baseUrl,
          models,
        } satisfies CachedModels);
        this.onDidChangeEmitter.fire(this.getCachedModels());
      }

      return {
        ok: true,
        latencyMs,
        modelCount: models.length,
        protocol: settings.protocol,
        baseUrl,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        protocol: settings.protocol,
        baseUrl,
        error: formatErrorAsParsPackError(err),
      };
    }
  }

  public async showModelPicker(): Promise<string | undefined> {
    const settings = this.settingsService.getSettings();
    const hasKey = await this.secretStore.hasApiKey();
    if (hasKey && this.models.length <= FALLBACK_MODELS.length) {
      await this.refreshModels(true);
    }

    const items: Array<vscode.QuickPickItem & { modelId?: string; action?: 'refresh' | 'custom' }> =
      this.models.map((m) => {
        const detailParts: string[] = [];
        if (m.contextWindow) {
          detailParts.push(`Context: ${m.contextWindow.toLocaleString()} tok`);
        }
        if (m.inputPricePerMillion !== undefined && m.outputPricePerMillion !== undefined) {
          detailParts.push(
            `In: ${m.inputPricePerMillion.toLocaleString()} / Out: ${m.outputPricePerMillion.toLocaleString()} per 1M tok`
          );
        }
        return {
          label: m.id,
          description: m.id === settings.model ? 'Active' : m.ownedBy ?? '',
          detail: detailParts.length > 0 ? detailParts.join(' · ') : undefined,
          modelId: m.id,
        };
      });

    items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
    items.push({
      label: '$(refresh) Refresh models from AI Studio',
      action: 'refresh',
    });
    items.push({
      label: '$(edit) Enter custom model ID',
      action: 'custom',
    });

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: `Select ParsPack AI Studio model (current: ${settings.model})`,
      matchOnDescription: true,
    });

    if (!picked) {
      return undefined;
    }

    if (picked.action === 'refresh') {
      await this.refreshModels(false);
      return this.showModelPicker();
    }

    if (picked.action === 'custom') {
      const custom = await vscode.window.showInputBox({
        prompt: 'Enter ParsPack AI Studio model ID',
        value: settings.model,
        placeHolder: 'e.g. deepseek/deepseek-v4-flash',
        ignoreFocusOut: true,
      });
      if (!custom?.trim()) {
        return undefined;
      }
      await this.settingsService.updateSetting('model', custom.trim());
      return custom.trim();
    }

    if (picked.modelId) {
      await this.settingsService.updateSetting('model', picked.modelId);
      return picked.modelId;
    }
    return undefined;
  }
}
