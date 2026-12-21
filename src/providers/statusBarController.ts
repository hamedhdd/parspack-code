import * as vscode from 'vscode';
import { ISettingsService } from '../core/interfaces.js';
import { UsageTracker } from '../services/usageTracker.js';

export class StatusBarController implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private busy = false;
  private disposables: vscode.Disposable[] = [];

  constructor(
    private readonly settingsService: ISettingsService,
    usageTracker: UsageTracker
  ) {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
    this.item.command = 'parspackCode.selectModel';
    this.disposables.push(
      this.item,
      usageTracker.onDidChange(() => this.render()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('parspackCode')) {
          this.render();
        }
      })
    );
    this.usageTracker = usageTracker;
    this.render();
    this.item.show();
  }

  private readonly usageTracker: UsageTracker;

  public setBusy(busy: boolean): void {
    this.busy = busy;
    this.render();
  }

  public render(): void {
    const settings = this.settingsService.getSettings();
    const shortModel = settings.model.includes('/')
      ? settings.model.split('/').pop() ?? settings.model
      : settings.model;
    const usage = this.usageTracker.getSnapshot();
    const icon = this.busy ? '$(loading~spin)' : '$(code)';

    this.item.text = usage.totalTokens > 0
      ? `${icon} ParsPack: ${shortModel} · ${formatCompact(usage.totalTokens)} tok`
      : `${icon} ParsPack: ${shortModel}`;

    this.item.tooltip = new vscode.MarkdownString(
      [
        `**ParsPack Code**`,
        `- Model: \`${settings.model}\``,
        `- Protocol: \`${settings.protocol}\``,
        `- Session requests: ${usage.requestCount}`,
        `- Session tokens: ${usage.totalTokens.toLocaleString()}`,
        '',
        'Click to switch model',
      ].join('\n')
    );
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1)}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1)}k`;
  }
  return String(n);
}
