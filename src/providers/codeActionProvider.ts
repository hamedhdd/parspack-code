import * as vscode from 'vscode';

export class DiagnosticsCodeActionProvider implements vscode.CodeActionProvider {
  public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  public provideCodeActions(
    _document: vscode.TextDocument,
    _range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] {
    const actionable = context.diagnostics.filter(
      (d) => d.severity <= vscode.DiagnosticSeverity.Warning
    );
    if (actionable.length === 0) {
      return [];
    }

    const fixAction = new vscode.CodeAction(
      'Fix with ParsPack Code',
      vscode.CodeActionKind.QuickFix
    );
    fixAction.diagnostics = actionable;
    fixAction.command = {
      command: 'parspackCode.fixSelection',
      title: 'Fix with ParsPack Code',
    };

    const explainAction = new vscode.CodeAction(
      'Explain diagnostic with ParsPack Code',
      vscode.CodeActionKind.QuickFix
    );
    explainAction.diagnostics = actionable;
    explainAction.command = {
      command: 'parspackCode.explainSelection',
      title: 'Explain diagnostic with ParsPack Code',
    };

    return [fixAction, explainAction];
  }
}
