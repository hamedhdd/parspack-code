import * as vscode from 'vscode';
import { ISettingsService } from '../core/interfaces.js';

/**
 * Generates integration configs matching ParsPack AI Studio docs:
 * - https://docs.parspack.com/ai-studio/ai-agent/claude-code/
 * - https://docs.parspack.com/ai-studio/ai-agent/codex/
 * Never embeds real secret API keys into generated documents.
 */
export class AgentConfigService {
  constructor(private readonly settingsService: ISettingsService) {}

  public async generateClaudeCodeConfig(): Promise<void> {
    const settings = this.settingsService.getSettings();
    const anthropicUrl = settings.anthropicBaseUrl.replace(/\/+$/, '') + '/';
    const model = settings.model;

    const json = JSON.stringify(
      {
        env: {
          ANTHROPIC_BASE_URL: anthropicUrl,
          ANTHROPIC_AUTH_TOKEN: '<YOUR_PARSPACK_API_KEY>',
          ANTHROPIC_MODEL: model,
          ANTHROPIC_DEFAULT_OPUS_MODEL: model,
          ANTHROPIC_DEFAULT_SONNET_MODEL: model,
          ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
        },
      },
      null,
      2
    );

    const doc = await vscode.workspace.openTextDocument({
      language: 'json',
      content: json,
    });
    await vscode.window.showTextDocument(doc);
    void vscode.window.showInformationMessage(
      'Save this snippet as ~/.claude/settings.json and replace <YOUR_PARSPACK_API_KEY>.'
    );
  }

  public async generateCodexConfig(): Promise<void> {
    const settings = this.settingsService.getSettings();
    const baseUrl = settings.baseUrl.replace(/\/+$/, '') + '/';
    const model = settings.model;

    const toml = [
      `model = "${model}"`,
      'model_provider = "parspack"',
      '',
      '[model_providers.parspack]',
      'name = "ParsPack AI Studio"',
      `base_url = "${baseUrl}"`,
      'wire_api = "responses"',
      'env_key = "ABRHA_API_KEY"',
      '',
      '# Set your API key in environment before running `codex`:',
      '# Windows: setx ABRHA_API_KEY "<YOUR_PARSPACK_API_KEY>"',
      '# macOS/Linux: export ABRHA_API_KEY="<YOUR_PARSPACK_API_KEY>"',
    ].join('\n');

    const doc = await vscode.workspace.openTextDocument({
      language: 'toml',
      content: toml,
    });
    await vscode.window.showTextDocument(doc);
    void vscode.window.showInformationMessage(
      'Save this snippet as ~/.codex/config.toml and set ABRHA_API_KEY in your environment.'
    );
  }
}
