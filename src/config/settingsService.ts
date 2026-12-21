import * as vscode from 'vscode';
import {
  DEFAULT_ANTHROPIC_BASE_URL,
  DEFAULT_MODEL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_SYSTEM_PROMPT,
  EXTENSION_ID,
} from '../core/constants.js';
import { ISettingsService } from '../core/interfaces.js';
import { ApiProtocol, ExtensionSettings } from '../core/types.js';
import { normalizeBaseUrl } from '../api/urlUtils.js';

export class SettingsService implements ISettingsService {
  public getSettings(): ExtensionSettings {
    const cfg = vscode.workspace.getConfiguration(EXTENSION_ID);
    const protocolRaw = cfg.get<string>('protocol', 'openai');
    const protocol: ApiProtocol = protocolRaw === 'anthropic' ? 'anthropic' : 'openai';

    return {
      baseUrl: cfg.get<string>('baseUrl', DEFAULT_OPENAI_BASE_URL).trim() || DEFAULT_OPENAI_BASE_URL,
      anthropicBaseUrl:
        cfg.get<string>('anthropicBaseUrl', DEFAULT_ANTHROPIC_BASE_URL).trim() ||
        DEFAULT_ANTHROPIC_BASE_URL,
      protocol,
      model: cfg.get<string>('model', DEFAULT_MODEL).trim() || DEFAULT_MODEL,
      temperature: clampNumber(cfg.get<number>('temperature', 0.2), 0, 2, 0.2),
      maxTokens: Math.round(clampNumber(cfg.get<number>('maxTokens', 4096), 64, 65536, 4096)),
      systemPrompt: cfg.get<string>('systemPrompt', DEFAULT_SYSTEM_PROMPT),
      requestTimeoutMs: Math.round(
        clampNumber(cfg.get<number>('requestTimeoutMs', 60000), 5000, 300000, 60000)
      ),
      inlineCompletionsEnabled: cfg.get<boolean>('inlineCompletions.enabled', false),
      inlineCompletionsDebounceMs: Math.round(
        clampNumber(cfg.get<number>('inlineCompletions.debounceMs', 650), 200, 3000, 650)
      ),
      inlineCompletionsMaxTokens: Math.round(
        clampNumber(cfg.get<number>('inlineCompletions.maxTokens', 128), 16, 512, 128)
      ),
      maxHistoryConversations: Math.round(
        clampNumber(cfg.get<number>('maxHistoryConversations', 30), 1, 200, 30)
      ),
      maxContextFileBytes: Math.round(
        clampNumber(cfg.get<number>('maxContextFileBytes', 120000), 4000, 1000000, 120000)
      ),
      shellApprovalMode: parseShellMode(cfg.get<string>('shell.mode', 'ask')),
      shellTimeoutMs: Math.round(
        clampNumber(cfg.get<number>('shell.timeoutMs', 30000), 1000, 300000, 30000)
      ),
      shellMaxOutputBytes: Math.round(
        clampNumber(cfg.get<number>('shell.maxOutputBytes', 32000), 1024, 200000, 32000)
      ),
      shellMaxRounds: Math.round(
        clampNumber(cfg.get<number>('shell.maxRounds', 10), 1, 20, 10)
      ),
    };
  }

  public getActiveBaseUrl(settings = this.getSettings()): string {
    const raw = settings.protocol === 'anthropic' ? settings.anthropicBaseUrl : settings.baseUrl;
    return normalizeBaseUrl(raw);
  }

  public async updateSetting<K extends keyof ExtensionSettings>(
    key: K,
    value: ExtensionSettings[K]
  ): Promise<void> {
    const cfg = vscode.workspace.getConfiguration(EXTENSION_ID);
    const keyMap: Record<keyof ExtensionSettings, string> = {
      baseUrl: 'baseUrl',
      anthropicBaseUrl: 'anthropicBaseUrl',
      protocol: 'protocol',
      model: 'model',
      temperature: 'temperature',
      maxTokens: 'maxTokens',
      systemPrompt: 'systemPrompt',
      requestTimeoutMs: 'requestTimeoutMs',
      inlineCompletionsEnabled: 'inlineCompletions.enabled',
      inlineCompletionsDebounceMs: 'inlineCompletions.debounceMs',
      inlineCompletionsMaxTokens: 'inlineCompletions.maxTokens',
      maxHistoryConversations: 'maxHistoryConversations',
      maxContextFileBytes: 'maxContextFileBytes',
      shellApprovalMode: 'shell.mode',
      shellTimeoutMs: 'shell.timeoutMs',
      shellMaxOutputBytes: 'shell.maxOutputBytes',
      shellMaxRounds: 'shell.maxRounds',
    };

    if (key === 'baseUrl' || key === 'anthropicBaseUrl') {
      const normalized = normalizeBaseUrl(String(value));
      await cfg.update(keyMap[key], normalized, vscode.ConfigurationTarget.Global);
      return;
    }

    await cfg.update(keyMap[key], value, vscode.ConfigurationTarget.Global);
  }
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function parseShellMode(raw: unknown): 'ask' | 'auto' | 'disabled' {
  if (raw === 'auto' || raw === 'disabled') {
    return raw;
  }
  return 'ask';
}
