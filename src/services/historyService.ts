import * as vscode from 'vscode';
import { HISTORY_STATE_KEY } from '../core/constants.js';
import { IHistoryStore, ISettingsService } from '../core/interfaces.js';
import { Conversation } from '../core/types.js';

export class HistoryService implements IHistoryStore {
  private conversations: Conversation[] = [];

  constructor(
    private readonly globalState: vscode.Memento,
    private readonly settingsService: ISettingsService
  ) {
    const stored = this.globalState.get<Conversation[]>(HISTORY_STATE_KEY);
    if (Array.isArray(stored)) {
      this.conversations = stored.filter(
        (c): c is Conversation =>
          Boolean(c && typeof c.id === 'string' && Array.isArray(c.messages))
      );
    }
  }

  public listConversations(): Conversation[] {
    return [...this.conversations].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public getConversation(id: string): Conversation | undefined {
    return this.conversations.find((c) => c.id === id);
  }

  public async saveConversation(conversation: Conversation): Promise<void> {
    const idx = this.conversations.findIndex((c) => c.id === conversation.id);
    if (idx >= 0) {
      this.conversations[idx] = conversation;
    } else {
      this.conversations.unshift(conversation);
    }

    const limit = this.settingsService.getSettings().maxHistoryConversations;
    this.conversations = this.conversations
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);

    await this.globalState.update(HISTORY_STATE_KEY, this.conversations);
  }

  public async deleteConversation(id: string): Promise<void> {
    this.conversations = this.conversations.filter((c) => c.id !== id);
    await this.globalState.update(HISTORY_STATE_KEY, this.conversations);
  }

  public async clearAll(): Promise<void> {
    this.conversations = [];
    await this.globalState.update(HISTORY_STATE_KEY, this.conversations);
  }

  public formatAsMarkdown(conversation: Conversation): string {
    const lines: string[] = [
      `# ${conversation.title || 'ParsPack Code Conversation'}`,
      '',
      `Exported: ${new Date().toISOString()}`,
      '',
      '---',
      '',
    ];

    for (const msg of conversation.messages) {
      if (msg.role === 'tool') {
        continue;
      }
      const heading = msg.role === 'user' ? 'User' : msg.role === 'assistant' ? 'Assistant' : 'System';
      const meta: string[] = [];
      if (msg.model) {
        meta.push(msg.model);
      }
      if (msg.usage?.totalTokens) {
        meta.push(`${msg.usage.totalTokens} tokens`);
      }
      if (msg.latencyMs !== undefined) {
        meta.push(`${msg.latencyMs} ms`);
      }
      lines.push(`## ${heading}${meta.length ? ` (${meta.join(' · ')})` : ''}`);
      lines.push('');

      if (msg.attachments && msg.attachments.length > 0) {
        lines.push('**Attached context:** ' + msg.attachments.map((a) => `\`${a.label}\``).join(', '));
        lines.push('');
      }

      if (msg.content) {
        lines.push(msg.content);
      }
      if (msg.shellRuns && msg.shellRuns.length > 0) {
        for (const run of msg.shellRuns) {
          lines.push('');
          lines.push(`\`\`\`sh\n$ ${run.command}\n\`\`\``);
          lines.push(`Status: \`${run.status}\`${run.exitCode !== undefined && run.exitCode !== null ? ` (exit ${run.exitCode})` : ''}`);
          if (run.stdout?.trim()) {
            lines.push(`\`\`\`text\n${run.stdout.trim()}\n\`\`\``);
          }
          if (run.stderr?.trim()) {
            lines.push(`\`\`\`text\n${run.stderr.trim()}\n\`\`\``);
          }
        }
      }
      if (msg.error) {
        lines.push('');
        lines.push(`> Error (${msg.error.code ?? 'error'}): ${msg.error.message}`);
      }
      lines.push('');
      lines.push('---');
      lines.push('');
    }

    return lines.join('\n');
  }
}
