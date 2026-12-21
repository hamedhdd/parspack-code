import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { DIFF_SCHEME } from '../core/constants.js';

class DiffContentProvider implements vscode.TextDocumentContentProvider {
  private readonly contents = new Map<string, string>();
  private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidChange = this.onDidChangeEmitter.event;

  public setContent(uri: vscode.Uri, content: string): void {
    this.contents.set(uri.toString(), content);
    this.onDidChangeEmitter.fire(uri);
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? '';
  }

  public delete(uri: vscode.Uri): void {
    this.contents.delete(uri.toString());
  }
}

export class CodeApplyService {
  private readonly diffProvider = new DiffContentProvider();

  constructor(context: vscode.ExtensionContext) {
    context.subscriptions.push(
      vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, this.diffProvider)
    );
  }

  public async insertAtCursor(code: string): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      const doc = await vscode.workspace.openTextDocument({ content: code });
      await vscode.window.showTextDocument(doc);
      return;
    }
    await editor.edit((builder) => {
      if (editor.selection.isEmpty) {
        builder.insert(editor.selection.active, code);
      } else {
        builder.replace(editor.selection, code);
      }
    });
  }

  public async previewDiffAndApply(
    editor: vscode.TextEditor,
    selection: vscode.Selection,
    proposedSnippet: string,
    title = 'ParsPack Code: Proposed Edit'
  ): Promise<boolean> {
    const originalUri = editor.document.uri;
    const originalText = editor.document.getText();
    const startOffset = editor.document.offsetAt(selection.start);
    const endOffset = editor.document.offsetAt(selection.end);
    const proposedFullText =
      originalText.slice(0, startOffset) + proposedSnippet + originalText.slice(endOffset);

    const virtualUri = vscode.Uri.parse(
      `${DIFF_SCHEME}:/proposed-${randomUUID()}${getExtensionSuffix(originalUri.path)}`
    );
    this.diffProvider.setContent(virtualUri, proposedFullText);

    await vscode.commands.executeCommand('vscode.diff', originalUri, virtualUri, title);

    const action = await vscode.window.showInformationMessage(
      'Review the proposed edit in the diff view.',
      { modal: false },
      'Apply Edit',
      'Discard'
    );

    let applied = false;
    if (action === 'Apply Edit') {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(originalUri, selection, proposedSnippet);
      applied = await vscode.workspace.applyEdit(edit);
      if (applied) {
        await vscode.window.showTextDocument(editor.document, { preview: false });
      }
    }

    // Close the diff preview tab if still active, then clean virtual content.
    this.diffProvider.delete(virtualUri);
    return applied;
  }
}

export function stripMarkdownCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```[\w.+-]*\r?\n([\s\S]*?)\r?\n```$/);
  return match ? match[1] : trimmed;
}

function getExtensionSuffix(filePath: string): string {
  const dot = filePath.lastIndexOf('.');
  return dot >= 0 ? filePath.slice(dot) : '.txt';
}
