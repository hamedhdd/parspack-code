import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { ISettingsService } from '../core/interfaces.js';
import { ContextAttachment } from '../core/types.js';

const execFileAsync = promisify(execFile);

export class ContextService {
  constructor(private readonly settingsService: ISettingsService) {}

  public captureSelection(): ContextAttachment | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) {
      return undefined;
    }
    const text = editor.document.getText(editor.selection);
    if (!text.trim()) {
      return undefined;
    }
    const relPath = this.toDisplayPath(editor.document.uri);
    const startLine = editor.selection.start.line + 1;
    const endLine = editor.selection.end.line + 1;

    return {
      id: randomUUID(),
      kind: 'selection',
      label: `${relPath}:${startLine}-${endLine}`,
      path: relPath,
      language: editor.document.languageId,
      content: text,
    };
  }

  public captureActiveFile(): ContextAttachment | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return undefined;
    }
    const maxBytes = this.settingsService.getSettings().maxContextFileBytes;
    const raw = editor.document.getText();
    const content = this.truncateUtf8(raw, maxBytes);
    const relPath = this.toDisplayPath(editor.document.uri);

    return {
      id: randomUUID(),
      kind: 'file',
      label: relPath,
      path: relPath,
      language: editor.document.languageId,
      content,
    };
  }

  public captureDiagnostics(range?: vscode.Range): ContextAttachment | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return undefined;
    }
    const diagnostics = vscode.languages.getDiagnostics(editor.document.uri).filter((d) => {
      if (d.severity > vscode.DiagnosticSeverity.Warning) {
        return false;
      }
      if (!range) {
        return true;
      }
      return Boolean(range.intersection(d.range));
    });

    if (diagnostics.length === 0) {
      return undefined;
    }

    const relPath = this.toDisplayPath(editor.document.uri);
    const formatted = diagnostics
      .map((d) => {
        const sev = d.severity === vscode.DiagnosticSeverity.Error ? 'ERROR' : 'WARNING';
        const line = d.range.start.line + 1;
        const col = d.range.start.character + 1;
        const source = d.source ? `[${d.source}] ` : '';
        return `${sev} ${relPath}:${line}:${col} ${source}${d.message}`;
      })
      .join('\n');

    return {
      id: randomUUID(),
      kind: 'diagnostics',
      label: `Diagnostics (${diagnostics.length})`,
      path: relPath,
      language: 'text',
      content: formatted,
    };
  }

  public async pickWorkspaceFile(): Promise<ContextAttachment | undefined> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
      void vscode.window.showInformationMessage('Open a workspace folder to attach project files.');
      return undefined;
    }

    const files = await vscode.workspace.findFiles(
      '**/*',
      '**/{node_modules,.git,dist,out,build,coverage,.next,target,__pycache__}/**',
      300
    );

    if (files.length === 0) {
      void vscode.window.showInformationMessage('No workspace files found.');
      return undefined;
    }

    const items = files
      .map((uri) => ({
        label: this.toDisplayPath(uri),
        uri,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select a file to attach as context',
      matchOnDescription: true,
    });

    if (!picked) {
      return undefined;
    }

    if (!this.isInsideWorkspace(picked.uri)) {
      throw new Error('Blocked attempt to read file outside the active workspace.');
    }

    const maxBytes = this.settingsService.getSettings().maxContextFileBytes;
    const rawBytes = await vscode.workspace.fs.readFile(picked.uri);
    const sliced = rawBytes.byteLength > maxBytes ? rawBytes.slice(0, maxBytes) : rawBytes;
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let content = decoder.decode(sliced);
    if (rawBytes.byteLength > maxBytes) {
      content += `\n\n[Truncated to ${maxBytes} bytes]`;
    }

    let languageId: string | undefined;
    try {
      const doc = await vscode.workspace.openTextDocument(picked.uri);
      languageId = doc.languageId;
    } catch {
      languageId = undefined;
    }
    return {
      id: randomUUID(),
      kind: 'file',
      label: picked.label,
      path: picked.label,
      language: languageId ?? path.extname(picked.uri.fsPath).replace(/^\./, ''),
      content,
    };
  }

  public async captureGitDiff(): Promise<ContextAttachment | undefined> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      void vscode.window.showInformationMessage('Open a Git workspace folder to review diffs.');
      return undefined;
    }

    try {
      const { stdout: unstaged } = await execFileAsync('git', ['diff', '--no-color'], {
        cwd: folder.uri.fsPath,
        maxBuffer: 1024 * 1024,
        timeout: 10000,
      });
      const { stdout: staged } = await execFileAsync('git', ['diff', '--cached', '--no-color'], {
        cwd: folder.uri.fsPath,
        maxBuffer: 1024 * 1024,
        timeout: 10000,
      });

      const combined = [
        staged.trim() ? `### Staged changes\n${staged.trim()}` : '',
        unstaged.trim() ? `### Unstaged changes\n${unstaged.trim()}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      if (!combined) {
        void vscode.window.showInformationMessage('No staged or unstaged Git changes found.');
        return undefined;
      }

      const maxBytes = this.settingsService.getSettings().maxContextFileBytes;
      return {
        id: randomUUID(),
        kind: 'diff',
        label: 'git diff',
        language: 'diff',
        content: this.truncateUtf8(combined, maxBytes),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(`ParsPack Code failed to read git diff: ${message}`);
      return undefined;
    }
  }

  public formatAttachmentsForPrompt(attachments: ContextAttachment[]): string {
    if (attachments.length === 0) {
      return '';
    }
    return attachments
      .map((a) => {
        const lang = a.language ?? '';
        return `Context (${a.kind}): ${a.label}\n\`\`\`${lang}\n${a.content}\n\`\`\``;
      })
      .join('\n\n');
  }

  private toDisplayPath(uri: vscode.Uri): string {
    const ws = vscode.workspace.getWorkspaceFolder(uri);
    if (ws) {
      return path.relative(ws.uri.fsPath, uri.fsPath).replace(/\\/g, '/');
    }
    return path.basename(uri.fsPath);
  }

  private isInsideWorkspace(uri: vscode.Uri): boolean {
    const target = path.resolve(uri.fsPath);
    return (vscode.workspace.workspaceFolders ?? []).some((folder) => {
      const root = path.resolve(folder.uri.fsPath);
      const rel = path.relative(root, target);
      return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
    });
  }

  private truncateUtf8(text: string, maxBytes: number): string {
    const encoded = Buffer.from(text, 'utf8');
    if (encoded.byteLength <= maxBytes) {
      return text;
    }
    return `${encoded.subarray(0, maxBytes).toString('utf8')}\n\n[Truncated to ${maxBytes} bytes]`;
  }
}
