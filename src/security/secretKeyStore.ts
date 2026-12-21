import * as vscode from 'vscode';
import { ENV_API_KEY_NAMES, SECRET_KEY_NAME } from '../core/constants.js';
import { ISecretKeyStore } from '../core/interfaces.js';

export class SecretKeyStore implements ISecretKeyStore {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  public async getApiKey(): Promise<string | undefined> {
    const stored = (await this.secrets.get(SECRET_KEY_NAME))?.trim();
    if (stored) {
      return stored;
    }
    return this.getEnvApiKey();
  }

  public async setApiKey(apiKey: string): Promise<void> {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      throw new Error('API key cannot be empty.');
    }
    await this.secrets.store(SECRET_KEY_NAME, trimmed);
  }

  public async clearApiKey(): Promise<void> {
    await this.secrets.delete(SECRET_KEY_NAME);
  }

  public async hasApiKey(): Promise<boolean> {
    return Boolean(await this.getApiKey());
  }

  public async getKeySource(): Promise<'secretStorage' | 'env' | 'none'> {
    const stored = (await this.secrets.get(SECRET_KEY_NAME))?.trim();
    if (stored) {
      return 'secretStorage';
    }
    if (this.getEnvApiKey()) {
      return 'env';
    }
    return 'none';
  }

  private getEnvApiKey(): string | undefined {
    for (const envName of ENV_API_KEY_NAMES) {
      const val = process.env[envName]?.trim();
      if (val) {
        return val;
      }
    }
    return undefined;
  }
}
