import * as vscode from 'vscode';
import { SessionUsageSnapshot, TokenUsage } from '../core/types.js';

export class UsageTracker {
  private requestCount = 0;
  private promptTokens = 0;
  private completionTokens = 0;
  private totalTokens = 0;
  private lastLatencyMs?: number;

  private readonly onDidChangeEmitter = new vscode.EventEmitter<SessionUsageSnapshot>();
  public readonly onDidChange = this.onDidChangeEmitter.event;

  public record(usage: TokenUsage | undefined, latencyMs: number): void {
    this.requestCount += 1;
    this.lastLatencyMs = latencyMs;
    if (usage) {
      this.promptTokens += usage.promptTokens;
      this.completionTokens += usage.completionTokens;
      this.totalTokens += usage.totalTokens || usage.promptTokens + usage.completionTokens;
    }
    this.onDidChangeEmitter.fire(this.getSnapshot());
  }

  public getSnapshot(): SessionUsageSnapshot {
    return {
      requestCount: this.requestCount,
      promptTokens: this.promptTokens,
      completionTokens: this.completionTokens,
      totalTokens: this.totalTokens,
      lastLatencyMs: this.lastLatencyMs,
    };
  }
}
